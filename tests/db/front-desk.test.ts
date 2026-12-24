// Walk-in, check-in with a registration card, check-out and the refund limit (FUNCTIONALITY.md sections 4–7).
import { describe, expect, it } from "vitest";
import { addPromo, createStaffProfile } from "@/server/domain/admin";
import { checkInWithCard, checkOutGuest, last4, normalisePhone, refundLimit, registrationFor, requestRefund, walkIn } from "@/server/domain/front-desk";
import { recordOfflinePayment } from "@/server/domain/payments";
import { changeReservationDates, createStaffReservations } from "@/server/domain/reservations";
import { availabilityForStay, findGuestsByName, lastRegistrationOf, releaseUnpaidHold } from "@/server/domain/staff-booking";
import { listPaymentsFor } from "@/server/domain/payment-list";
import { bookingGroup, recordGroupPayment } from "@/server/domain/groups";
import { addDays, tonight } from "@/lib/hotel-date";
import { day, db, desk, exec, gm, insertReservation, makeCategory, owner, q, q1, rejects, status } from "./helpers";

const rand = () => crypto.randomUUID().slice(0, 8);
const card = { idType: "nin", idLast4: "1234567 4821", address: "12 Adeyemi St, Ibadan", comingFrom: "Ibadan", nationality: "Nigerian", purpose: "business", rulesAccepted: true };
const cash = { method: "cash" as const, confirmReceived: true };

async function walkInFor(categoryId: string, roomId: string, extra: Partial<Parameters<typeof walkIn>[2]> = {}) {
  return walkIn(db, desk, { requestId: crypto.randomUUID(), fullName: "Aisha Bello", phone: `0806 ${Math.floor(1_000_000 + Math.random() * 8_999_999)}`, nights: 1, guests: 1, categoryId, roomId, payment: cash, card, ...extra });
}

