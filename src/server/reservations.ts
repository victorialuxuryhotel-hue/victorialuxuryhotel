"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { recordId } from "@/lib/ids";
import { AppError, ok, toActionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { actorOf, authorize, authorizeRead } from "./auth";
import { getDb } from "./db";
import * as changes from "./domain/changes";
import * as engine from "./domain/reservations";
import { checkInWithCard, checkOutGuest, last4 } from "./domain/front-desk";
import { availabilityForStay, findGuestsByName, findGuestsByPhone, lastRegistrationOf, releaseUnpaidHold, type PhoneMatch, type TypeAvailability } from "./domain/staff-booking";
import { deliverEmails } from "./notifications";

async function run<T>(name: string, body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return ok(await body());
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err;
    if (!(err instanceof AppError) || err.code === "INTERNAL") logger.error(`${name}_failed`, err);
    return toActionError(err);
  }
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const id = z.uuid();

const createSchema = z.object({
  categoryId: z.uuid("Choose a room type"),
  checkIn: isoDate,
  checkOut: isoDate,
  guests: z.coerce.number().int().min(1).max(20),
  source: z.enum(["walk_in", "phone", "whatsapp", "staff"]),
  fullName: z.string().trim().min(2, "Enter the guest's full name").max(120),
  phone: z.string().trim().min(7, "Enter a phone number").max(30),
  email: z.union([z.literal(""), z.email("Enter a valid email")]).optional(),
  specialRequests: z.string().max(1000).optional(),
  guestId: z.union([z.literal(""), z.uuid()]).optional(),
  preferredRoomId: z.union([z.literal(""), z.uuid()]).optional(),
  next: z.enum(["payment", "reservation"]).optional(),
  requestId: z.uuid().optional(),
  promoCode: z.string().trim().max(20).optional(),
  /** Several rooms for one guest: one booking each. moreRequestIds are the form's ids for rooms 2, 3… */
  rooms: z.coerce.number().int().min(1).max(engine.MAX_ROOMS_PER_BOOKING).optional(),
  moreRequestIds: z.string().max(400).optional(),
});

type Created = { id: string; next: string; group?: string; phone?: string; groupId?: string };
export async function createReservation(_prev: ActionResult<Created> | null, formData: FormData): Promise<ActionResult<Created>> {
  const result = await run("reservation.create", async () => {
    const staff = await authorize("reservations.manage");
    const parsed = createSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) throw new AppError("VALIDATION", "Check the highlighted fields", { fieldErrors: z.flattenError(parsed.error).fieldErrors });
    const v = parsed.data;
    const rooms = v.rooms ?? 1;
    const details = {
      categoryId: v.categoryId, checkIn: v.checkIn, checkOut: v.checkOut, guests: v.guests, source: v.source,
      fullName: v.fullName, phone: v.phone, email: v.email || null, specialRequests: v.specialRequests || null,
      guestId: v.guestId || null,
      preferredRoomId: v.preferredRoomId || null,
      promoCode: v.promoCode || null,
    };
    if (rooms > 1) {
      const more = (v.moreRequestIds ?? "").split(",").filter((x) => z.uuid().safeParse(x).success).slice(0, rooms - 1);
      if (!v.requestId || more.length !== rooms - 1) throw new AppError("VALIDATION", "Reload the page and try again.");
      const made = await engine.createStaffReservations(await getDb(), actorOf(staff), details, [v.requestId, ...more]);
      refresh();
      return { id: made[0]!.id, next: "group", group: made.map((m) => m.reference).join(","), phone: v.phone, groupId: v.requestId };
    }
    const res = await engine.createStaffReservation(await getDb(), actorOf(staff), { ...details, requestId: v.requestId });
    refresh();
    return { id: res.id, next: v.next ?? "reservation" };
  });
  // Several rooms: the list of this guest's bookings, each to be paid and checked in.
  if (result.ok && result.data.next === "group") redirect(`/app/reservations?tab=all&q=${encodeURIComponent(result.data.phone ?? "")}&together=${encodeURIComponent(result.data.group ?? "")}&group=${result.data.groupId ?? ""}`);
  if (result.ok) redirect(result.data.next === "payment" ? `/app/payments/record?reservation=${result.data.id}&created=1` : `/app/reservations/${result.data.id}?created=1`);
  return result;
}

/** Add, change or remove the promo code on a booking that hasn't ended. */
export async function changePromo(_prev: ActionResult<{ discountKobo: number; balanceKobo: number; code: string | null }> | null, formData: FormData): Promise<ActionResult<{ discountKobo: number; balanceKobo: number; code: string | null }>> {
  return run("reservation.promo_change", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    const code = formData.get("remove") === "1" ? null : z.string().trim().min(1, "Enter the promo code").max(20).parse(formData.get("promoCode"));
    const result = await engine.setReservationPromo(await getDb(), actorOf(staff), reservationId, code);
    refresh();
    return result;
  });
}

