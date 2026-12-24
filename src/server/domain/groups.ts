// Rooms booked together for one guest (reservations.group_id): seeing them side by side and taking one payment for
// all of them. Each room keeps its own booking, payment record and receipt, so reports, refunds and check-out work
// exactly as for any other booking.

import { AppError } from "@/lib/errors";
import { formatNaira } from "@/lib/format";
import { ALL_STAFF, all, requireRole, type Actor, type Db } from "../db";
import { checkDetails, duplicateError, duplicateWarning, type Method } from "./payment-details";
import { recordOfflinePayment } from "./payments";

export type GroupRoom = {
  id: string; reference: string; status: string; category: string; roomNumber: string | null;
  checkIn: string; checkOut: string; dueKobo: number; paidKobo: number; owedKobo: number;
};
export type BookingGroup = { id: string; guestName: string; rooms: GroupRoom[]; owedKobo: number; payable: GroupRoom[] };

const PAYABLE = ["pending_payment", "confirmed", "checked_in", "checked_out"];

/** The rooms of a group, in the order they were booked, with what each still owes (a waiting change included). */
export async function bookingGroup(db: Db, actor: Actor, groupId: string): Promise<BookingGroup | null> {
  requireRole(actor, [...ALL_STAFF, "finance"]);
  const rows = await all<Omit<GroupRoom, "owedKobo"> & { guestName: string; pendingKobo: number }>(
    db,
    `SELECT r.id, r.reference, r.status, c.name AS category, rm.room_number AS roomNumber, r.check_in AS checkIn, r.check_out AS checkOut, g.full_name AS guestName,
            r.total_amount_kobo + r.extras_kobo + r.room_change_kobo - r.discount_kobo AS dueKobo,
            (SELECT coalesce(sum(CASE WHEN p.kind = 'payment' THEN p.amount_kobo ELSE -p.amount_kobo END), 0) FROM payments p WHERE p.reservation_id = r.id AND p.status = 'successful') AS paidKobo,
            (SELECT coalesce(sum(x.amount_kobo), 0) FROM reservation_changes x WHERE x.reservation_id = r.id AND x.status = 'pending') AS pendingKobo
     FROM reservations r JOIN guests g ON g.id = r.guest_id JOIN room_categories c ON c.id = r.category_id LEFT JOIN rooms rm ON rm.id = r.room_id
     WHERE r.group_id = ? ORDER BY r.created_at, r.reference`,
    groupId,
  );
  if (!rows.length) return null;
  const rooms: GroupRoom[] = rows.map((r) => ({
    id: r.id, reference: r.reference, status: r.status, category: r.category, roomNumber: r.roomNumber, checkIn: r.checkIn, checkOut: r.checkOut,
    dueKobo: r.dueKobo, paidKobo: r.paidKobo, owedKobo: PAYABLE.includes(r.status) ? Math.max(0, r.dueKobo + r.pendingKobo - r.paidKobo) : 0,
  }));
  const payable = rooms.filter((r) => r.owedKobo > 0);
  return { id: groupId, guestName: rows[0]!.guestName, rooms, payable, owedKobo: payable.reduce((n, r) => n + r.owedKobo, 0) };
}

/** Every receipt given for the rooms of a group, newest first (to print again after a payment for all of them). */
export async function groupReceipts(db: Db, actor: Actor, groupId: string): Promise<{ reference: string; receiptNumber: string; amountKobo: number; at: string }[]> {
  requireRole(actor, [...ALL_STAFF, "finance"]);
  return all(
    db,
    `SELECT r.reference, p.receipt_number AS receiptNumber, p.amount_kobo AS amountKobo, p.paid_at AS at
     FROM payments p JOIN reservations r ON r.id = p.reservation_id
     WHERE r.group_id = ? AND p.status = 'successful' AND p.kind = 'payment' AND p.receipt_number IS NOT NULL ORDER BY p.paid_at DESC, r.reference`,
    groupId,
  );
}

