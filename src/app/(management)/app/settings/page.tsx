import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/management/access-denied";
import { PageHeader } from "@/components/management/page-header";
import { SettingsSection } from "@/components/management/settings";
import { BookingRulesForm, PaymentDetailsForm } from "@/components/management/settings-forms";
import { getDb } from "@/server/db";
import { paymentSettings } from "@/server/domain/payment-details";
import { LoadingState } from "@/components/ui/feedback";
import { TabNav, TabPanels } from "@/components/ui/tab-nav";
import { can } from "@/lib/auth/permissions";
import { requireStaff } from "@/server/auth";
import { ExtrasManager, PromoManager } from "@/components/management/booking-extras";
import { getBookingRules, getCatalogueSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Booking rules" };

type Tab = "rules" | "payments" | "extras" | "promos";
const TABS: [Tab, string][] = [["rules", "Rules"], ["payments", "Payment details"], ["extras", "Extras"], ["promos", "Promo codes"]];
const ITEMS = TABS.map(([value, label]) => ({ value, label, href: value === "rules" ? "/app/settings" : `/app/settings?tab=${value}` }));
const BAR = "mx-4 mt-4 lg:mx-8";

export default function SettingsPage(props: PageProps<"/app/settings">) {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader title="Booking rules" description="Changes apply to new bookings" />
          <TabNav label="Booking rules" items={ITEMS} param="tab" defaultValue="rules" className={BAR} />
          <LoadingState />
        </>
      }
    >
      <SettingsContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function SettingsContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff();
  if (!can(staff.role, "settings.manage")) return <AccessDenied />;
  const raw = (await searchParams).tab;
  const tab: Tab = TABS.some(([t]) => t === raw) ? (raw as Tab) : "rules";
  const [rules, catalogue, pay] = await Promise.all([getBookingRules(), getCatalogueSettings(), getDb().then(paymentSettings)]);
  return (
    <>
      <PageHeader title="Booking rules" description="Changes apply to new bookings" />
      <TabPanels
        label="Booking rules"
        items={ITEMS}
        initial={tab}
        className={BAR}
        panelClassName="px-4 py-4 lg:px-8"
        panels={{
          rules: <BookingRulesForm rules={rules} />,
          payments: (
            <SettingsSection title="Payment details" description="Bank account and POS terminals">
              <div className="p-5"><PaymentDetailsForm value={pay} /></div>
            </SettingsSection>
          ),
          extras: (
            <SettingsSection title="Extras" description="Guests can add these when they book online.">
              <ExtrasManager extras={catalogue.extras} />
            </SettingsSection>
          ),
          promos: (
            <SettingsSection title="Promo codes" description="Percent off the room price">
              <PromoManager promos={catalogue.promos} />
            </SettingsSection>
          ),
        }}
      />
    </>
  );
}
