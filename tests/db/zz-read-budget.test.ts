// What each screen costs the database to read, at the size of a busy month. On 1 January 2027 the hotel used 90% of
// the day's D1 allowance (5,000,000 rows read) because two screens read every successful payment once per booking:
// fine at 20 bookings, 22,000 rows a visit at 130. Nothing checked rows read, only answers. This file does: a screen
// may read a few times the rows it is about, never "bookings × payments".
// Named zz- so it runs last, on top of everything the other files left in the database.
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor, Db } from "@/server/db";
import { LIST_COLUMNS, LIST_FROM, bookingTabCounts } from "@/server/domain/booking-list";
import { financeSummary } from "@/server/domain/finance";
import { listGuestRecords } from "@/server/domain/guest-list";
import { availableOnNight, roomStays } from "@/server/domain/inventory";
import { ownerSnapshot } from "@/server/domain/owner";
import { toConfirmSummary } from "@/server/domain/payment-checks";
import { frontDeskSummary, listPaymentsFor } from "@/server/domain/payment-list";
import { listMenu, listOrders, openOrders, payOrder, saveMenuItem, topSellers } from "@/server/domain/pos";
import { searchReceipts } from "@/server/domain/receipts";
import { incomeReport, occupancyReport } from "@/server/domain/reports";
import { currentFindings } from "@/server/domain/self-check";
import { availabilityForStay, findGuestsByName } from "@/server/domain/staff-booking";
import { movementProgress } from "@/server/domain/movements";
import { listActivity } from "@/server/domain/activity";
import { listApprovals, waitingCount } from "@/server/domain/approvals";
import { listBills } from "@/server/domain/bills";
import { calendarData } from "@/server/domain/calendar";
import { listHallBookings } from "@/server/domain/events";
import { checkOutSummary, registrationFor } from "@/server/domain/front-desk";
import { freeNights, roomChoices, searchAvailability } from "@/server/domain/inventory";
import { bookingGroup } from "@/server/domain/groups";
import { paymentsToConfirm } from "@/server/domain/payment-checks";
import { posReport } from "@/server/domain/pos-reports";
import { closingsReview, closingSummary } from "@/server/domain/pos";
import { expireUnpaidReservations, loadReservation, netPaid } from "@/server/domain/reservations";
import { globalSearch } from "@/server/domain/search";
import { listStock, stockMoves } from "@/server/domain/stock";
import { guestBookings } from "@/server/domain/guest-account";
import { writeFileSync } from "node:fs";
import { day, db, desk, exec, gm, insertReservation, makeCategory, makeGuest, owner, q1 } from "./helpers";

type Read = { sql: string; rows: number };

/** The test database, counting the rows each read touches (D1 reports it as meta.rows_read, what Cloudflare bills). */
function metered(real: Db): { db: Db; reads: Read[] } {
  const reads: Read[] = [];
  const wrap = (sql: string, stmt: D1PreparedStatement): D1PreparedStatement =>
    ({
      bind: (...args: unknown[]) => wrap(sql, stmt.bind(...args)),
      all: async () => {
        const r = await stmt.all();
        reads.push({ sql, rows: r.meta.rows_read ?? 0 });
        return r;
      },
      first: async (column?: string) => {
        const r = await stmt.all<Record<string, unknown>>();
        reads.push({ sql, rows: r.meta.rows_read ?? 0 });
        const row = r.results[0] ?? null;
        return column ? (row?.[column] ?? null) : row;
      },
      run: async () => {
        const r = await stmt.run();
        reads.push({ sql, rows: r.meta.rows_read ?? 0 });
        return r;
      },
    }) as unknown as D1PreparedStatement;
  // Reads only: a screen that goes on to write (the hold sweep, when a hold has lapsed) stops here, its reads counted.
  const batch = () => Promise.reject(new Error(WRITES));
  return { db: { prepare: (sql: string) => wrap(sql, real.prepare(sql)), batch } as unknown as Db, reads };
}

const WRITES = "metered: this screen went on to write";
const BOOKINGS = 120;
const ORDERS = 60;
let size = { bookings: 0, payments: 0, guests: 0, orders: 0, lines: 0, rooms: 0, menu: 0, activity: 0, stock: 0, one: 50 };
let barStaff: NonNullable<Actor>;
let aBooking = "";
let aGuestEmail = "";

async function measure(run: (d: Db) => Promise<unknown>): Promise<{ rows: number; worst: Read }> {
  const m = metered(db);
  await run(m.db).catch((err: unknown) => {
    if (!(err instanceof Error) || !String(err.message + String((err as { cause?: unknown }).cause ?? "")).includes(WRITES)) throw err;
  });
  const worst = m.reads.reduce((a, b) => (b.rows > a.rows ? b : a), { sql: "", rows: 0 });
  return { rows: m.reads.reduce((n, r) => n + r.rows, 0), worst };
}