export type GroupPaymentInput = {
  groupId: string;
  /** The total the desk saw on screen: if a room was paid or changed meanwhile, nothing is recorded. */
  expectedKobo: number;
  method: Method;
  reference?: string | null; senderName?: string | null; slipLast4?: string | null; terminal?: string | null;
  paidOn: string;
  confirmReceived: boolean;
  duplicateOk?: boolean;
  /** The form's own ids, one per room still owing (in the group's order): a retry returns the same payments. */
  paymentIds: string[];
};

/**
 * One payment from the guest covering every room of the group that still owes: recorded as one payment per room,
 * each for exactly what that room owes, with the same method and reference, so every booking is settled and has its
 * own receipt. The transfer reference or POS slip is checked for a repeat once, against the whole amount.
 */
export async function recordGroupPayment(db: Db, actor: Actor, v: GroupPaymentInput): Promise<{ totalKobo: number; receipts: { reference: string; receiptNumber: string; amountKobo: number }[] }> {
  requireRole(actor, ALL_STAFF);
  const group = await bookingGroup(db, actor, v.groupId);
  if (!group) throw new AppError("NOT_FOUND", "These rooms weren't booked together.");
  // Sent twice (a double tap, slow Wi-Fi): the payments made the first time are found by the form's ids. They are
  // returned as they are, and only rooms still owing are paid, each with an id not used yet.
  const earlier = v.paymentIds.length
    ? await all<{ id: string; reference: string; receipt_number: string; amount_kobo: number }>(
        db,
        `SELECT p.id, r.reference, p.receipt_number, p.amount_kobo FROM payments p JOIN reservations r ON r.id = p.reservation_id
         WHERE r.group_id = ? AND p.id IN (${v.paymentIds.map(() => "?").join(",")}) ORDER BY r.created_at, r.reference`,
        v.groupId,
        ...v.paymentIds,
      )
    : [];
  const receipts = earlier.map((e) => ({ reference: e.reference, receiptNumber: e.receipt_number, amountKobo: e.amount_kobo }));
  const unused = v.paymentIds.filter((id) => !earlier.some((e) => e.id === id));
  if (!earlier.length) {
    if (!group.payable.length) throw new AppError("VALIDATION", "Every room in this booking is already paid.");
    if (group.owedKobo !== v.expectedKobo) throw new AppError("CONFLICT", `The amount owed changed to ${formatNaira(group.owedKobo)} while this was open. Check it and try again.`);
    if (v.paymentIds.length < group.payable.length || new Set(v.paymentIds).size !== v.paymentIds.length) throw new AppError("VALIDATION", "Reload the page and try again.");
    if (v.confirmReceived !== true) throw new AppError("VALIDATION", "Confirm that the hotel has received this money before recording it.");
    const details = await checkDetails(db, { ...v, seenInBankApp: v.confirmReceived });
    if (!v.duplicateOk) {
      const dup = await duplicateWarning(db, v.method, details, group.owedKobo);
      if (dup) throw duplicateError(dup);
    }
  }
  for (const room of group.payable) {
    const paymentId = unused.shift();
    if (!paymentId) break; // every id was used the first time: nothing more to pay from this form
    try {
      const r = await recordOfflinePayment(db, actor, {
        reservationId: room.id, paymentId, amountKobo: room.owedKobo, method: v.method, reference: v.reference, senderName: v.senderName,
        slipLast4: v.slipLast4, terminal: v.terminal, paidOn: v.paidOn, confirmReceived: true, duplicateOk: true,
        notes: `Paid together with ${group.rooms.length - 1} other room${group.rooms.length === 2 ? "" : "s"}`,
      });
      receipts.push({ reference: room.reference, receiptNumber: r.receiptNumber, amountKobo: room.owedKobo });
    } catch (err) {
      // Say exactly where it stopped: the rooms before this one are paid and stay paid.
      const paid = receipts.map((x) => x.reference).join(", ");
      const why = err instanceof AppError ? err.message : "Something went wrong.";
      throw new AppError("CONFLICT", `${room.reference} could not be paid: ${why}${paid ? ` Already recorded: ${paid}.` : ""} Open the booking to finish.`, { cause: err });
    }
  }
  return { totalKobo: receipts.reduce((n, r) => n + r.amountKobo, 0), receipts };
}