/** The desk checks a promo code before taking payment, so the amount it shows is what the booking will owe. */
export async function checkPromo(code: string): Promise<ActionResult<{ code: string; percentOff: number }>> {
  return run("promo.check", async () => {
    await authorize("reservations.manage");
    const typed = z.string().trim().min(1, "Enter the promo code").max(20).parse(code).toUpperCase();
    const p = await engine.validPromo(await getDb(), typed);
    return { code: p.code, percentOff: p.percent_off };
  });
}

export type Undoable = { undoId: number | null };
/** A change that costs more waits for its payment: chargeKobo is what to take, pendingChangeId set when it's waiting. */
export type ChangeOutcome = { chargeKobo: number; pendingChangeId?: string };

export async function assignRoom(_prev: ActionResult<Undoable & ChangeOutcome> | null, formData: FormData): Promise<ActionResult<Undoable & ChangeOutcome>> {
  return run("reservation.assign_room", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    const roomId = recordId("Choose a room").safeParse(formData.get("roomId"));
    if (!roomId.success) throw new AppError("VALIDATION", "Choose a room");
    const result = await engine.assignRoom(await getDb(), actorOf(staff), reservationId, roomId.data);
    refresh();
    return result;
  });
}

export async function checkIn(_prev: ActionResult<Undoable> | null, formData: FormData): Promise<ActionResult<Undoable>> {
  return run("reservation.check_in", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    // Check-in needs the registration card (FUNCTIONALITY.md section 5): the X2 drawer sends it.
    const card = JSON.parse(String(formData.get("card") ?? "{}")) as Record<string, unknown>;
    const result = await checkInWithCard(await getDb(), actorOf(staff), reservationId, {
      idType: String(card.idType ?? ""), idLast4: last4(String(card.idLast4 ?? "")), address: String(card.address ?? ""), comingFrom: String(card.comingFrom ?? ""),
      nationality: String(card.nationality ?? ""), purpose: String(card.purpose ?? ""), rulesAccepted: card.rulesAccepted === true,
    });
    refresh();
    return result;
  });
}

export async function checkOut(_prev: ActionResult<{ balanceKobo: number } & Undoable> | null, formData: FormData): Promise<ActionResult<{ balanceKobo: number } & Undoable>> {
  return run("reservation.check_out", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    // Check-out needs the key back (FUNCTIONALITY.md section 6): the X3 drawer sends it.
    const { balance, undoId } = await checkOutGuest(await getDb(), actorOf(staff), reservationId, {
      keyReturned: formData.get("keyReturned") === "on",
      leaveOwingReason: String(formData.get("leaveOwingReason") ?? "") || null,
    });
    refresh();
    return { balanceKobo: balance, undoId };
  });
}

export async function cancelReservation(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("reservation.cancel", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    const reason = String(formData.get("reason") ?? "").trim();
    await engine.cancelReservation(await getDb(), actorOf(staff), reservationId, reason);
    after(() => deliverEmails({ reservationId }));
    refresh();
  });
}

export async function markNoShow(_prev: ActionResult<Undoable> | null, formData: FormData): Promise<ActionResult<Undoable>> {
  return run("reservation.no_show", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    const result = await engine.markNoShow(await getDb(), actorOf(staff), reservationId);
    refresh();
    return result;
  });
}

export async function overridePayment(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("reservation.override", async () => {
    const staff = await authorize("payments.override");
    const reservationId = id.parse(formData.get("reservationId"));
    const action = z.enum(["confirm", "extend"]).parse(formData.get("action"));
    const reason = String(formData.get("reason") ?? "").trim();
    await engine.overridePaymentRequirement(await getDb(), actorOf(staff), reservationId, action, reason, 24);
    after(() => deliverEmails({ reservationId }));
    refresh();
  });
}

const detailsSchema = z.object({
  reservationId: z.uuid(),
  guests: z.coerce.number().int().min(1).max(20),
  specialRequests: z.string().max(1000),
});

export async function updateReservationDetails(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("reservation.update", async () => {
    const staff = await authorize("reservations.manage");
    const v = detailsSchema.parse(Object.fromEntries(formData));
    await engine.updateReservationDetails(await getDb(), actorOf(staff), v.reservationId, v.guests, v.specialRequests);
    refresh();
  });
}

const guestSchema = z.object({
  guestId: z.uuid(),
  fullName: z.string().trim().min(2, "Enter the full name").max(120),
  phone: z.string().trim().max(30),
  email: z.union([z.literal(""), z.email("Enter a valid email")]),
  notes: z.string().max(1000),
});

