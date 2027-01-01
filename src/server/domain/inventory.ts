import { AppError } from "@/lib/errors";
import { addDays, hotelToday, isIsoDate, nightsBetween, tonight } from "@/lib/hotel-date";
import { all, first, type Db, type Stmt } from "../db";

/**
 * When a stay stops holding its room. A checked-in guest holds the room until they are checked
 * out, whatever the booking dates say: an overstay runs to at least tomorrow (hotel time, UTC+1).
 * Matches the database rules in migrations/0014_occupied_until_checked_out.sql.
 */
export const stayEndSql = (a: string) => `(CASE WHEN ${a}.status = 'checked_in' THEN max(${a}.check_out, date('now', '+1 hour', '+1 day')) ELSE ${a}.check_out END)`;

export const LIVE_SQL = `(r.status IN ('confirmed', 'checked_in') OR (r.status = 'pending_payment' AND r.hold_expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`;

/** Rooms of a type that can be sold: active and not out of order. */
export const roomsInServiceSql = (category: string) =>
  `(SELECT count(*) FROM rooms WHERE category_id = ${category} AND is_active = 1 AND service_status = 'in_service')`;

/**
 * Stays of a type that hold a room on one night: live bookings and unexpired holds, counted against
 * the type of the room they're in (a moved guest counts where they sleep), with an overstaying guest
 * held until checked out. `exclude` leaves out the booking being changed.
 */
export const takenOnNightSql = (category: string, night: string, exclude?: string) =>
  `(SELECT count(*) FROM reservations r LEFT JOIN rooms rm ON rm.id = r.room_id
    WHERE r.check_in <= ${night} AND ${stayEndSql("r")} > ${night} AND ${LIVE_SQL}
      AND coalesce(rm.category_id, r.category_id) = ${category}${exclude ? ` AND r.id IS NOT ${exclude}` : ""})`;

/**
 * THE definition of "free" for one room type on one night. The website search, the staff booking
 * form, Today and the calendar all count with this, so they can't disagree (tests/db/availability.test.ts).
 * The database triggers (0014) enforce the same rule at write time; keep them in step.
 * Negative means overbooked. Nights come from the `calendar` table, which runs to 2045-12-31.
 */
export const freeOnNightSql = (category: string, night: string, exclude?: string) =>
  `(${roomsInServiceSql(category)} - ${takenOnNightSql(category, night, exclude)})`;

/** Free rooms of a type across a stay: the tightest night. */
const freeForStaySql = (category: string, from: string, to: string, exclude?: string) =>
  `coalesce((SELECT min(${freeOnNightSql(category, "cal.d", exclude)}) FROM calendar cal WHERE cal.d >= ${from} AND cal.d < ${to}), ${roomsInServiceSql(category)})`;

export async function freeUnits(db: Db, categoryId: string, checkIn: string, checkOut: string, excludeReservationId: string | null = null): Promise<number> {
  const row = await first<{ free: number }>(db, `SELECT ${freeForStaySql("?1", "?2", "?3", "?4")} AS free`, categoryId, checkIn, checkOut, excludeReservationId);
  return row?.free ?? 0;
}

export type AvailabilityRow = {
  category_id: string;
  slug: string;
  name: string;
  short_description: string | null;
  max_occupancy: number;
  nightly_rate_kobo: number;
  nights: number;
  total_kobo: number;
  is_available: boolean;
};

export async function searchAvailability(db: Db, checkIn: string, checkOut: string, guests: number): Promise<AvailabilityRow[]> {
  validateStay(checkIn, checkOut, guests);
  const nights = nightsBetween(checkIn, checkOut);
  const { results } = await db
    .prepare(
      `SELECT c.id AS category_id, c.slug, c.name, c.short_description, c.max_occupancy, c.nightly_rate_kobo,
         ${freeForStaySql("c.id", "?1", "?2")} AS free
       FROM room_categories c
       WHERE c.is_active = 1
       ORDER BY c.sort_order, c.nightly_rate_kobo`,
    )
    .bind(checkIn, checkOut)
    .all<Omit<AvailabilityRow, "nights" | "total_kobo" | "is_available"> & { free: number }>();
  return results.map(({ free, ...c }) => ({
    ...c,
    nights,
    total_kobo: c.nightly_rate_kobo * nights,
    is_available: c.max_occupancy >= guests && free > 0,
  }));
}