describe("walk-in", () => {
  it("pay and check in: guest, booking, payment with receipt, room, check-in and the card in one go", async () => {
    const c = await makeCategory(2, { rateKobo: 8_500_000 });
    const w = await walkInFor(c.id, c.roomIds[0]!);
    expect(w.checkedIn).toBe(true);
    expect(w.receiptNumber).toMatch(/^RCT-/);
    expect(await status(w.id)).toBe("checked_in");
    expect(await q1("SELECT room_id, source, total_amount_kobo FROM reservations WHERE id = ?", w.id)).toEqual({ room_id: c.roomIds[0], source: "walk_in", total_amount_kobo: 8_500_000 });
    expect(await q1("SELECT id_last4, id_type FROM guest_registrations WHERE reservation_id = ?", w.id)).toEqual({ id_last4: "4821", id_type: "nin" });
    expect((await q1<{ phone: string }>("SELECT g.phone FROM guests g JOIN reservations r ON r.guest_id = g.id WHERE r.id = ?", w.id)).phone).toMatch(/^\+2348\d{9}$/);
  });

  it("if the payment fails its checks, nothing is created", async () => {
    const c = await makeCategory(1);
    const id = crypto.randomUUID();
    await rejects(walkIn(db, desk, { requestId: id, fullName: "Kunle Ojo", phone: "08031234567", nights: 1, guests: 1, categoryId: c.id, roomId: c.roomIds[0], payment: { method: "pos_terminal", slipLast4: "12", terminal: "Front desk terminal", confirmReceived: true }, card }), /last 4 digits/);
    expect(await q("SELECT 1 FROM reservations WHERE id = ?", id)).toHaveLength(0);
    // A database failure part-way (the room just taken) leaves nothing behind either.
    const first = await walkInFor(c.id, c.roomIds[0]!);
    expect(first.checkedIn).toBe(true);
    const c2 = await makeCategory(2);
    await exec("UPDATE rooms SET category_id = ? WHERE id = ?", c2.id, c.roomIds[0]); // the same room offered under another type
    const id2 = crypto.randomUUID();
    await rejects(walkIn(db, desk, { requestId: id2, fullName: "Second Desk", phone: "08039999999", nights: 1, guests: 1, categoryId: c2.id, roomId: c.roomIds[0], payment: cash, card }), /Room .* was just taken/, "CONFLICT");
    expect(await q("SELECT 1 FROM reservations WHERE id = ?", id2)).toHaveLength(0);
    expect(await q("SELECT 1 FROM payments WHERE reservation_id = ?", id2)).toHaveLength(0);
  });

  it("a room must be clean and ready; the registration card is required", async () => {
    const c = await makeCategory(1);
    await exec("UPDATE rooms SET readiness = 'needs_cleaning' WHERE id = ?", c.roomIds[0]);
    await rejects(walkInFor(c.id, c.roomIds[0]!), /isn't clean and ready/);
    await exec("UPDATE rooms SET readiness = 'ready' WHERE id = ?", c.roomIds[0]);
    await rejects(walkInFor(c.id, c.roomIds[0]!, { card: { ...card, rulesAccepted: false } }), /Complete the registration card/);
  });

  it("save without paying: unpaid, no room, held for 30 minutes, like the website", async () => {
    const c = await makeCategory(1);
    const w = await walkInFor(c.id, c.roomIds[0]!, { payment: null, roomId: null, card: null });
    expect(w.checkedIn).toBe(false);
    const r = await q1<{ status: string; room_id: string | null; hold_expires_at: string }>("SELECT status, room_id, hold_expires_at FROM reservations WHERE id = ?", w.id);
    expect(r.status).toBe("pending_payment");
    expect(r.room_id).toBeNull();
    const minutes = (Date.parse(r.hold_expires_at) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThan(31);
  });

  it("phone numbers are stored as +234", () => {
    expect(normalisePhone("0806 220 1934")).toBe("+2348062201934");
    expect(normalisePhone("+234 806 220 1934")).toBe("+2348062201934");
    expect(normalisePhone("12")).toBeNull();
  });
});

describe("check-in with a registration card", () => {
  it("only the last 4 characters of the ID are stored and shown; the card is required to check in", async () => {
    expect(last4("A12345678")).toBe("5678");
    expect(last4("abc-12x9")).toBe("12X9");
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const r = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(1), rateKobo: 5_000_000, roomId: c.roomIds[0], status: "confirmed", unpaid: true });
    await recordOfflinePayment(db, desk, { reservationId: r, amountKobo: 5_000_000, method: "cash", paidOn: day(0), confirmReceived: true });
    await rejects(checkInWithCard(db, desk, r, { ...card, address: "" }), /Complete the registration card/);
    expect(await status(r)).toBe("confirmed");
    await checkInWithCard(db, desk, r, { ...card, idLast4: "12345678901" });
    expect(await status(r)).toBe("checked_in");
    const row = await q1<Record<string, string>>("SELECT * FROM guest_registrations WHERE reservation_id = ?", r);
    expect(row.id_last4).toBe("8901");
    expect(JSON.stringify(row)).not.toContain("12345678901");
    const log = await q("SELECT summary, metadata FROM activity_log WHERE entity_id = ?", r);
    expect(JSON.stringify(log)).not.toContain("1234567");
    await rejects(exec("INSERT INTO guest_registrations (reservation_id, id_type, id_last4, address, coming_from, nationality, purpose, rules_accepted_at, recorded_by) VALUES (?, 'nin', '12345', 'x x x', 'Ib', 'NG', 'business', 'x', ?)", crypto.randomUUID(), desk!.id), /CHECK constraint/);
  });

  it("a returning guest's last card is offered; check-in is still blocked while money is owed", async () => {
    const c = await makeCategory(2, { rateKobo: 5_000_000 });
    const first = await walkInFor(c.id, c.roomIds[0]!);
    const guestId = (await q1<{ guest_id: string }>("SELECT guest_id FROM reservations WHERE id = ?", first.id)).guest_id;
    const next = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(1), rateKobo: 5_000_000, roomId: c.roomIds[1], status: "confirmed", guestId, unpaid: true });
    expect(await registrationFor(db, desk, next)).toMatchObject({ fromEarlierStay: true, card: { idLast4: "4821", nationality: "Nigerian" } });
    await rejects(checkInWithCard(db, desk, next, card), /owed\. Take the payment before check-in/);
  });
});