export async function updateGuest(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("guest.update", async () => {
    const staff = await authorize("guests.manage");
    const parsed = guestSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) throw new AppError("VALIDATION", "Check the highlighted fields", { fieldErrors: z.flattenError(parsed.error).fieldErrors });
    const v = parsed.data;
    await engine.updateGuest(await getDb(), actorOf(staff), { guestId: v.guestId, fullName: v.fullName, phone: v.phone || null, email: v.email || null, notes: v.notes || null });
    refresh();
  });
}

export async function changeDates(_prev: ActionResult<ChangeOutcome> | null, formData: FormData): Promise<ActionResult<ChangeOutcome>> {
  return run("reservation.change_dates", async () => {
    const staff = await authorize("reservations.manage");
    const reservationId = id.parse(formData.get("reservationId"));
    const checkIn = isoDate.safeParse(formData.get("checkIn"));
    const checkOut = isoDate.safeParse(formData.get("checkOut"));
    if (!checkIn.success || !checkOut.success) throw new AppError("VALIDATION", "Choose both dates");
    const result = await engine.changeReservationDates(await getDb(), actorOf(staff), reservationId, checkIn.data, checkOut.data);
    refresh();
    return result;
  });
}

export async function cancelPendingChange(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("reservation.change_cancel", async () => {
    const staff = await authorize("reservations.manage");
    await changes.cancelChange(await getDb(), actorOf(staff), id.parse(formData.get("changeId")));
    refresh();
  });
}

/** General Manager or Owner: let a change take effect before it's paid. The guest pays before check-out. */
export async function applyChangeUnpaid(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("reservation.change_apply_unpaid", async () => {
    const staff = await authorize("reservations.manage");
    await changes.applyChangeWithoutPayment(await getDb(), actorOf(staff), id.parse(formData.get("changeId")), String(formData.get("reason") ?? ""));
    refresh();
  });
}

export async function resolveAttention(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return run("reservation.resolve_attention", async () => {
    const staff = await authorize("payments.approve");
    const reservationId = id.parse(formData.get("reservationId"));
    await engine.resolveAttention(await getDb(), actorOf(staff), reservationId, String(formData.get("note") ?? ""));
    refresh();
  });
}

export async function undoChange(reservationId: string, undoId: number): Promise<ActionResult<{ message: string }>> {
  return run("reservation.undo", async () => {
    const staff = await authorize("reservations.manage");
    id.parse(reservationId);
    const result = await engine.undoAction(await getDb(), actorOf(staff), reservationId, z.number().int().positive().parse(undoId));
    refresh();
    return result;
  });
}

export async function lookupGuestsByPhone(phone: string): Promise<PhoneMatch[]> {
  try {
    const staff = await authorizeRead("reservations.manage");
    return await findGuestsByPhone(await getDb(), actorOf(staff), String(phone).slice(0, 30));
  } catch (err) {
    logger.warn("guest.phone_lookup_failed", { error: err instanceof Error ? err.message : "error" });
    return [];
  }
}

/** Returning guests by name, for the walk-in and New booking forms. */
export async function lookupGuestsByName(name: string): Promise<PhoneMatch[]> {
  try {
    const staff = await authorizeRead("reservations.manage");
    return await findGuestsByName(await getDb(), actorOf(staff), String(name).slice(0, 60));
  } catch (err) {
    logger.warn("guest.name_lookup_failed", { error: err instanceof Error ? err.message : "error" });
    return [];
  }
}

/** A returning guest's last registration card (never the full ID number), to save typing it again. */
export async function guestLastCard(guestId: string) {
  try {
    const staff = await authorizeRead("reservations.manage");
    return await lastRegistrationOf(await getDb(), actorOf(staff), id.parse(guestId));
  } catch (err) {
    logger.warn("guest.last_card_failed", { error: err instanceof Error ? err.message : "error" });
    return null;
  }
}

export async function stayAvailability(checkIn: string, checkOut: string): Promise<TypeAvailability[] | null> {
  try {
    const staff = await authorizeRead("reservations.manage");
    return await availabilityForStay(await getDb(), actorOf(staff), String(checkIn), String(checkOut));
  } catch {
    return null;
  }
}

/** Walk-in: release an unpaid hold so the guest paying now can have the room. */
export async function releaseHold(reservationId: string): Promise<ActionResult> {
  return run("reservation.release_hold", async () => {
    const staff = await authorize("reservations.manage");
    const rid = id.parse(reservationId);
    await releaseUnpaidHold(await getDb(), actorOf(staff), rid);
    after(() => deliverEmails({ reservationId: rid }));
  });
}