/**
 * Free rooms of every active type on every night from `from` up to (not including) `to`: the same count as
 * freeOnNightSql (rooms in service less the stays that hold one that night), for many nights at once. The live
 * stays in the period are read once and the nights counted here. Asked night by night in SQL, the database read
 * those stays again for every night of every room type: thousands of rows for each visitor to a room page.
 */
export async function freeByNight(db: Db, from: string, to: string): Promise<{ types: { id: string; slug: string; rooms: number }[]; free: Map<string, Map<string, number>> }> {
  const [types, stays] = await Promise.all([
    all<{ id: string; slug: string; rooms: number }>(db, `SELECT c.id, c.slug, ${roomsInServiceSql("c.id")} AS rooms FROM room_categories c WHERE c.is_active = 1`),
    all<{ category_id: string; check_in: string; stay_end: string }>(
      db,
      `SELECT coalesce(rm.category_id, r.category_id) AS category_id, r.check_in, ${stayEndSql("r")} AS stay_end
       FROM reservations r LEFT JOIN rooms rm ON rm.id = r.room_id
       WHERE ${LIVE_SQL} AND r.check_in < ?2 AND ${stayEndSql("r")} > ?1`,
      from,
      to,
    ),
  ]);
  const free = new Map<string, Map<string, number>>(types.map((t) => [t.id, new Map()]));
  for (let d = from; d < to; d = addDays(d, 1)) {
    const taken = new Map<string, number>();
    for (const s of stays) if (s.check_in <= d && s.stay_end > d) taken.set(s.category_id, (taken.get(s.category_id) ?? 0) + 1);
    for (const t of types) free.get(t.id)!.set(d, t.rooms - (taken.get(t.id) ?? 0));
  }
  return { types, free };
}

export async function freeNights(db: Db, slugs: string[], from: string, to: string): Promise<Map<string, Map<string, boolean>>> {
  const out = new Map<string, Map<string, boolean>>(slugs.map((s) => [s, new Map()]));
  if (slugs.length === 0 || to <= from) return out;
  const { types, free } = await freeByNight(db, from, to);
  for (const t of types) {
    const nights = out.get(t.slug);
    if (nights) for (const [d, n] of free.get(t.id)!) nights.set(d, n > 0);
  }
  return out;
}

export type NightRow = { category_id: string; name: string; nightly_rate_kobo: number; rooms: number; free: number; held: number };

/** Every active room type on one night: rooms in service, free (negative = overbooked) and unpaid holds. */
export async function availableOnNight(db: Db, night: string): Promise<NightRow[]> {
  return all<NightRow>(
    db,
    `SELECT c.id AS category_id, c.name, c.nightly_rate_kobo, ${roomsInServiceSql("c.id")} AS rooms, ${freeOnNightSql("c.id", "?1")} AS free,
       (SELECT count(*) FROM reservations h LEFT JOIN rooms hr ON hr.id = h.room_id
        WHERE h.status = 'pending_payment' AND h.hold_expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          AND h.check_in <= ?1 AND h.check_out > ?1 AND coalesce(hr.category_id, h.category_id) = c.id) AS held
     FROM room_categories c WHERE c.is_active = 1
     ORDER BY c.sort_order, c.nightly_rate_kobo`,
    night,
  );
}

export function validateStay(checkIn: string | null | undefined, checkOut: string | null | undefined, guests: number | null | undefined, allowPast = false): asserts checkIn is string {
  if (!checkIn || !checkOut || !isIsoDate(checkIn) || !isIsoDate(checkOut)) throw new AppError("VALIDATION", "Choose check-in and check-out dates.");
  if (checkOut <= checkIn) throw new AppError("VALIDATION", "Check-out must be after check-in.");
  if (nightsBetween(checkIn, checkOut) > 90) throw new AppError("VALIDATION", "Stays longer than 90 nights must be arranged with the hotel.");
  const today = hotelToday();
  if (!allowPast && checkIn < tonight()) throw new AppError("VALIDATION", "Check-in can't be in the past.");
  if (checkIn > addDays(today, 730)) throw new AppError("VALIDATION", "Bookings open up to two years ahead.");
  if (guests == null || !Number.isInteger(guests) || guests < 1 || guests > 20) throw new AppError("VALIDATION", "Enter the number of guests.");
}