describe("check-out", () => {
  async function inHouse(rateKobo = 5_000_000, nights = 2) {
    const c = await makeCategory(1, { rateKobo });
    const r = await insertReservation({ categoryId: c.id, checkIn: day(-1), checkOut: day(nights - 1), rateKobo, roomId: c.roomIds[0], status: "confirmed", unpaid: true });
    await recordOfflinePayment(db, desk, { reservationId: r, amountKobo: rateKobo * nights, method: "cash", paidOn: day(0), confirmReceived: true });
    await exec("UPDATE reservations SET status = 'checked_in' WHERE id = ?", r);
    return { r, roomId: c.roomIds[0]! };
  }

  it("needs the key back; the room goes to cleaning", async () => {
    const { r, roomId } = await inHouse();
    await rejects(checkOutGuest(db, desk, r, { keyReturned: false }), /Get the key back/);
    await checkOutGuest(db, desk, r, { keyReturned: true });
    expect(await status(r)).toBe("checked_out");
    expect((await q1<{ readiness: string }>("SELECT readiness FROM rooms WHERE id = ?", roomId)).readiness).toBe("needs_cleaning");
  });

  it("a balance must be paid, or a manager leaves it owing with a reason", async () => {
    const { r } = await inHouse();
    await exec("UPDATE reservations SET extras_kobo = 1500000 WHERE id = ?", r);
    await rejects(checkOutGuest(db, desk, r, { keyReturned: true }), /₦15,000 owed/);
    await rejects(checkOutGuest(db, desk, r, { keyReturned: true, leaveOwingReason: "Company pays Friday" }), /Only a manager can let a guest leave owing/, "FORBIDDEN");
    await rejects(exec("UPDATE reservations SET status = 'checked_out' WHERE id = ?", r), /not_paid/);
    await checkOutGuest(db, gm, r, { keyReturned: true, leaveOwingReason: "Company pays Friday" });
    expect(await q1("SELECT status, left_owing_by, left_owing_reason FROM reservations WHERE id = ?", r)).toEqual({ status: "checked_out", left_owing_by: gm!.id, left_owing_reason: "Company pays Friday" });
  });
});

describe("refund requests", () => {
  it("a refund can't be more than what was paid less the nights used; a reason is required", async () => {
    // Paid 3 nights, leaving after 1: 2 nights can be refunded.
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const r = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(3), rateKobo: 5_000_000, roomId: c.roomIds[0], status: "confirmed", unpaid: true });
    await recordOfflinePayment(db, desk, { reservationId: r, amountKobo: 15_000_000, method: "cash", paidOn: day(0), confirmReceived: true });
    await exec("UPDATE reservations SET status = 'checked_in' WHERE id = ?", r);
    expect(await refundLimit(db, r)).toMatchObject({ paid: 15_000_000, used: 5_000_000, limit: 10_000_000 });
    await rejects(requestRefund(db, desk, { reservationId: r, amountKobo: 10_000_100, method: "bank_transfer", reason: "Leaving early" }), /At most ₦100,000 can be refunded/);
    await rejects(requestRefund(db, desk, { reservationId: r, amountKobo: 1_000_000, method: "bank_transfer", reason: "" }), /Say why/);
    const id = await requestRefund(db, desk, { reservationId: r, amountKobo: 6_000_000, method: "bank_transfer", reason: "Leaving early" });
    // What's already asked for counts against the limit.
    expect((await refundLimit(db, r)).limit).toBe(4_000_000);
    await rejects(requestRefund(db, desk, { reservationId: r, amountKobo: 5_000_000, method: "cash", reason: "Second ask" }), /At most ₦40,000/);
    // Nobody decides their own request, and a decision is final.
    await rejects(exec("UPDATE refund_requests SET decided_by = ?, decided_at = 'x', decision = 'declined' WHERE id = ?", desk!.id, id), /CHECK constraint/);
    await exec("UPDATE refund_requests SET decided_by = ?, decided_at = 'x', decision = 'declined' WHERE id = ?", gm!.id, id);
    await rejects(exec("UPDATE refund_requests SET decision_note = 'changed' WHERE id = ?", id), /refund_decided/);
  });

  it("nothing can be refunded when everything paid was used; only desk roles and managers ask", async () => {
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const r = await insertReservation({ categoryId: c.id, checkIn: day(0), checkOut: day(1), rateKobo: 5_000_000, roomId: c.roomIds[0], status: "confirmed", unpaid: true });
    await recordOfflinePayment(db, desk, { reservationId: r, amountKobo: 5_000_000, method: "cash", paidOn: day(0), confirmReceived: true });
    await rejects(requestRefund(db, desk, { reservationId: r, amountKobo: 100, method: "cash", reason: "Not happy" }), /Nothing can be refunded/);
    const fin = await createStaffProfile(db, owner, { fullName: "Fin Ance", email: `fin-${rand()}@example.com`, role: "finance" });
    await rejects(requestRefund(db, { id: fin, role: "finance" }, { reservationId: r, amountKobo: 100, method: "cash", reason: "Not happy" }), /role can't do this/);
  });
});