beforeAll(async () => {
  // A month of one-night stays, each paid, each a different guest. Like the real hotel, most are in the past and
  // checked out (that history is what a careless query walks through); the rest are upcoming.
  const c = await makeCategory(4, { rateKobo: 5_500_000 });
  const past = Math.round(BOOKINGS * 0.75);
  // Newest first: a guest being checked in holds the room until tomorrow, so older stays must already be closed.
  for (let i = 0; i < past; i++) {
    const night = -(1 + Math.floor(i / 4));
    const id = await insertReservation({ categoryId: c.id, checkIn: day(night), checkOut: day(night + 1), roomId: c.roomIds[i % 4], status: "confirmed", guestId: await makeGuest(), rateKobo: 5_500_000 });
    await exec("UPDATE reservations SET status = 'checked_in' WHERE id = ?", id);
    await exec("UPDATE reservations SET status = 'checked_out' WHERE id = ?", id);
  }
  for (let i = past; i < BOOKINGS; i++) {
    await insertReservation({ categoryId: c.id, checkIn: day(2 + Math.floor((i - past) / 4)), checkOut: day(3 + Math.floor((i - past) / 4)), status: "confirmed", guestId: await makeGuest(), rateKobo: 5_500_000 });
  }
  // A month at the till: paid orders of three lines each.
  const mgrId = crypto.randomUUID();
  await exec("INSERT INTO staff_profiles (id, full_name, email, role, department, department_lead) VALUES (?, 'Budget Bar Lead', ?, 'front_desk', 'restaurant_bar', 1)", mgrId, `b-${mgrId.slice(0, 8)}@example.com`);
  barStaff = { id: mgrId, role: "restaurant_bar_manager" };
  const items: string[] = [];
  for (let i = 0; i < 6; i++) items.push(await saveMenuItem(db, barStaff, { name: `Budget item ${i} ${mgrId.slice(0, 5)}`, outlet: "bar", category: "soft_drinks", priceKobo: 100_000 + i * 1000, available: true, active: true }));
  for (let i = 0; i < ORDERS; i++) {
    await payOrder(db, barStaff, { id: crypto.randomUUID(), outlet: "bar", lines: [0, 1, 2].map((k) => ({ menuItemId: items[(i + k) % items.length]!, quantity: 1 + k })), method: "cash", cashReceivedKobo: 10_000_000 });
  }
  const n = (table: string) => q1<{ n: number }>(`SELECT count(*) AS n FROM ${table}`).then((r) => r.n);
  size = {
    bookings: await n("reservations"), payments: await n("payments"), guests: await n("guests"), orders: await n("pos_orders"), lines: await n("pos_order_items"),
    rooms: await n("rooms"), menu: await n("menu_items"), activity: await n("activity_log"), stock: (await n("stock_items")) + (await n("stock_moves")),
    one: 50, // a screen about a single booking or guest: a fixed handful of rows, whatever the hotel's size
  };
  const b = await q1<{ id: string; email: string }>("SELECT r.id, g.email FROM reservations r JOIN guests g ON g.id = r.guest_id WHERE r.status = 'confirmed' AND g.email IS NOT NULL ORDER BY r.created_at DESC LIMIT 1");
  aBooking = b.id;
  aGuestEmail = b.email;
}, 600_000);

