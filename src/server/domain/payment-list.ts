import type { PaymentMethod, PaymentStatus } from "@/domain/status";
import { effectivePaymentView, type PaymentView } from "@/lib/auth/permissions";
import { hotelToday } from "@/lib/hotel-date";
import { ALL_STAFF, all, first, requireRole, type Actor, type Db } from "../db";
import { cleanSearch } from "../db-errors";

const PAYMENT_READERS = [...ALL_STAFF, "finance"] as const;

const HOTEL_DATE = (col: string) => `date(${col}, '+1 hour')`;
const PAID_OR_CREATED = "coalesce(p.paid_at, p.created_at)";

export function paymentScopeSql(view: PaymentView, staffId: string, today: string): { where: string; params: unknown[] } {
  switch (view) {
    case "all":
      return { where: "1", params: [] };
    case "today":
      return { where: `${HOTEL_DATE(PAID_OR_CREATED)} = ?`, params: [today] };
    case "mine":
      return { where: "p.recorded_by = ?", params: [staffId] };
  }
}

/**
 * Find payments by guest name, phone or email, booking reference, receipt number, transfer reference, sender's name,
 * POS slip digits, who recorded it, or the amount in naira. A phone typed the local way (0803…) matches +234803….
 */
export function paymentSearchSql(q: string): { where: string; params: unknown[] } {
  const like = `%${q}%`;
  const parts = [
    "g.full_name LIKE ?", "g.email LIKE ?", "r.reference LIKE ?", "p.receipt_number LIKE ?", "p.provider_reference LIKE ?",
    "p.sender_name LIKE ?", "p.slip_last4 LIKE ?", "s.full_name LIKE ?",
  ];
  const params: unknown[] = parts.map(() => like);
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 4) {
    parts.push("replace(replace(coalesce(g.phone, ''), ' ', ''), '-', '') LIKE ?");
    params.push(`%${digits.replace(/^0/, "")}%`);
  }
  if (/^[\d,]+$/.test(q) && digits.length >= 3 && digits.length <= 9) {
    parts.push("p.amount_kobo = ?");
    params.push(Number(digits) * 100);
  }
  return { where: `(${parts.join(" OR ")})`, params };
}

export type ListedPayment = {
  id: string; amount_kobo: number; kind: "payment" | "refund"; method: PaymentMethod | null; provider: "paystack" | "offline";
  provider_reference: string | null; status: PaymentStatus; paid_at: string | null; created_at: string; receipt_number: string | null;
  reservation_id: string; reference: string; guest_name: string; recorder: string | null; recorded_by: string | null;
  /** 1 while a transfer or POS payment waits in Payments to confirm. */
  to_confirm: number;
};

/** A desk transfer or POS payment nobody has checked yet: the same rule as Payments to confirm. */
const UNCHECKED = `p.provider = 'offline' AND p.kind = 'payment' AND p.method IN ('bank_transfer', 'pos_terminal')
    AND NOT EXISTS (SELECT 1 FROM payment_checks c WHERE c.source_type = 'payment' AND c.source_id = p.id)`;

const SELECT = `SELECT p.id, p.amount_kobo, p.kind, p.method, p.provider, coalesce(p.provider_reference, p.slip_last4, p.sender_name) AS provider_reference, p.status, p.paid_at, p.created_at,
    p.receipt_number, p.reservation_id, r.reference, g.full_name AS guest_name, s.full_name AS recorder, p.recorded_by,
    (${UNCHECKED}) AS to_confirm
  FROM payments p JOIN reservations r ON r.id = p.reservation_id JOIN guests g ON g.id = r.guest_id
  LEFT JOIN staff_profiles s ON s.id = p.recorded_by`;