describe("releasing an unpaid hold for a guest paying now", () => {
  // A walk-in starts tonight(): before 06:00 that is still last night, so look at the same night.
  it("shows who holds a full room type, and releases a walk-in hold", async () => {
    const c = await makeCategory(1);
    const held = await walkInFor(c.id, c.roomIds[0]!, { payment: null, roomId: null, card: null });
    const before = (await availabilityForStay(db, desk, tonight(), addDays(tonight(), 1))).find((a) => a.categoryId === c.id)!;
    expect(before.free).toBe(0);
    expect(before.holds).toEqual([expect.objectContaining({ id: held.id, guestName: "Aisha Bello", source: "walk_in", releasable: true })]);
    await releaseUnpaidHold(db, desk, held.id);
    expect(await status(held.id)).toBe("cancelled");
    expect((await availabilityForStay(db, desk, tonight(), addDays(tonight(), 1))).find((a) => a.categoryId === c.id)!.free).toBe(1);
  });

  it("refuses while the held guest is paying online", async () => {
    const c = await makeCategory(1);
    const paying = await walkInFor(c.id, c.roomIds[0]!, { payment: null, roomId: null, card: null });
    await exec(
      "INSERT INTO payments (id, reservation_id, amount_kobo, provider, status, provider_reference) VALUES (?, ?, 100000, 'paystack', 'pending', ?)",
      crypto.randomUUID(), paying.id, `ref-${crypto.randomUUID()}`,
    );
    const a = (await availabilityForStay(db, desk, tonight(), addDays(tonight(), 1))).find((x) => x.categoryId === c.id)!;
    expect(a.holds[0]!.releasable).toBe(false);
    await rejects(releaseUnpaidHold(db, desk, paying.id), /paying online right now/, "CONFLICT");
    expect(await status(paying.id)).toBe("pending_payment");
  });
});

