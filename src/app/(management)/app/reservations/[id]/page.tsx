import { AccessDenied } from "@/components/management/access-denied";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ReservationDetailView } from "@/components/management/reservation-detail";
import { LoadingState } from "@/components/ui/feedback";
import { can, canAny } from "@/lib/auth/permissions";
import { actorOf, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db";
import { bookingGroup } from "@/server/domain/groups";
import { getReservation, hotelToday } from "@/server/queries/reservations";
import { assignableRooms } from "@/server/queries/rooms";
import { managerToAskForDesk } from "@/server/queries/settings";
import { publicBookingRules } from "@/server/queries/booking";
import { checkInWhen, checkOutWhen } from "@/lib/stay-times";

export const metadata: Metadata = { title: "Booking" };

async function Content({ params, searchParams }: PageProps<"/app/reservations/[id]">) {
  const staff = await requireStaff();
  if (!canAny(staff.role, ["reservations.manage", "payments.record", "reports.view"])) return <AccessDenied />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [r, today] = await Promise.all([getReservation(id), hotelToday()]);
  if (!r) notFound();
  const canOverride = can(staff.role, "payments.override");
  const [rooms, manager, rules] = await Promise.all([
    can(staff.role, "reservations.manage") && ["pending_payment", "confirmed", "checked_in"].includes(r.status) ? assignableRooms(r.id, r.checkIn, r.checkOut) : Promise.resolve([]),
    canOverride || !can(staff.role, "reservations.manage") ? Promise.resolve(null) : managerToAskForDesk(),
    publicBookingRules(),
  ]);
  const sp = await searchParams;
  const group = r.groupId ? await bookingGroup(await getDb(), actorOf(staff), r.groupId) : null;
  return (
    <ReservationDetailView
      r={r}
      today={today}
      backHref="/app/reservations"
      paymentsHref={`/app/payments/record?reservation=${r.id}`}
      receiptHref={(n) => `/app/payments/receipt/${n}`}
      billHref={`/app/reservations/${r.id}/bill`}
      guestHref={`/app/guests/${r.guestId}`}
      rooms={rooms}
      maxGuests={r.maxGuests}
      canOverride={canOverride}
      canApprove={can(staff.role, "payments.approve")}
      canCorrect={can(staff.role, "payments.record") && can(staff.role, "reservations.manage")}
      group={group && group.rooms.length > 1 ? { id: group.id, owedKobo: group.owedKobo, canPay: can(staff.role, "payments.record"), rooms: group.rooms.map((g) => ({ id: g.id, reference: g.reference, status: g.status, category: g.category, roomNumber: g.roomNumber, owedKobo: g.owedKobo })) } : undefined}
      canManage={can(staff.role, "reservations.manage")}
      manager={manager}
      stayTimes={{ checkIn: checkInWhen(rules.checkInTime), checkOut: checkOutWhen(rules.checkOutTime) }}
      justCreated={sp.created === "1"}
      paidReceipt={typeof sp.paid === "string" && /^RCT-\d{4}-\d{6}$/.test(sp.paid) ? sp.paid : undefined}
    />
  );
}

export default function ReservationPage(props: PageProps<"/app/reservations/[id]">) {
  return (
    <Suspense fallback={<LoadingState />}>
      <Content {...props} />
    </Suspense>
  );
}
