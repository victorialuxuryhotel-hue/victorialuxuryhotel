import { phoneMatches, localDigits } from "@/lib/phone";
import { AppError } from "@/lib/errors";
import { ALL_STAFF, all, first, requireRole, type Actor, type Db } from "../db";
import { cancelReservation } from "./reservations";
import { freeUnits, stayEndSql, validateStay } from "./inventory";

export type PhoneMatch = { id: string; name: string; phone: string | null; email: string | null; stays: number };

const STAYS = "(SELECT count(*) FROM reservations r WHERE r.guest_id = g.id AND r.status IN ('confirmed', 'checked_in', 'checked_out'))";

/** A returning guest found by name (3 letters or more): every word typed must be in the name. Most stays first. */
export async function findGuestsByName(db: Db, actor: Actor, typed: string): Promise<PhoneMatch[]> {
  requireRole(actor, ALL_STAFF);
  const words = typed.replace(/[%_\\]/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 4);
  if (words.join("").length < 3) return [];
  return all<PhoneMatch>(
    db,
    `SELECT g.id, g.full_name AS name, g.phone, g.email, ${STAYS} AS stays
     FROM guests g WHERE ${words.map(() => "g.full_name LIKE ?").join(" AND ")}
     ORDER BY stays DESC, g.created_at DESC LIMIT 5`,
    ...words.map((w) => `%${w}%`),
  );
}

/** The registration card from the guest's most recent stay (last 4 of the ID only), to fill the next one. */
export async function lastRegistrationOf(db: Db, actor: Actor, guestId: string): Promise<{ idType: string; idLast4: string; address: string; comingFrom: string; nationality: string; purpose: string } | null> {
  requireRole(actor, ALL_STAFF);
  return first(
    db,
    `SELECT x.id_type AS idType, x.id_last4 AS idLast4, x.address, x.coming_from AS comingFrom, x.nationality, x.purpose
     FROM guest_registrations x JOIN reservations r ON r.id = x.reservation_id WHERE r.guest_id = ? ORDER BY x.created_at DESC LIMIT 1`,
    guestId,
  );
}

export async function findGuestsByPhone(db: Db, actor: Actor, typed: string): Promise<PhoneMatch[]> {
  requireRole(actor, ALL_STAFF);
  if (localDigits(typed).length < 7) return [];
  const digits = localDigits(typed).replace(/^0/, "");
  const tail = digits.slice(-7);
  const rows = await all<PhoneMatch>(
    db,
    `SELECT g.id, g.full_name AS name, g.phone, g.email,
            (SELECT count(*) FROM reservations r WHERE r.guest_id = g.id AND r.status IN ('confirmed', 'checked_in', 'checked_out')) AS stays
     FROM guests g
     WHERE replace(replace(replace(replace(replace(coalesce(g.phone, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') LIKE ?
     ORDER BY stays DESC, g.created_at DESC LIMIT 20`,
    `%${tail}%`,
  );
  return rows.filter((r) => phoneMatches(r.phone, typed)).slice(0, 3);
}

export type FreeRoom = { id: string; number: string; floor: string | null; ready?: boolean };
/**
 * An unpaid booking holding a room of this type for the stay. `releasable`: staff may cancel it for a guest who pays
 * now (walk-in, phone, WhatsApp, or a website booking with no payment started), never one being paid on Paystack.
 */
export type UnpaidHold = { id: string; reference: string; guestName: string; source: string; expiresAt: string | null; releasable: boolean };
export type TypeAvailability = { categoryId: string; free: number; rooms: FreeRoom[]; holds: UnpaidHold[] };

// A Paystack payment started in the last 2 hours and not finished: the guest may be paying right now.
const PAYING_NOW = `EXISTS (SELECT 1 FROM payments p WHERE p.reservation_id = r.id AND p.provider = 'paystack' AND p.status = 'pending'
  AND p.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 hours'))`;
const ANY_MONEY = `EXISTS (SELECT 1 FROM payments p WHERE p.reservation_id = r.id AND p.status = 'successful')`;

export async function availabilityForStay(db: Db, actor: Actor, checkIn: string, checkOut: string): Promise<TypeAvailability[]> {
  requireRole(actor, ALL_STAFF);
  validateStay(checkIn, checkOut, 1);
  const [cats, rooms, holds] = await Promise.all([
    all<{ id: string }>(db, "SELECT id FROM room_categories WHERE is_active = 1"),
    all<FreeRoom & { category_id: string; readiness: string }>(
      db,
      `SELECT rm.id, rm.room_number AS number, rm.floor, rm.category_id, rm.readiness FROM rooms rm
       -- An overstaying guest holds their room until checked out, as in the count (freeUnits).
       WHERE rm.is_active = 1 AND rm.service_status = 'in_service'
         AND NOT EXISTS (
           SELECT 1 FROM reservations o WHERE o.room_id = rm.id
             AND o.status IN ('pending_payment', 'confirmed', 'checked_in')
             AND o.check_in < ?2 AND ?1 < ${stayEndSql("o")})
       ORDER BY rm.readiness = 'ready' DESC, length(rm.room_number), rm.room_number`,
      checkIn,
      checkOut,
    ),
    all<{ id: string; reference: string; guest_name: string; source: string; hold_expires_at: string | null; category_id: string; paying: number; money: number }>(
      db,
      `SELECT r.id, r.reference, g.full_name AS guest_name, r.source, r.hold_expires_at, r.category_id, ${PAYING_NOW} AS paying, ${ANY_MONEY} AS money
       FROM reservations r JOIN guests g ON g.id = r.guest_id
       WHERE r.status = 'pending_payment' AND r.check_in < ?2 AND ?1 < r.check_out
       ORDER BY r.hold_expires_at`,
      checkIn,
      checkOut,
    ),
  ]);
  return Promise.all(
    cats.map(async (c) => {
      const free = Math.max(0, await freeUnits(db, c.id, checkIn, checkOut));
      return {
        categoryId: c.id,
        free,
        rooms: free ? rooms.filter((r) => r.category_id === c.id).map(({ id, number, floor, readiness }) => ({ id, number, floor, ready: readiness === "ready" })) : [],
        holds: holds
          .filter((h) => h.category_id === c.id)
          .map((h) => ({ id: h.id, reference: h.reference, guestName: h.guest_name, source: h.source, expiresAt: h.hold_expires_at, releasable: !h.paying && !h.money })),
      };
    }),
  );
}

/**
 * Release an unpaid hold so a guest paying now can have the room (the walk-in screen). Refused while the held guest is
 * paying on Paystack, or once any money has come in: those bookings are cancelled from the booking itself.
 */
export async function releaseUnpaidHold(db: Db, actor: Actor, reservationId: string): Promise<void> {
  requireRole(actor, ALL_STAFF);
  const r = await first<{ status: string; paying: number; money: number }>(
    db,
    `SELECT r.status, ${PAYING_NOW} AS paying, ${ANY_MONEY} AS money FROM reservations r WHERE r.id = ?`,
    reservationId,
  );
  if (!r) throw new AppError("NOT_FOUND", "Booking not found.");
  if (r.status !== "pending_payment") throw new AppError("INVALID_TRANSITION", "That booking isn't on hold any more.");
  if (r.paying) throw new AppError("CONFLICT", "That guest is paying online right now, so the room can't be released.");
  if (r.money) throw new AppError("CONFLICT", "Money has come in for that booking. Cancel it from the booking instead.");
  await cancelReservation(db, actor, reservationId, "Hold released for a guest paying now");
}
