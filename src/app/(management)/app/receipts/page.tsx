import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Printer } from "lucide-react";
import { AccessDenied } from "@/components/management/access-denied";
import { PageHeader } from "@/components/management/page-header";
import { ListToolbar } from "@/components/management/toolbar";
import { EmptyState, LoadingState } from "@/components/ui/feedback";
import { paymentMethod } from "@/domain/status";
import { formatDateTime, formatNaira, plural } from "@/lib/format";
import { canAny } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils/cn";
import { actorOf, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db";
import { searchReceipts } from "@/server/domain/receipts";

export const metadata: Metadata = { title: "Receipts" };

const th = "px-4 py-2.5 text-left text-[13px] font-medium text-ink-500";
const td = "px-4 py-2.5 align-top";

/** Every receipt in one place (room payments and restaurant & bar sales): find it, open it, print it again. */
async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff();
  if (!canAny(staff.role, ["payments.record", "pos.sell", "pos.view", "reports.view"])) return <AccessDenied />;
  const actor = actorOf(staff);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const rows = await searchReceipts(await getDb(), actor, q);
  const searching = q.length >= 2;
  return (
    <div className="space-y-3.5">
      <ListToolbar action="/app/receipts" placeholder="Receipt number, guest name, phone, reference or amount" defaultQuery={q} />
      <p className="text-sm text-ink-600">
        {searching ? <>{rows.length >= 100 ? "The first 100 receipts" : plural(rows.length, "receipt")} for “{q}”. <Link href="/app/receipts" className="font-medium text-navy-800 hover:underline">Clear search</Link></> : "The latest receipts. Type to find an older one."}
      </p>
      {rows.length ? (
        <div className="overflow-clip rounded-xl border border-hairline bg-white">
          <div className="relative max-h-[70vh] overflow-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="sticky top-0 z-10 bg-white shadow-[inset_0_-1px_0_var(--color-hairline)]">
                <tr>
                  <th scope="col" className={th}>Receipt</th>
                  <th scope="col" className={th}>When</th>
                  <th scope="col" className={th}>For</th>
                  <th scope="col" className={th}>Paid by</th>
                  <th scope="col" className={th}>Taken by</th>
                  <th scope="col" className={cn(th, "text-right")}>Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {rows.map((r) => (
                  <tr key={`${r.kind}-${r.number}`}>
                    <td className={td}>
                      <Link href={r.href} className="inline-flex items-center gap-1.5 font-semibold text-navy-800 hover:underline"><Printer className="size-3.5" aria-hidden /> {r.number}</Link>
                    </td>
                    <td className={cn(td, "whitespace-nowrap text-ink-700")}>{formatDateTime(r.at)}</td>
                    <td className={td}><span className="font-medium text-ink-900">{r.forWhom}</span><span className="block text-[13px] text-ink-500">{r.detail}{r.correction ? " · correction" : ""}</span></td>
                    <td className={cn(td, "text-ink-700")}>{r.method ? (paymentMethod[r.method as keyof typeof paymentMethod] ?? r.method) : "Card online"}</td>
                    <td className={cn(td, "text-ink-700")}>{r.takenBy ?? "Staff"}</td>
                    <td className={cn(td, "text-right font-semibold tabular-nums whitespace-nowrap", r.correction ? "text-[#a61b1b]" : "text-ink-900")}>{r.correction ? "−" : ""}{formatNaira(r.amountKobo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <EmptyState title={searching ? `No receipt matches “${q}”` : "No receipts yet"} description={searching ? "Try the receipt number, the guest's name or phone, the booking reference, or the amount." : "Receipts appear here as payments are taken."} />
      )}
    </div>
  );
}

export default function ReceiptsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <>
      <PageHeader title="Receipts" description="Find any receipt and print it again" />
      <div className="px-4 py-5 lg:px-7">
        <Suspense fallback={<LoadingState />}>
          <Content searchParams={props.searchParams} />
        </Suspense>
      </div>
    </>
  );
}
