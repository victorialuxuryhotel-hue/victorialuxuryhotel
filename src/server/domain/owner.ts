// The owner's phone dashboard (FUNCTIONALITY.md section 12, design X13): view only.

import { AppError } from "@/lib/errors";
import { formatNaira } from "@/lib/format";
import { businessDate, businessDaySql, hotelToday, tonight } from "@/lib/hotel-date";
import { all, first, type Actor, type Db } from "../db";
import { financeSummary } from "./finance";
import { toConfirmSummary } from "./payment-checks";
import { waitingCount } from "./approvals";
import { incomeReport } from "./reports";
import { currentFindings, forRole } from "./self-check";

export type OwnerSnapshot = {
  today: string;
  occupancy: { sold: number; rooms: number; pct: number };
  takenTodayKobo: number;
  bar: { kobo: number; orders: number };
  overdue: { guests: number; owedKobo: number };
  wrong: { text: string; href: string }[];
  week: { day: string; kobo: number }[];
  /** This month so far: money received by department and by how it was paid, and who took it. */
  month: {
    label: string;
    departments: { label: string; kobo: number }[];
    totalKobo: number;
    methods: { label: string; kobo: number }[];
    staff: { who: string; kobo: number }[];
  };
  /** Guests in the rooms now. */
  inHouse: { id: string; guest: string; room: string | null; type: string; checkOut: string; overdue: boolean }[];
  arrivalsToday: number;
  /** Money to watch (this month unless said): each is a control, not an accusation. */
  watch: {
    toConfirm: { count: number; kobo: number };
    refundsWaiting: number;
    tillCancelled: { who: string; orders: number; kobo: number }[];
    tillPaidOrders: number;
    discounts: { code: string; bookings: number; kobo: number }[];
    /** Payments corrected this month (the original is kept): who took money off, how much, and why. */
    corrections: { id: string; reservationId: string; reference: string; who: string; kobo: number; reason: string; at: string }[];
    /** Guests who left after their booked check-out date: nights stayed that no booking covers. */
    unbilled: { id: string; reference: string; guest: string; nights: number; kobo: number }[];
  };
};

const METHOD_LABELS = [["cash", "Cash"], ["transfer", "Bank transfer"], ["pos", "POS terminal"], ["cardOnline", "Card online"], ["other", "Other"]] as const;

