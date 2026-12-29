import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/management/access-denied";
import { PageHeader } from "@/components/management/page-header";
import { WalkIn } from "@/components/management/walk-in";
import { LoadingState } from "@/components/ui/feedback";
import { can } from "@/lib/auth/permissions";
import { addDays, isIsoDate, tonight } from "@/lib/hotel-date";
import { recordId } from "@/lib/ids";
import { actorOf, requireStaff } from "@/server/auth";
import { all, first, getDb } from "@/server/db";
import { paymentSettings } from "@/server/domain/payment-details";
import { availabilityForStay } from "@/server/domain/staff-booking";
import { roomToAskFor } from "@/server/queries/rooms";

export const metadata: Metadata = { title: "New booking" };

type Search = Promise<{ type?: string | string[]; checkIn?: string | string[]; room?: string | string[] }>;

/**
 * New booking: the one screen for every booking the desk takes (walk-in, phone, WhatsApp; tonight or a later date;
 * one room or several). It can open with a type (Today's "available tonight"), or a type, date and room (an empty
 * night on the calendar) already chosen.
 */
async function Content({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff();
  if (!can(staff.role, "reservations.manage")) return <AccessDenied />;
  const db = await getDb();
  const night = tonight();
  const sp = await searchParams;
  const arrive = typeof sp.checkIn === "string" && isIsoDate(sp.checkIn) && sp.checkIn >= night ? sp.checkIn : night;
  const [types, pay, hold, initial] = await Promise.all([
    all<{ id: string; name: string; rateKobo: number; maxOccupancy: number }>(
      db,
      "SELECT id, name, nightly_rate_kobo AS rateKobo, max_occupancy AS maxOccupancy FROM room_categories WHERE is_active = 1 ORDER BY sort_order, nightly_rate_kobo",
    ),
    paymentSettings(db),
    first<{ m: number; h: number }>(db, "SELECT walkin_hold_minutes AS m, staff_hold_hours AS h FROM hotel_settings WHERE id = 1"),
    availabilityForStay(db, actorOf(staff), arrive, addDays(arrive, 1)),
  ]);
  const typeId = types.find((t) => t.id === sp.type)?.id;
  const room = typeof sp.room === "string" && recordId().safeParse(sp.room).success ? await roomToAskFor(sp.room) : null;
  return (
    <WalkIn
      types={types}
      tonight={night}
      holdMinutes={hold?.m ?? 30}
      staffHoldHours={hold?.h ?? 24}
      pay={pay}
      initial={initial}
      start={{ typeId, arrive, roomId: room && room.categoryId === typeId ? room.id : undefined }}
    />
  );
}

export default function NewReservationPage({ searchParams }: { searchParams: Search }) {
  return (
    <>
      <PageHeader back="/app/reservations" title="New booking" description="Walk-in, phone or WhatsApp · tonight or a later date" />
      <div className="px-4 py-6 lg:px-8">
        <Suspense fallback={<LoadingState />}><Content searchParams={searchParams} /></Suspense>
      </div>
    </>
  );
}
