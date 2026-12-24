import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { AccessDenied } from "@/components/management/access-denied";
import { GroupPaymentForm } from "@/components/management/group-payment";
import { PageHeader } from "@/components/management/page-header";
import { buttonStyles } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/feedback";
import { FormMessage } from "@/components/ui/form";
import { Printer } from "lucide-react";
import { can } from "@/lib/auth/permissions";
import { formatDate, formatNaira, plural } from "@/lib/format";
import { actorOf, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db";
import { bookingGroup, groupReceipts } from "@/server/domain/groups";
import { paymentSettings } from "@/server/domain/payment-details";

export const metadata: Metadata = { title: "Pay for rooms booked together" };

/** One payment for every room booked together (New booking with Rooms: 2 or more). */
async function Content({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff();
  if (!can(staff.role, "payments.record")) return <AccessDenied />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = await getDb();
  const [group, pay, receipts] = await Promise.all([bookingGroup(db, actorOf(staff), id), paymentSettings(db), groupReceipts(db, actorOf(staff), id)]);
  if (!group) notFound();
  const backHref = `/app/reservations/${group.rooms[0]!.id}`;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-5 lg:px-0">
      <p className="text-sm text-ink-600">
        <span className="font-semibold text-ink-900">{group.guestName}</span> · {plural(group.rooms.length, "room")} booked together
      </p>
      {group.payable.length ? (
        <GroupPaymentForm
          groupId={group.id}
          totalKobo={group.owedKobo}
          pay={pay}
          backHref={backHref}
          rooms={group.payable.map((r) => ({ id: r.id, reference: r.reference, owedKobo: r.owedKobo, label: `${r.category}${r.roomNumber ? ` · Room ${r.roomNumber}` : ""} · ${formatDate(r.checkIn, { year: false })} to ${formatDate(r.checkOut, { year: false })}` }))}
        />
      ) : (
        <FormMessage tone="success">Every room is paid. Nothing is owed on any of these rooms.</FormMessage>
      )}
      {receipts.length ? (
        <section aria-labelledby="group-receipts" className="rounded-xl border border-hairline bg-white">
          <h2 id="group-receipts" className="px-4 py-3 text-base font-bold text-ink-900">Receipts for these rooms</h2>
          <ul className="divide-y divide-hairline border-t border-hairline">
            {receipts.map((x) => (
              <li key={x.receiptNumber} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span><span className="font-semibold text-ink-900">{x.reference}</span> <span className="text-ink-600">· {formatNaira(x.amountKobo)}</span></span>
                <Link href={`/app/payments/receipt/${x.receiptNumber}`} className={buttonStyles({ variant: "secondary", size: "sm" })}><Printer className="size-4" aria-hidden /> {x.receiptNumber}</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {group.payable.length ? null : <Link href={backHref} className={buttonStyles({ variant: "secondary" })}>Back to the booking</Link>}
    </div>
  );
}

export default function GroupPaymentPage(props: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageHeader back="/app/reservations" title="One payment for all rooms" description="Rooms booked together for one guest" />
      <Suspense fallback={<LoadingState />}>
        <Content params={props.params} />
      </Suspense>
    </>
  );
}