describe("promo code at the desk", () => {
  const promoCode = async (percentOff: number, maxUses: number | null = null) => {
    const code = `DESK${rand().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)}`;
    await addPromo(db, gm, { code, percentOff, validUntil: null, maxUses });
    return code;
  };
  const used = async (code: string) => (await q1<{ used_count: number }>("SELECT used_count FROM promo_codes WHERE code = ?", code)).used_count;

  it("pay and check in with a promo: the discount is on the booking, the desk takes the discounted amount, the code is counted", async () => {
    const code = await promoCode(10);
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const w = await walkInFor(c.id, c.roomIds[0]!, { nights: 2, promoCode: code.toLowerCase() });
    expect(await q1("SELECT total_amount_kobo, discount_pct, discount_kobo, promo_code FROM reservations WHERE id = ?", w.id)).toEqual({
      total_amount_kobo: 10_000_000, discount_pct: 10, discount_kobo: 1_000_000, promo_code: code,
    });
    expect((await q1<{ amount_kobo: number }>("SELECT amount_kobo FROM payments WHERE reservation_id = ?", w.id)).amount_kobo).toBe(9_000_000);
    expect(await status(w.id)).toBe("checked_in");
    expect(await used(code)).toBe(1);
  });

  it("save without paying with a promo keeps the discount for when the guest pays", async () => {
    const code = await promoCode(20);
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const w = await walkInFor(c.id, c.roomIds[0]!, { payment: null, roomId: null, card: null, promoCode: code });
    expect(await q1("SELECT discount_kobo, promo_code FROM reservations WHERE id = ?", w.id)).toEqual({ discount_kobo: 1_000_000, promo_code: code });
  });

  it("an unknown or used-up code is refused and nothing is created", async () => {
    const c = await makeCategory(1);
    const id = crypto.randomUUID();
    await rejects(walkIn(db, desk, { requestId: id, fullName: "Kunle Ojo", phone: "08031234567", nights: 1, guests: 1, categoryId: c.id, roomId: c.roomIds[0], payment: cash, card, promoCode: "NOSUCHCODE" }), /isn't valid/);
    const once = await promoCode(5, 1);
    await walkInFor(c.id, c.roomIds[0]!, { payment: null, roomId: null, card: null, promoCode: once });
    const c2 = await makeCategory(1);
    await rejects(walkInFor(c2.id, c2.roomIds[0]!, { promoCode: once }), /fully used/);
    expect(await q1("SELECT count(*) AS n FROM reservations WHERE id = ?", id)).toEqual({ n: 0 });
  });
});

describe("returning guests and finding payments", () => {
  it("a returning guest is found by name, with their last registration card (last 4 of the ID only)", async () => {
    const tag = `Zed${rand()}`;
    const c = await makeCategory(1);
    const w = await walkIn(db, desk, { requestId: crypto.randomUUID(), fullName: `Ngozi ${tag} Okafor`, phone: `0807 ${Math.floor(1_000_000 + Math.random() * 8_999_999)}`, nights: 1, guests: 1, categoryId: c.id, roomId: c.roomIds[0], payment: cash, card });
    const found = await findGuestsByName(db, desk, `ngozi ${tag.toLowerCase()}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: `Ngozi ${tag} Okafor`, stays: 1 });
    expect(await findGuestsByName(db, desk, "ng")).toEqual([]);
    expect(await lastRegistrationOf(db, desk, found[0]!.id)).toEqual({ idType: "nin", idLast4: "4821", address: "12 Adeyemi St, Ibadan", comingFrom: "Ibadan", nationality: "Nigerian", purpose: "business" });
    // The payment is found by the guest's name, the booking reference, the receipt number, and the amount.
    for (const q of [tag, w.reference, w.receiptNumber!]) {
      const { rows } = await listPaymentsFor(db, desk, { q });
      expect(rows.map((r) => r.receipt_number)).toContain(w.receiptNumber);
    }
    expect((await listPaymentsFor(db, desk, { q: `${tag} nobody` })).rows).toEqual([]);
  });

  it("an unpaid hold with money already recorded on it can't be released", async () => {
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    const held = await walkInFor(c.id, c.roomIds[0]!, { payment: null, roomId: null, card: null, nights: 2 });
    await exec(
      "INSERT INTO payments (id, reservation_id, amount_kobo, provider, method, status, paid_at, verified_at, recorded_by) VALUES (?, ?, 1000000, 'offline', 'cash', 'successful', ?, ?, ?)",
      crypto.randomUUID(), held.id, new Date().toISOString(), new Date().toISOString(), desk!.id,
    );
    if ((await status(held.id)) === "pending_payment") {
      const a = (await availabilityForStay(db, desk, tonight(), addDays(tonight(), 1))).find((x) => x.categoryId === c.id)!;
      expect(a.holds.find((h) => h.id === held.id)?.releasable).toBe(false);
      await rejects(releaseUnpaidHold(db, desk, held.id), /./);
    }
  });

  it("save without paying keeps the room the desk chose: the payment puts the guest in it, not the first free room", async () => {
    const c = await makeCategory(3);
    const chosen = c.roomIds[2]!;
    const w = await walkInFor(c.id, chosen, { payment: null, card: null, roomId: chosen });
    expect(await q1("SELECT room_id, preferred_room_id FROM reservations WHERE id = ?", w.id)).toEqual({ room_id: null, preferred_room_id: chosen });
    await recordOfflinePayment(db, desk, { reservationId: w.id, amountKobo: 5_000_000, method: "cash", paidOn: tonight(), confirmReceived: true });
    expect((await q1<{ room_id: string }>("SELECT room_id FROM reservations WHERE id = ?", w.id)).room_id).toBe(chosen);
  });

  it("a registration card filled in before payment is kept; an unfinished one isn't", async () => {
    const c = await makeCategory(2);
    const full = await walkInFor(c.id, c.roomIds[0]!, { payment: null });
    expect(await q1("SELECT id_last4, address FROM guest_registrations WHERE reservation_id = ?", full.id)).toEqual({ id_last4: "4821", address: "12 Adeyemi St, Ibadan" });
    expect((await registrationFor(db, desk, full.id)).fromEarlierStay).toBe(false);
    const part = await walkInFor(c.id, c.roomIds[1]!, { payment: null, card: { ...card, address: "" } });
    expect(await q("SELECT 1 FROM guest_registrations WHERE reservation_id = ?", part.id)).toEqual([]);
  });

  it("a guest who stayed past the booked date can't be checked out until the nights are added and paid, or a manager waives them", async () => {
    const c = await makeCategory(1, { rateKobo: 5_000_000 });
    // Booked and paid for one night three days ago, checked in, and still in the room today.
    const id = await insertReservation({ categoryId: c.id, checkIn: day(-3), checkOut: day(-2), roomId: c.roomIds[0], status: "confirmed", rateKobo: 5_000_000 });
    await exec("UPDATE reservations SET status = 'checked_in' WHERE id = ?", id);
    const w = { id };
    const booked = { check_out: day(-2) };
    await rejects(checkOutGuest(db, desk, w.id, { keyReturned: true }), /stayed \d+ more nights? than booked/);
    await rejects(checkOutGuest(db, desk, w.id, { keyReturned: true, waiveExtraNightsReason: "Guest is a regular" }), /Only the General Manager or the Owner/, "FORBIDDEN");
    await rejects(checkOutGuest(db, gm, w.id, { keyReturned: true, waiveExtraNightsReason: "ok" }), /Say why/);
    // The desk adds the nights: they wait for payment, and paying them lets the guest go.
    expect(booked.check_out < day(0)).toBe(true);
    const ext = await changeReservationDates(db, desk, w.id, day(-3), day(0));
    expect(ext.chargeKobo).toBe(10_000_000); // two more nights at 50,000
    expect(ext.pendingChangeId).toBeTruthy();
    await recordOfflinePayment(db, desk, { reservationId: w.id, amountKobo: ext.chargeKobo, method: "cash", paidOn: day(0), confirmReceived: true });
    await checkOutGuest(db, desk, w.id, { keyReturned: true });
    expect(await status(w.id)).toBe("checked_out");
  });

  it("several rooms for one guest: one booking each, one guest record, all or nothing, and a retry makes no more", async () => {
    const c = await makeCategory(3, { rateKobo: 5_000_000 });
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const stay = { categoryId: c.id, checkIn: day(20), checkOut: day(22), guests: 1, source: "phone" as const, fullName: "Group Leader", phone: `0809 ${Math.floor(1_000_000 + Math.random() * 8_999_999)}`, email: null };
    // Four rooms asked for, three free: nothing is booked.
    await rejects(createStaffReservations(db, desk, stay, [...ids, crypto.randomUUID()]), /Only 3 of that room type are free/, "UNAVAILABLE");
    expect(await q("SELECT 1 FROM reservations WHERE category_id = ?", c.id)).toEqual([]);
    const made = await createStaffReservations(db, desk, stay, ids);
    expect(made).toHaveLength(3);
    const rows = await q<{ guest_id: string; total_amount_kobo: number; special_requests: string }>("SELECT guest_id, total_amount_kobo, special_requests FROM reservations WHERE category_id = ? ORDER BY special_requests", c.id);
    expect(new Set(rows.map((r) => r.guest_id)).size).toBe(1);
    expect(rows.map((r) => r.total_amount_kobo)).toEqual([10_000_000, 10_000_000, 10_000_000]);
    expect(rows.map((r) => r.special_requests)).toEqual(["Room 1 of 3 booked together", "Room 2 of 3 booked together", "Room 3 of 3 booked together"]);
    // The form sent again (a double tap, slow Wi-Fi): the same three bookings, no more.
    expect((await createStaffReservations(db, desk, stay, ids)).map((m) => m.id)).toEqual(made.map((m) => m.id));
    expect((await q("SELECT 1 FROM reservations WHERE category_id = ?", c.id)).length).toBe(3);
  });

  it("one payment for rooms booked together: a payment and receipt per room, the right amounts, and a retry pays nothing twice", async () => {
    const c = await makeCategory(3, { rateKobo: 5_000_000 });
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const made = await createStaffReservations(db, desk, { categoryId: c.id, checkIn: day(0), checkOut: day(2), guests: 1, source: "walk_in", fullName: "Family Head", phone: `0810 ${Math.floor(1_000_000 + Math.random() * 8_999_999)}`, email: null }, ids);
    const groupId = ids[0]!;
    // One room is paid alone first: the group payment covers only the other two.
    await recordOfflinePayment(db, desk, { reservationId: made[0]!.id, amountKobo: 10_000_000, method: "cash", paidOn: day(0), confirmReceived: true });
    const group = (await bookingGroup(db, desk, groupId))!;
    expect(group.rooms).toHaveLength(3);
    expect(group.payable.map((r) => r.id)).toEqual([made[1]!.id, made[2]!.id]);
    expect(group.owedKobo).toBe(20_000_000);

    const pay = { groupId, method: "bank_transfer" as const, reference: `GRP-${rand()}`, paidOn: day(0), confirmReceived: true, paymentIds: [crypto.randomUUID(), crypto.randomUUID()] };
    await rejects(recordGroupPayment(db, desk, { ...pay, expectedKobo: 19_000_000 }), /amount owed changed/, "CONFLICT");
    await rejects(recordGroupPayment(db, desk, { ...pay, expectedKobo: 20_000_000, confirmReceived: false }), /Confirm that the hotel has received/);
    const done = await recordGroupPayment(db, desk, { ...pay, expectedKobo: 20_000_000 });
    expect(done.totalKobo).toBe(20_000_000);
    expect(done.receipts.map((r) => [r.reference, r.amountKobo])).toEqual([[made[1]!.reference, 10_000_000], [made[2]!.reference, 10_000_000]]);
    for (const m of made) expect(await status(m.id)).toBe("confirmed");
    expect((await bookingGroup(db, desk, groupId))!.owedKobo).toBe(0);
    // Sent again (double tap): the same two receipts, and still exactly one payment per room.
    const again = await recordGroupPayment(db, desk, { ...pay, expectedKobo: 20_000_000 });
    expect(again.receipts.map((r) => r.receiptNumber)).toEqual(done.receipts.map((r) => r.receiptNumber));
    expect((await q1<{ n: number }>("SELECT count(*) AS n FROM payments p JOIN reservations r ON r.id = p.reservation_id WHERE r.group_id = ? AND p.status = 'successful'", groupId)).n).toBe(3);
    // A fresh form once everything is paid is refused.
    await rejects(recordGroupPayment(db, desk, { ...pay, expectedKobo: 20_000_000, paymentIds: [crypto.randomUUID(), crypto.randomUUID()] }), /already paid/);
  });
});