export async function listPaymentsFor(
  db: Db,
  actor: Actor,
  opts: { view?: string; page?: number; size?: number; today?: string; q?: string },
): Promise<{ view: PaymentView; rows: ListedPayment[] }> {
  requireRole(actor, PAYMENT_READERS);
  const view = effectivePaymentView(actor.role, opts.view);
  const size = opts.size ?? 50;
  const page = Math.max(1, opts.page ?? 1);
  const q = cleanSearch(opts.q);
  // A search looks through every payment, whoever took it and whenever (the desk finds a guest's old receipt this
  // way; the same payments are already on each booking, which the desk can open).
  const scope = q.length >= 2 ? paymentSearchSql(q) : paymentScopeSql(view, actor.id, opts.today ?? hotelToday());
  const rows = await all<ListedPayment>(
    db,
    // Money received only (payments and corrections). Online attempts that didn't complete stay on the booking.
    `${SELECT} WHERE p.status = 'successful' AND ${scope.where} ORDER BY ${PAID_OR_CREATED} DESC, p.id LIMIT ? OFFSET ?`,
    ...scope.params,
    size + 1,
    (page - 1) * size,
  );
  return { view, rows };
}

export type FrontDeskSummary = {
  todayCount: number;
  mineCount: number;
  totals: { cash: number; transfer: number; cardOnline: number; pos: number; other: number };
  /** Desk transfers and POS payments waiting to be checked, and refunds asked for but not yet decided (any day). */
  toConfirm: { count: number; kobo: number };
  refundsDue: { count: number; kobo: number };
};

export async function frontDeskSummary(db: Db, actor: Actor, today = hotelToday()): Promise<FrontDeskSummary> {
  requireRole(actor, PAYMENT_READERS);
  const t = paymentScopeSql("today", actor.id, today);
  const m = paymentScopeSql("mine", actor.id, today);
  const [counts, waiting, totals] = await Promise.all([
    first<{ today: number; mine: number }>(
      db,
      `SELECT (SELECT count(*) FROM payments p WHERE ${t.where}) AS today, (SELECT count(*) FROM payments p WHERE ${m.where}) AS mine`,
      ...t.params,
      ...m.params,
    ),
    first<{ check_count: number; check_kobo: number; refund_count: number; refund_kobo: number }>(
      db,
      `SELECT (SELECT count(*) FROM payments p WHERE p.status = 'successful' AND ${UNCHECKED}) AS check_count,
              (SELECT coalesce(sum(p.amount_kobo), 0) FROM payments p WHERE p.status = 'successful' AND ${UNCHECKED}) AS check_kobo,
              (SELECT count(*) FROM refund_requests WHERE decided_at IS NULL) AS refund_count,
              (SELECT coalesce(sum(amount_kobo), 0) FROM refund_requests WHERE decided_at IS NULL) AS refund_kobo`,
    ),
    all<{ bucket: keyof FrontDeskSummary["totals"]; kobo: number }>(
      db,
      `SELECT CASE
           WHEN p.provider = 'paystack' THEN 'cardOnline'
           WHEN p.method = 'cash' THEN 'cash'
           WHEN p.method = 'bank_transfer' THEN 'transfer'
           WHEN p.method = 'pos_terminal' THEN 'pos'
           ELSE 'other' END AS bucket,
         sum(CASE WHEN p.kind = 'payment' THEN p.amount_kobo ELSE -p.amount_kobo END) AS kobo
       FROM payments p WHERE p.status = 'successful' AND ${t.where} GROUP BY bucket`,
      ...t.params,
    ),
  ]);
  const sum = { cash: 0, transfer: 0, cardOnline: 0, pos: 0, other: 0 };
  for (const r of totals) sum[r.bucket] = r.kobo;
  return {
    todayCount: counts?.today ?? 0,
    mineCount: counts?.mine ?? 0,
    totals: sum,
    toConfirm: { count: waiting?.check_count ?? 0, kobo: waiting?.check_kobo ?? 0 },
    refundsDue: { count: waiting?.refund_count ?? 0, kobo: waiting?.refund_kobo ?? 0 },
  };
}