describe("what each screen reads (D1 rows_read)", () => {
  // name, what it runs, and the tables it is about. The allowance is a few times those tables' rows: enough for a
  // screen that reads each of its rows a handful of times, far below one table multiplied by another.
  const TIMES = 6;
  const SLACK = 600;
  const screens: Array<[string, (d: Db) => Promise<unknown>, Array<keyof typeof size>]> = [
    ["dashboard: the money self-check", (d) => currentFindings(d), ["bookings", "payments", "orders"]],
    ["owner view", (d) => ownerSnapshot(d, owner), ["bookings", "payments", "orders", "lines", "rooms"]],
    ["guests list (first page)", (d) => listGuestRecords(d, { size: 50 }), ["guests", "bookings", "payments"]],
    ["returning guest by name", (d) => findGuestsByName(d, desk, "Test Guest"), ["guests", "bookings"]],
    ["bookings list (first page)", (d) => d.prepare(`SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE 1 ORDER BY r.check_in DESC, r.id LIMIT 51`).all(), ["bookings", "payments"]],
    ["bookings tab counts", (d) => bookingTabCounts(d, day(0)), ["bookings"]],
    ["today: progress", (d) => movementProgress(d, day(0), day(0)), ["bookings"]],
    ["rooms board", (d) => roomStays(d, day(0)), ["bookings", "rooms"]],
    ["new booking: rooms free tonight", (d) => availabilityForStay(d, desk, day(0), day(1)), ["bookings", "rooms"]],
    ["available tonight by type", (d) => availableOnNight(d, day(0)), ["bookings", "rooms"]],
    ["payments list (first page)", (d) => listPaymentsFor(d, gm, { size: 50 }), ["payments"]],
    ["payments: desk summary", (d) => frontDeskSummary(d, desk), ["payments"]],
    ["payments to confirm: count", (d) => toConfirmSummary(d, gm), ["payments", "orders"]],
    ["receipts (latest)", (d) => searchReceipts(d, owner, ""), ["payments", "orders"]],
    ["reports: income this month", (d) => incomeReport(d, gm, "month"), ["payments", "orders"]],
    ["reports: money this month", (d) => financeSummary(d, gm, "month"), ["payments", "orders"]],
    ["reports: occupancy this month", (d) => occupancyReport(d, gm, "month"), ["bookings", "rooms"]],
    ["till: best sellers", (d) => topSellers(d, barStaff), ["orders", "lines"]],
    ["till: menu", (d) => listMenu(d, barStaff), ["menu"]],
    ["till: open orders", (d) => openOrders(d, barStaff), ["orders"]],
    ["orders & receipts list", (d) => listOrders(d, barStaff, { from: day(-30), to: day(0) }), ["orders", "lines"]],
    ["till: sales report this month", (d) => posReport(d, barStaff, "month"), ["orders", "lines"]],
    ["till: my closing summary", (d) => closingSummary(d, barStaff, barStaff.id), ["orders"]],
    ["till: closings to review", (d) => closingsReview(d, barStaff), ["orders"]],
    ["stock list", (d) => listStock(d, barStaff), ["stock", "menu"]],
    ["stock movements", (d) => stockMoves(d, barStaff, {}), ["stock"]],
    ["calendar (14 nights)", (d) => calendarData(d, desk, day(0), 14), ["bookings", "rooms"]],
    ["global search", (d) => globalSearch(d, { guests: true, bookings: true, rooms: true }, "Test"), ["guests", "bookings", "rooms"]],
    ["payments to confirm (list)", (d) => paymentsToConfirm(d, gm), ["payments", "orders"]],
    ["approvals: waiting", (d) => listApprovals(d, gm, "waiting"), ["bookings", "payments"]],
    ["approvals: count", (d) => waitingCount(d), ["bookings"]],
    ["hall bookings", (d) => listHallBookings(d, desk), ["one"]],
    ["company bills", (d) => listBills(d, desk), ["one"]],
    ["activity (first page)", (d) => listActivity(d, gm, { range: "month", category: "all", routine: false, page: 1, size: 50 }), ["activity"]],
    ["one booking: its row and what it has paid", async (d) => { await loadReservation(d, aBooking); await netPaid(d, aBooking); }, ["one"]],
    ["one booking: check-out summary", (d) => checkOutSummary(d, desk, aBooking), ["one"]],
    ["one booking: registration card", (d) => registrationFor(d, desk, aBooking), ["one"]],
    ["one booking: rooms it could move to", (d) => roomChoices(d, aBooking, day(40), day(41), day(0)), ["rooms", "bookings"]],
    ["one booking: its group", (d) => bookingGroup(d, desk, crypto.randomUUID()), ["one"]],
    ["website: search for a stay", (d) => searchAvailability(d, day(3), day(5), 2), ["bookings", "rooms"]],
    ["website: free nights for the room pages", async (d) => freeNights(d, (await q1<{ s: string }>("SELECT group_concat(slug) AS s FROM (SELECT slug FROM room_categories WHERE is_active = 1 LIMIT 4)")).s.split(","), day(0), day(30)), ["bookings", "rooms"]],
    ["website: a guest's own bookings", (d) => guestBookings(d, aGuestEmail), ["one"]],
    ["every minute: expire unpaid holds", (d) => expireUnpaidReservations(d), ["one"]],
  ];

  it("no screen multiplies one table by another", async () => {
    const report: string[] = [];
    const over: string[] = [];
    for (const [name, run, tables] of screens) {
      const about = tables.reduce((n, t) => n + size[t], 0);
      const allowance = about * TIMES + SLACK;
      const { rows, worst } = await measure(run);
      report.push(`${String(rows).padStart(7)} of ${String(allowance).padStart(6)}  ${name}`);
      if (rows > allowance) over.push(`${name}: read ${rows} rows, allowance ${allowance} (${tables.join(" + ")} = ${about} rows). Worst query (${worst.rows}): ${worst.sql.replace(/\s+/g, " ").slice(0, 200)}`);
    }
    writeFileSync(".tmp/read-budget.txt", `Rows read per screen (tables: ${JSON.stringify(size)})\n${report.join("\n")}\n`);
    console.log(`\nRows read per screen (tables: ${JSON.stringify(size)})\n${report.join("\n")}\n`);
    expect(over).toEqual([]);
  }, 300_000);
});
