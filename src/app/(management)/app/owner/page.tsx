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
      <p className="text-center text-xs text-ink-500 lg:text-sm">View only. Changes are made on the hotel computers.</p>
    </div>
  );
}

export default function OwnerPage() {
  return <Suspense fallback={<LoadingState />}><Content /></Suspense>;
}