export async function ownerSnapshot(db: Db, actor: Actor): Promise<OwnerSnapshot> {
  if (!actor || actor.role !== "owner") throw new AppError("FORBIDDEN", "This view is for the owner.");
  const today = hotelToday();
  const night = tonight();
  const monthStart = `${today.slice(0, 7)}-01`;
  const [monthMoney, monthIncome, inHouse, arrivals, toCheck, refundsWaiting, tillCancelled, tillPaid, discounts, unbilled, corrections] = await Promise.all([
    financeSummary(db, actor, "month", today),
    incomeReport(db, actor, "month", today),
    all<{ id: string; guest: string; room: string | null; type: string; checkOut: string }>(
      db,
      `SELECT r.id, g.full_name AS guest, rm.room_number AS room, c.name AS type, r.check_out AS checkOut
       FROM reservations r JOIN guests g ON g.id = r.guest_id JOIN room_categories c ON c.id = r.category_id LEFT JOIN rooms rm ON rm.id = r.room_id
       WHERE r.status = 'checked_in' ORDER BY r.check_out, rm.room_number`,
    ),
    first<{ n: number }>(db, "SELECT count(*) AS n FROM reservations WHERE status = 'confirmed' AND check_in = ?", night),
    toConfirmSummary(db, actor),
    first<{ n: number }>(db, "SELECT count(*) AS n FROM reservations WHERE status IN ('cancelled', 'no_show') AND attention_reason IS NOT NULL"),
    all<{ who: string; orders: number; kobo: number }>(
      db,
      `SELECT coalesce(s.full_name, 'Staff') AS who, count(*) AS orders, coalesce(sum(o.total_kobo), 0) AS kobo
       FROM pos_orders o LEFT JOIN staff_profiles s ON s.id = coalesce(o.closed_by, o.created_by)
       WHERE o.status = 'cancelled' AND ${businessDaySql("o.created_at")} >= ? GROUP BY coalesce(o.closed_by, o.created_by) ORDER BY kobo DESC LIMIT 6`,
      monthStart,
    ),
    first<{ n: number }>(db, `SELECT count(*) AS n FROM pos_orders WHERE status = 'paid' AND ${businessDaySql("paid_at")} >= ?`, monthStart),
    all<{ code: string; bookings: number; kobo: number }>(
      db,
      `SELECT promo_code AS code, count(*) AS bookings, coalesce(sum(discount_kobo), 0) AS kobo FROM reservations
       WHERE promo_code IS NOT NULL AND status IN ('confirmed', 'checked_in', 'checked_out') AND check_in >= ? GROUP BY promo_code ORDER BY kobo DESC`,
      monthStart,
    ),
    all<{ id: string; reference: string; guest: string; nights: number; kobo: number }>(
      db,
      `SELECT r.id, r.reference, g.full_name AS guest,
              CAST(julianday(date(r.checked_out_at, '+1 hour')) - julianday(r.check_out) AS INTEGER) AS nights,
              CAST(julianday(date(r.checked_out_at, '+1 hour')) - julianday(r.check_out) AS INTEGER) * r.nightly_rate_kobo AS kobo
       FROM reservations r JOIN guests g ON g.id = r.guest_id
       WHERE r.status = 'checked_out' AND r.checked_out_at IS NOT NULL AND date(r.checked_out_at, '+1 hour') > r.check_out AND r.check_out >= ?
       ORDER BY r.check_out DESC LIMIT 20`,
      monthStart,
    ),
    all<{ id: string; reservationId: string; reference: string; who: string; kobo: number; reason: string; at: string }>(
      db,
      `SELECT p.id, r.id AS reservationId, r.reference, coalesce(s.full_name, 'Staff') AS who, p.amount_kobo AS kobo, coalesce(p.notes, '') AS reason, p.paid_at AS at
       FROM payments p JOIN reservations r ON r.id = p.reservation_id LEFT JOIN staff_profiles s ON s.id = p.recorded_by
       WHERE p.kind = 'refund' AND p.status = 'successful' AND p.corrects_payment_id IS NOT NULL AND date(p.paid_at, '+1 hour') >= ?
       ORDER BY p.paid_at DESC LIMIT 30`,
      monthStart,
    ),
  ]);
  const [rooms, sold, income, bar, overdue, findings, issues, approvals] = await Promise.all([
    first<{ n: number }>(db, "SELECT count(*) AS n FROM rooms WHERE is_active = 1 AND service_status = 'in_service'"),
    first<{ n: number }>(db, "SELECT count(*) AS n FROM reservations WHERE status IN ('confirmed', 'checked_in') AND check_in <= ?1 AND check_out > ?1", night),
    incomeReport(db, actor, "7d", today),
    first<{ kobo: number; n: number }>(
      db,
      `SELECT coalesce(sum(total_kobo), 0) AS kobo, count(*) AS n FROM pos_orders WHERE status = 'paid' AND ${businessDaySql("paid_at")} = ?`,
      businessDate(),
    ),
    first<{ n: number; owed: number }>(
      db,
      `SELECT count(*) AS n, coalesce(sum(r.total_amount_kobo + r.extras_kobo + r.room_change_kobo - r.discount_kobo
              - (SELECT coalesce(sum(CASE WHEN p.kind = 'payment' THEN p.amount_kobo ELSE -p.amount_kobo END), 0) FROM payments p WHERE p.reservation_id = r.id AND p.status = 'successful')), 0) AS owed
       FROM reservations r WHERE r.status = 'checked_in' AND r.check_out < ?`,
      today,
    ),
    currentFindings(db),
    first<{ n: number; kobo: number }>(db, "SELECT count(*) AS n, coalesce(sum(amount_kobo), 0) AS kobo FROM payment_issues WHERE resolved_at IS NULL"),
    waitingCount(db),
  ]);
  const mine = forRole(findings, "owner");
  const byCheck = (c: string) => mine.filter((f) => f.check === c);
  const wrong: OwnerSnapshot["wrong"] = [];
  const toConfirm = byCheck("payments_to_confirm");
  if (toConfirm.length) wrong.push({ text: toConfirm[0]!.message, href: "/app/payments/confirm" });
  if (overdue?.n) wrong.push({ text: `${overdue.n} guest${overdue.n === 1 ? "" : "s"} overdue${overdue.owed > 0 ? ` · owe ${formatNaira(overdue.owed)}` : ", all paid"}`, href: "/app/today#overdue" });
  for (const f of byCheck("closing_unverified")) wrong.push({ text: f.message, href: "/app/sales/closing" });
  for (const f of byCheck("in_house_owes").slice(0, 3)) wrong.push({ text: f.message, href: "/app/today" });
  if (issues?.n) wrong.push({ text: `${issues.n} card payment${issues.n === 1 ? "" : "s"} declined but debited · ${formatNaira(issues.kobo)}: check with the bank`, href: "/app/payments/confirm" });
  if (approvals) wrong.push({ text: `${approvals} approval${approvals === 1 ? "" : "s"} waiting`, href: "/app/approvals" });
  for (const f of byCheck("pin_lockout")) wrong.push({ text: f.message, href: "/app/station" });
  for (const f of mine.filter((x) => !["payments_to_confirm", "closing_unverified", "in_house_owes", "pin_lockout", "overdue_checkout"].includes(x.check))) wrong.push({ text: f.message, href: "/app" });
  const total = rooms?.n ?? 0;
  const soldN = Math.min(sold?.n ?? 0, total);
  return {
    today,
    occupancy: { sold: soldN, rooms: total, pct: total ? Math.round((soldN / total) * 100) : 0 },
    takenTodayKobo: income.daily.find((d) => d.day === today)?.total ?? 0,
    bar: { kobo: bar?.kobo ?? 0, orders: bar?.n ?? 0 },
    overdue: { guests: overdue?.n ?? 0, owedKobo: Math.max(0, overdue?.owed ?? 0) },
    wrong,
    week: income.daily.map((d) => ({ day: d.day, kobo: d.total })),
    month: {
      label: new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(new Date(`${monthStart}T00:00:00Z`)),
      departments: monthMoney.departments.map((d) => ({ label: d.label, kobo: d.incomeKobo })),
      totalKobo: monthMoney.incomeTotal,
      methods: METHOD_LABELS.map(([key, label]) => ({ label, kobo: monthIncome.byStaff.reduce((sum, t) => sum + t.byMethod[key], 0) })).filter((m) => m.kobo !== 0),
      staff: monthIncome.byStaff.slice(0, 8).map((t) => ({ who: t.who, kobo: t.total })),
    },
    inHouse: inHouse.map((g) => ({ ...g, overdue: g.checkOut < today })),
    arrivalsToday: arrivals?.n ?? 0,
    watch: {
      toConfirm: toCheck,
      refundsWaiting: refundsWaiting?.n ?? 0,
      tillCancelled,
      tillPaidOrders: tillPaid?.n ?? 0,
      discounts,
      unbilled,
      corrections,
    },
  };
}
