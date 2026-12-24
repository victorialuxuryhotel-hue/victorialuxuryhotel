// Find any receipt the hotel has given: room payments (RCT-…) and restaurant & bar sales (RB-…), newest first.

import { can } from "@/lib/auth/permissions";
import { AppError } from "@/lib/errors";
import { all, type Actor, type Db } from "../db";
import { cleanSearch } from "../db-errors";
import { paymentSearchSql } from "./payment-list";

export type ReceiptRow = {
  kind: "room" | "sale";
  number: string;
  at: string;
  /** Who or what it was for: the guest and booking, or the counter and order. */
  forWhom: string;
  detail: string;
  amountKobo: number;
  /** A correction takes money off: shown as a minus. */
  correction: boolean;
  method: string | null;
  takenBy: string | null;
  /** Where the receipt opens to print again. */
  href: string;
};

export const receiptScopes = (actor: Actor) => ({
  rooms: Boolean(actor) && (can(actor!.role, "payments.record") || can(actor!.role, "reports.view")),
  sales: Boolean(actor) && (can(actor!.role, "pos.sell") || can(actor!.role, "pos.view") || can(actor!.role, "reports.view")),
});

/**
 * Receipts matching the words typed: a receipt number, guest name, phone, booking reference, transfer reference,
 * sender, POS slip digits, order number, who took it, or the amount. With nothing typed: the latest ones.
 */
export async function searchReceipts(db: Db, actor: Actor, typed: string | undefined, limit = 100): Promise<ReceiptRow[]> {
  const scope = receiptScopes(actor);
  if (!scope.rooms && !scope.sales) throw new AppError("FORBIDDEN", "Your role can't see receipts.");
  const q = cleanSearch(typed);
  const searching = q.length >= 2;
  const like = `%${q}%`;
  const digits = q.replace(/\D/g, "");
  const amount = /^[\d,]+$/.test(q) && digits.length >= 3 && digits.length <= 9 ? Number(digits) * 100 : null;
  const room = searching ? paymentSearchSql(q) : { where: "1", params: [] as unknown[] };
  const [rooms, sales] = await Promise.all([
    scope.rooms
      ? all<{ number: string; at: string; guest: string; reference: string; kobo: number; kind: string; method: string | null; taken_by: string | null }>(
          db,
          `SELECT p.receipt_number AS number, p.paid_at AS at, g.full_name AS guest, r.reference, p.amount_kobo AS kobo, p.kind, p.method,
                  CASE WHEN p.provider = 'paystack' THEN 'Website' ELSE s.full_name END AS taken_by
           FROM payments p JOIN reservations r ON r.id = p.reservation_id JOIN guests g ON g.id = r.guest_id
           LEFT JOIN staff_profiles s ON s.id = p.recorded_by
           WHERE p.status = 'successful' AND p.receipt_number IS NOT NULL AND ${room.where}
           ORDER BY p.paid_at DESC LIMIT ?`,
          ...room.params,
          limit,
        )
      : Promise.resolve([]),
    scope.sales
      ? all<{ id: string; number: string; at: string; outlet: string; order_no: number; kobo: number; method: string | null; taken_by: string | null }>(
          db,
          `SELECT o.id, o.receipt_number AS number, o.paid_at AS at, o.outlet, o.number AS order_no, o.total_kobo AS kobo, o.method, s.full_name AS taken_by
           FROM pos_orders o LEFT JOIN staff_profiles s ON s.id = o.paid_by
           WHERE o.receipt_number IS NOT NULL AND o.paid_at IS NOT NULL
             ${searching ? `AND (o.receipt_number LIKE ?1 OR CAST(o.number AS TEXT) = ?2 OR o.payment_reference LIKE ?1 OR o.sender_name LIKE ?1 OR o.slip_last4 LIKE ?1 OR s.full_name LIKE ?1 OR o.total_kobo = ?3)` : ""}
           ORDER BY o.paid_at DESC LIMIT ?4`,
          like,
          digits || q,
          amount ?? -1,
          limit,
        )
      : Promise.resolve([]),
  ]);
  const rows: ReceiptRow[] = [
    ...rooms.map((p) => ({
      kind: "room" as const, number: p.number, at: p.at, forWhom: p.guest, detail: `Booking ${p.reference}`, amountKobo: p.kobo,
      correction: p.kind !== "payment", method: p.method, takenBy: p.taken_by, href: `/app/payments/receipt/${p.number}`,
    })),
    ...sales.map((o) => ({
      kind: "sale" as const, number: o.number, at: o.at, forWhom: o.outlet === "bar" ? "Bar" : "Restaurant", detail: `Order ${o.order_no}`, amountKobo: o.kobo,
      correction: false, method: o.method, takenBy: o.taken_by, href: `/app/sales/orders/${o.id}`,
    })),
  ];
  return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
