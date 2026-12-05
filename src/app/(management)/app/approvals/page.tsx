import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/management/access-denied";
import { ApprovalsTable } from "@/components/management/approvals";
import { PageHeader } from "@/components/management/page-header";
import { LoadingState } from "@/components/ui/feedback";
import { TabNav, type TabItem } from "@/components/ui/tab-nav";
import { can } from "@/lib/auth/permissions";
import { actorOf, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db";
import { listApprovals, waitingCount, type ApprovalState } from "@/server/domain/approvals";

export const metadata: Metadata = { title: "Approvals" };

const href = (t: ApprovalState) => (t === "waiting" ? "/app/approvals" : `/app/approvals?tab=${t}`);
const items = (waiting?: number): TabItem[] => [
  { value: "waiting", label: waiting === undefined ? "Waiting" : `Waiting · ${waiting}`, href: href("waiting") },
  { value: "approved", label: "Approved", href: href("approved") },
  { value: "declined", label: "Declined", href: href("declined") },
];

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff();
  if (!can(staff.role, "payments.approve")) return <AccessDenied />;
  const tab = (await searchParams).tab;
  const state: ApprovalState = tab === "approved" || tab === "declined" ? tab : "waiting";
  const db = await getDb();
  const [rows, waiting] = await Promise.all([listApprovals(db, actorOf(staff), state), waitingCount(db)]);
  return (
    <div className="space-y-4 px-4 py-6 lg:px-8">
      <TabNav label="Approvals" items={items(waiting)} current={state} />
      <ApprovalsTable rows={rows} state={state} selfName={staff.fullName} />
    </div>
  );
}

export default function ApprovalsPage(props: PageProps<"/app/approvals">) {
  return (
    <>
      <PageHeader title="Approvals" description="Refunds and exceptions waiting for you." />
      <Suspense
        fallback={
          <div className="space-y-4 px-4 py-6 lg:px-8">
            <TabNav label="Approvals" items={items()} param="tab" defaultValue="waiting" />
            <LoadingState />
          </div>
        }
      >
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
