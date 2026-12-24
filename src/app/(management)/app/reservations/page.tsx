import { hotelToday } from "@/lib/hotel-date";
import { can, canAny } from "@/lib/auth/permissions";
import { AccessDenied } from "@/components/management/access-denied";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/management/page-header";
import { PAGE_SIZE, Pager, pageFrom } from "@/components/management/pager";
import { ReservationTable } from "@/components/management/reservation-table";
import { BookingPanel } from "@/components/management/booking-panel";
import { withBooking, withoutBooking } from "@/lib/panel";
import { FilterSelect, ListToolbar } from "@/components/management/toolbar";
import { TabNav, type TabItem } from "@/components/ui/tab-nav";
import { buttonStyles } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { EmptyState, LoadingState } from "@/components/ui/feedback";
import { bookingSource, reservationStatus } from "@/domain/status";
import { requireStaff } from "@/server/auth";
import { listReservations, tabCounts, type ReservationTab } from "@/server/queries/reservations";
import { bookingStatuses } from "@/server/domain/booking-list";
import { FilterMultiMenu } from "@/components/management/filter-menu";

export const metadata: Metadata = { title: "Bookings" };

const tabs: Array<{ key: ReservationTab; label: string }> = [
  { key: "upcoming", label: "Upcoming" },
  { key: "in_house", label: "In house" },
  { key: "awaiting", label: "Awaiting payment" },
  { key: "attention", label: "Needs attention" },
  { key: "past", label: "Past" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
];

const tabItems = (counts?: Partial<Record<ReservationTab, number>>): TabItem[] =>
  tabs.map((t) => ({ value: t.key, label: t.label, href: `/app/reservations?tab=${t.key}`, count: t.key === "all" ? undefined : counts?.[t.key] }));

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

async function Content({ searchParams }: { searchParams: SP }) {
  const staff = await requireStaff();
  if (!canAny(staff.role, ["reservations.manage", "reports.view"])) return <AccessDenied />;
  const sp = await searchParams;
  const tab = (tabs.find((t) => t.key === one(sp.tab))?.key ?? "upcoming") as ReservationTab;
  const q = one(sp.q);
  // Just made from New booking with several rooms: their references, to say so above the list.
  const groupId = /^[0-9a-f-]{36}$/i.test(one(sp.group) ?? "") ? one(sp.group) : undefined;
  const together = (one(sp.together) ?? "").split(",").filter((r) => /^VL-[A-Z0-9]{4,12}$/.test(r)).slice(0, 8);
  const page = pageFrom(sp.page);
  // Several statuses at once ("status=confirmed,checked_in"); anything that isn't a status is dropped.
  const statuses = bookingStatuses(sp.status);
  const status = statuses.join(",") || undefined;
  const [fetched, counts] = await Promise.all([
    listReservations({ tab, q, statuses, source: one(sp.source), page, pageSize: PAGE_SIZE }),
    tabCounts(),
  ]);
  const rows = fetched.slice(0, PAGE_SIZE);
  const filtered = Boolean(q || status || one(sp.source));
  const count = !filtered && tab !== "all" ? counts[tab as keyof typeof counts] : page === 1 && fetched.length <= PAGE_SIZE ? rows.length : undefined;
  return (
    <>
    {one(sp.booking) ? <BookingPanel reference={one(sp.booking)!} closeHref={withoutBooking("/app/reservations", sp)} /> : null}
    {together.length > 1 ? (
      <div role="status" className="mb-3 rounded-xl border border-[#b7dfc3] bg-[#eaf6ee] px-4 py-3 text-sm text-[#14532d]">
        <span className="font-semibold">{together.length} rooms booked together:</span> {together.join(", ")}. Each room has its own booking below.{" "}
        {groupId ? <Link href={`/app/payments/group/${groupId}`} className="font-semibold underline">Take one payment for all {together.length} rooms</Link> : null}
        {groupId ? ", or open a room to pay for it alone. " : " "}Then check each room in.
      </div>
    ) : null}
    <TabNav label="Bookings" items={tabItems(counts)} current={tab} className="gap-[22px]" />
    <ListToolbar
      action="/app/reservations"
      placeholder="Name, phone or reference"
      defaultQuery={q}
      hidden={{ tab }}
      filtersActive={Boolean(status || one(sp.source))}
      filters={
        <>
          <FilterSelect name="source" label="Source" value={one(sp.source)} options={Object.entries(bookingSource)} />
          <FilterMultiMenu name="status" label="Status" values={statuses} options={Object.entries(reservationStatus).map(([k, v]) => [k, v.label])} />
        </>
      }
    />
    <Section title="Bookings" count={count}>
      {rows.length ? (
        <>
          <ReservationTable rows={rows} hrefFor={(r) => withBooking("/app/reservations", sp, r.reference)} today={hotelToday()} />
          <Pager basePath="/app/reservations" params={{ tab, q, status, source: one(sp.source) }} page={page} hasMore={fetched.length > PAGE_SIZE} />
        </>
      ) : (
        <div className="p-5"><EmptyState title={q ? "No bookings match your search" : "No bookings here"} description={q ? "Try a reference, a guest's name or phone number." : undefined} /></div>
      )}
    </Section>
    </>
  );
}

async function NewReservationButton() {
  const staff = await requireStaff();
  if (!can(staff.role, "reservations.manage")) return null;
  return <Link href="/app/reservations/new" className={buttonStyles()}>New booking</Link>;
}

export default function ReservationsPage(props: PageProps<"/app/reservations">) {
  return (
    <>
      <PageHeader
        title="Bookings"
        description="All bookings in one place"
        actions={<Suspense fallback={null}><NewReservationButton /></Suspense>}
      />
      <div className="space-y-3.5 px-4 py-5 lg:px-7">
        <Suspense
          fallback={
            <>
              <TabNav label="Bookings" items={tabItems()} param="tab" defaultValue="upcoming" className="gap-[22px]" />
              <LoadingState />
            </>
          }
        >
          <Content searchParams={props.searchParams} />
        </Suspense>
      </div>
    </>
  );
}