export function autoAssignRoomStatements(db: Db, reservationId: string): Stmt[] {
  return [
    db
      .prepare(
        `UPDATE reservations SET room_id = (
           SELECT rm.id FROM rooms rm
           WHERE rm.category_id = reservations.category_id AND rm.is_active = 1 AND rm.service_status = 'in_service'
             AND NOT EXISTS (
               SELECT 1 FROM reservations o WHERE o.room_id = rm.id AND o.id <> reservations.id
                 AND o.status IN ('pending_payment', 'confirmed', 'checked_in')
                 AND o.check_in < reservations.check_out AND reservations.check_in < ${stayEndSql("o")})
           ORDER BY rm.id IS reservations.preferred_room_id DESC, rm.readiness = 'ready' DESC, length(rm.room_number), rm.room_number
           LIMIT 1)
         WHERE id = ? AND room_id IS NULL`,
      )
      .bind(reservationId),
    db
      .prepare(
        `INSERT INTO activity_log (actor_id, actor_type, action, entity_type, entity_id, summary, metadata)
         SELECT NULL, 'system', 'reservation.room_auto_assigned', 'reservation', r.id,
                'Room ' || rm.room_number || ' assigned automatically to ' || r.reference || ' on payment',
                json_object('room_id', rm.id)
         FROM reservations r JOIN rooms rm ON rm.id = r.room_id
         WHERE r.id = ?`,
      )
      .bind(reservationId),
  ];
}

/** Stays that put a guest in a room today: everyone checked in (whatever their dates), plus today's arrivals and departures. */
export function roomStays(db: Db, today: string) {
  return all<{ id: string; room_id: string; status: string; check_in: string; check_out: string; guest_name: string }>(
    db,
    `SELECT r.id, r.room_id, r.status, r.check_in, r.check_out, g.full_name AS guest_name
     FROM reservations r JOIN guests g ON g.id = r.guest_id
     WHERE r.room_id IS NOT NULL AND r.status IN ('checked_in', 'confirmed', 'pending_payment')
       AND (r.status = 'checked_in' OR (r.check_in <= ?1 AND r.check_out >= ?1))`,
    today,
  );
}

export type RoomChoice = { id: string; room_number: string; category_name: string; readiness: string; blocked: string | null };

/**
 * Every room for the room picker, with why it can't be chosen (UX brief): only free rooms can be
 * picked, and for a guest arriving today or already in house only clean ones. Others are shown
 * greyed: "Occupied · Adeyemi", "Booked · Eze", "Out of order", "Being cleaned", "To clean".
 */
export async function roomChoices(db: Db, reservationId: string, checkIn: string, checkOut: string, today: string): Promise<RoomChoice[]> {
  const rows = await all<{ id: string; room_number: string; category_name: string; readiness: string; service_status: string; holder: string | null; holder_status: string | null }>(
    db,
    `SELECT rm.id, rm.room_number, c.name AS category_name, rm.readiness, rm.service_status,
            (SELECT g.full_name FROM reservations r JOIN guests g ON g.id = r.guest_id
              WHERE r.room_id = rm.id AND r.id <> ?1 AND r.status IN ('pending_payment', 'confirmed', 'checked_in')
                AND r.check_in < ?3 AND ${stayEndSql("r")} > ?2 ORDER BY r.status = 'checked_in' DESC LIMIT 1) AS holder,
            (SELECT r.status FROM reservations r
              WHERE r.room_id = rm.id AND r.id <> ?1 AND r.status IN ('pending_payment', 'confirmed', 'checked_in')
                AND r.check_in < ?3 AND ${stayEndSql("r")} > ?2 ORDER BY r.status = 'checked_in' DESC LIMIT 1) AS holder_status
     FROM rooms rm JOIN room_categories c ON c.id = rm.category_id
     WHERE rm.is_active = 1`,
    reservationId,
    checkIn,
    checkOut,
  );
  const last = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;
  return rows
    .map((r) => {
      let blocked: string | null = null;
      if (r.service_status === "maintenance") blocked = "Out of order";
      else if (r.holder) blocked = `${r.holder_status === "checked_in" ? "Occupied" : "Booked"} · ${last(r.holder)}`;
      else if (checkIn <= today && r.readiness !== "ready") blocked = r.readiness === "cleaning_in_progress" ? "Being cleaned" : "To clean";
      return { id: r.id, room_number: r.room_number, category_name: r.category_name, readiness: r.readiness, blocked };
    })
    .sort((a, b) => a.room_number.localeCompare(b.room_number, undefined, { numeric: true }));
}
