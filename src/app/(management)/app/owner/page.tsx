import { Logo } from "@/components/brand/logo";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccessDenied } from "@/components/management/access-denied";
import { LoadingState } from "@/components/ui/feedback";
import { can } from "@/lib/auth/permissions";
import { formatDate, formatNaira } from "@/lib/format";
import { actorOf, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db";
import { ownerSnapshot } from "@/server/domain/owner";

export const metadata: Metadata = { title: "Owner" };

const short = (kobo: number) => (kobo >= 100_000_000 ? `₦${(kobo / 100_000_000).toFixed(kobo >= 1_000_000_000 ? 0 : 1)}m` : kobo >= 100_000 ? `₦${Math.round(kobo / 100_000)}k` : formatNaira(kobo));

/** Label and amount rows, each with a thin bar showing its share of the total. */
function Rows({ rows, values, total, empty }: { rows: [string, string][]; values: number[]; total: number; empty?: string }) {
  if (!rows.length) return <p className="border-t border-hairline px-4 py-3 text-sm text-ink-600 lg:px-6">{empty ?? "Nothing yet."}</p>;
  return (
    <ul className="divide-y divide-hairline border-t border-hairline">
      {rows.map(([name, value], i) => (
        <li key={name} className="px-4 py-2.5 lg:px-6">
          <div className="flex justify-between gap-3 text-sm"><span className="text-ink-900">{name}</span><span className="font-semibold tabular-nums text-ink-900">{value}</span></div>
          <div className="mt-1.5 h-1.5 rounded-full bg-[#eceae4]"><div className="h-full rounded-full bg-navy-800" style={{ width: `${total > 0 ? Math.max(0, Math.min(100, Math.round((values[i]! / total) * 100))) : 0}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** The owner's phone dashboard (design X13; FUNCTIONALITY.md section 12). View only: no buttons that change anything. */
async function Content() {
  const staff = await requireStaff();
  if (!can(staff.role, "staff.manage")) return <AccessDenied />;
  const s = await ownerSnapshot(await getDb(), actorOf(staff));
  const max = Math.max(1, ...s.week.map((d) => d.kobo));
  const updated = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
  const tile = "rounded-xl border border-hairline bg-white p-4 lg:p-6";
  const label = "text-[13px] font-medium text-ink-500 lg:text-[15px]";
  const big = "text-3xl font-bold tabular-nums lg:mt-1 lg:text-4xl";
  const note = "text-[13px] text-ink-500 tabular-nums lg:mt-1 lg:text-sm";
  const card = "rounded-xl border border-hairline bg-white";
  const h2 = "flex flex-wrap items-center gap-x-2 px-4 py-3 text-base font-bold lg:px-6 lg:py-4 lg:text-lg";
  const h3 = "border-t border-hairline px-4 pt-3 pb-1 text-[13px] font-semibold text-ink-500 lg:px-6";
  const count = "rounded-md bg-[#eceae4] px-1.5 text-[13px] tabular-nums text-ink-700";
  const watchRow = "flex min-h-12 items-center justify-between gap-3 px-4 py-2.5 hover:bg-ivory-100 lg:px-6";
  const sub = "block text-[13px] font-normal text-ink-500";
  const amount = "shrink-0 font-semibold tabular-nums";
  return (
    <div className="mx-auto w-full max-w-[430px] space-y-4 px-4 py-5 md:max-w-none md:px-6 lg:space-y-6 lg:px-8 lg:py-8">
      <header>
        <Logo className="mb-2 w-20 lg:hidden" />
        <h1 className="hidden font-display text-3xl text-navy-950 lg:block">Owner overview</h1>
        <p className="text-sm text-ink-500 lg:mt-1 lg:text-base">{formatDate(s.today, { weekday: true, year: false })} · updated {updated}</p>
      </header>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:gap-5">
        <div className={tile}><p className={label}>Tonight</p><p className={big}>{s.occupancy.pct}%</p><p className={note}>{s.occupancy.sold} of {s.occupancy.rooms} rooms</p></div>
        <div className={tile}><p className={label}>Taken today</p><p className={big}>{short(s.takenTodayKobo)}</p><p className={note}>rooms, bar, hall</p></div>
        <div className={tile}><p className={label}>Bar today</p><p className={big}>{formatNaira(s.bar.kobo)}</p><p className={note}>{s.bar.orders} order{s.bar.orders === 1 ? "" : "s"}</p></div>
        <div className={tile}><p className={label}>Overdue</p><p className={`${big} ${s.overdue.guests ? "text-[#a61b1b]" : ""}`}>{s.overdue.guests}</p><p className={note}>{!s.overdue.guests ? "nobody" : s.overdue.owedKobo ? `owe ${formatNaira(s.overdue.owedKobo)}` : "all paid"}</p></div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <section className="rounded-xl border border-hairline bg-white">
          <h2 className="flex items-center gap-2 px-4 py-3 text-base font-bold lg:px-6 lg:py-4 lg:text-lg">Anything wrong? <span className={`rounded-md px-1.5 text-[13px] tabular-nums ${s.wrong.length ? "bg-[#fde8e8] text-[#a61b1b]" : "bg-[#e7f6ec] text-[#166534]"}`}>{s.wrong.length}</span></h2>
          {s.wrong.length ? (
            <ul className="divide-y divide-hairline border-t border-hairline">
              {s.wrong.map((w, i) => (
                <li key={i}><Link href={w.href} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5 text-sm text-ink-900 hover:bg-ivory-100 lg:min-h-14 lg:px-6 lg:text-[15px]"><span>{w.text}</span><span aria-hidden className="text-ink-400">›</span></Link></li>
              ))}
            </ul>
          ) : (
            <p className="border-t border-hairline px-4 py-3 text-sm text-ink-600 lg:px-6 lg:py-4 lg:text-[15px]">Nothing needs you.</p>
          )}
        </section>
        <section className="rounded-xl border border-hairline bg-white p-4 lg:p-6">
          <h2 className="text-base font-bold lg:text-lg">Takings, last 7 days</h2>
          <div className="mt-3 flex h-32 items-end gap-2 lg:mt-5 lg:h-64 lg:gap-4" role="img" aria-label={`Takings: ${s.week.map((d) => `${formatDate(d.day, { weekday: true, year: false })} ${formatNaira(d.kobo)}`).join(", ")}`}>
            {s.week.map((d) => (
              <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span className="hidden text-xs font-medium text-ink-700 tabular-nums lg:block">{d.kobo ? short(d.kobo) : ""}</span>
                <div className={`w-full rounded-t ${d.day === s.today ? "bg-navy-900" : "bg-[#b3c3f0]"}`} style={{ height: `${Math.max(2, Math.round((d.kobo / max) * 100))}%` }} title={formatNaira(d.kobo)} />
                <span className="text-xs text-ink-500 lg:text-sm">
                  <span className="lg:hidden">{new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "narrow", timeZone: "UTC" })}</span>
                  <span className="hidden lg:inline">{new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <section className={card}>
          <h2 className={h2}>{s.month.label} so far <span className="font-normal text-ink-500">· {formatNaira(s.month.totalKobo)} received</span></h2>
          <Rows rows={s.month.departments.map((d) => [d.label, formatNaira(d.kobo)])} total={s.month.totalKobo} values={s.month.departments.map((d) => d.kobo)} />
          <h3 className={h3}>How it was paid</h3>
          <Rows rows={s.month.methods.map((m) => [m.label, formatNaira(m.kobo)])} total={s.month.totalKobo} values={s.month.methods.map((m) => m.kobo)} empty="No money received yet this month." />
        </section>
        <section className={card}>
          <h2 className={h2}>Who took the money <span className="font-normal text-ink-500">· {s.month.label}</span></h2>
          <Rows rows={s.month.staff.map((t) => [t.who, formatNaira(t.kobo)])} total={s.month.totalKobo} values={s.month.staff.map((t) => t.kobo)} empty="Nobody has taken a payment yet this month." />
          <p className="border-t border-hairline px-4 py-2.5 text-[13px] text-ink-500 lg:px-6"><Link href="/app/reports?tab=money&range=month" className="font-medium text-navy-800 hover:underline">Open the full money report</Link></p>
        </section>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <section className={card}>
          <h2 className={h2}>In the rooms now <span className={count}>{s.inHouse.length}</span>{s.arrivalsToday ? <span className="font-normal text-ink-500"> · {s.arrivalsToday} more due in today</span> : null}</h2>
          {s.inHouse.length ? (
            <ul className="max-h-80 divide-y divide-hairline overflow-auto border-t border-hairline">
              {s.inHouse.map((g) => (
                <li key={g.id}>
                  <Link href={`/app/reservations/${g.id}`} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-ivory-100 lg:px-6">
                    <span className="min-w-0"><span className="font-semibold text-ink-900">{g.room ? `Room ${g.room}` : "No room"}</span> <span className="text-ink-700">· {g.guest}</span><span className="block text-[13px] text-ink-500">{g.type}</span></span>
                    <span className={`shrink-0 text-[13px] tabular-nums ${g.overdue ? "font-semibold text-[#a61b1b]" : "text-ink-600"}`}>{g.overdue ? "was due out " : "out "}{formatDate(g.checkOut, { weekday: true, year: false })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="border-t border-hairline px-4 py-3 text-sm text-ink-600 lg:px-6">Nobody is checked in.</p>
          )}
        </section>

        <section className={card}>
          <h2 className={h2}>Money to watch <span className="font-normal text-ink-500">· {s.month.label}</span></h2>
          <ul className="divide-y divide-hairline border-t border-hairline text-sm">
            <li>
              <Link href="/app/payments/confirm" className={watchRow}>
                <span><span className="font-semibold text-ink-900">Transfers and POS not yet checked against the bank</span><span className={sub}>Someone should tick each one off against the bank statement.</span></span>
                <span className={`${amount} ${s.watch.toConfirm.count ? "text-[#8a4b06]" : ""}`}>{s.watch.toConfirm.count} · {formatNaira(s.watch.toConfirm.kobo)}</span>
              </Link>
            </li>
            <li>
              <Link href="/app/reservations?tab=all" className={watchRow}>
                <span><span className="font-semibold text-ink-900">Cancelled or no-show bookings holding a guest&apos;s money</span><span className={sub}>Each needs a decision: refund or keep.</span></span>
                <span className={`${amount} ${s.watch.refundsWaiting ? "text-[#8a4b06]" : ""}`}>{s.watch.refundsWaiting}</span>
              </Link>
            </li>
            <li className="px-4 py-2.5 lg:px-6">
              <p className="font-semibold text-ink-900">Payments corrected <span className="font-normal text-ink-500">· {s.watch.corrections.length} · {formatNaira(s.watch.corrections.reduce((n, c) => n + c.kobo, 0))} taken off</span></p>
              <p className={sub}>Staff can correct a desk payment recorded wrongly. The original is kept; check each reason.</p>
              {s.watch.corrections.length ? (
                <ul className="mt-1.5 max-h-48 space-y-1.5 overflow-auto">
                  {s.watch.corrections.map((c) => (
                    <li key={c.id} className="text-[13px]">
                      <span className="flex justify-between gap-3"><Link href={`/app/reservations/${c.reservationId}`} className="text-navy-800 hover:underline">{c.reference} · {c.who}</Link><span className="shrink-0 font-semibold tabular-nums text-[#a61b1b]">−{formatNaira(c.kobo)}</span></span>
                      <span className="block text-ink-600">{c.reason}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
            <li className="px-4 py-2.5 lg:px-6">
              <p className="font-semibold text-ink-900">Stays longer than the booking <span className="font-normal text-ink-500">· {s.watch.unbilled.reduce((n, u) => n + u.nights, 0)} nights, about {formatNaira(s.watch.unbilled.reduce((n, u) => n + u.kobo, 0))} at the booked rate</span></p>
              <p className={sub}>Guests checked out after their booked date. Check each was paid for, by an extension or a new booking.</p>
              {s.watch.unbilled.length ? (
                <ul className="mt-1.5 max-h-40 space-y-1 overflow-auto">
                  {s.watch.unbilled.map((u) => (
                    <li key={u.id} className="flex justify-between gap-3 text-[13px]"><Link href={`/app/reservations/${u.id}`} className="text-navy-800 hover:underline">{u.reference} · {u.guest}</Link><span className="shrink-0 tabular-nums text-ink-700">{u.nights} night{u.nights === 1 ? "" : "s"} · {formatNaira(u.kobo)}</span></li>
                  ))}
                </ul>
              ) : null}
            </li>
            <li className="px-4 py-2.5 lg:px-6">
              <p className="font-semibold text-ink-900">Till orders cancelled <span className="font-normal text-ink-500">· {s.watch.tillCancelled.reduce((n, c) => n + c.orders, 0)} cancelled, {s.watch.tillPaidOrders} paid</span></p>
              {s.watch.tillCancelled.length ? (
                <ul className="mt-1.5 space-y-1">
                  {s.watch.tillCancelled.map((c) => (
                    <li key={c.who} className="flex justify-between gap-3 text-[13px]"><span className="text-ink-800">{c.who}</span><span className="shrink-0 tabular-nums text-ink-700">{c.orders} · {formatNaira(c.kobo)}</span></li>
                  ))}
                </ul>
              ) : <p className={sub}>None this month.</p>}
            </li>
            <li className="px-4 py-2.5 lg:px-6">
              <p className="font-semibold text-ink-900">Discounts given <span className="font-normal text-ink-500">· {formatNaira(s.watch.discounts.reduce((n, d) => n + d.kobo, 0))}</span></p>
              {s.watch.discounts.length ? (
                <ul className="mt-1.5 space-y-1">
                  {s.watch.discounts.map((d) => (
                    <li key={d.code} className="flex justify-between gap-3 text-[13px]"><span className="text-ink-800">{d.code}</span><span className="shrink-0 tabular-nums text-ink-700">{d.bookings} booking{d.bookings === 1 ? "" : "s"} · {formatNaira(d.kobo)}</span></li>
                  ))}
                </ul>
              ) : <p className={sub}>No promo codes used this month.</p>}
            </li>
          </ul>
        </section>
      </div>
      <p className="text-center text-xs text-ink-500 lg:text-sm">View only. Changes are made on the hotel computers.</p>
    </div>
  );
}

export default function OwnerPage() {
  return <Suspense fallback={<LoadingState />}><Content /></Suspense>;
}
