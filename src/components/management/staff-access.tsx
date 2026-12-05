"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { Badge, type Tone } from "@/components/ui/badge";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, Input } from "@/components/ui/form";
import { staffRole, type StaffRole } from "@/domain/status";
import type { StaffRow } from "@/domain/views";
import type { ActionResult } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { keepValues } from "@/lib/forms";
import { addDays, hotelDateOf } from "@/lib/hotel-date";
import { inviteStaff, makeOwner, resendInvite, updateStaff } from "@/server/staff";
import { setPin } from "@/server/station";

const fieldError = (state: ActionResult<unknown> | null, name: string) => (state && !state.ok ? state.fieldErrors?.[name]?.[0] : undefined);

const ROLE_HELP: Record<Exclude<StaffRole, "owner">, string> = {
  front_desk: "Bookings, check-in and out, room payments, room status and hall bookings.",
  hotel_manager: "Runs the hotel: everything front desk does, plus rates, booking rules, refunds, free upgrades, hotel reports and front-desk activity.",
  general_manager: "Everything front desk does, plus prices, reports, refunds and discounts. Can view the restaurant & bar.",
  finance: "Sales, payments and reports for every department. No bookings or rooms.",
  restaurant_bar: "The restaurant & bar till: take orders and payments, print receipts, close their day.",
  restaurant_bar_manager: "Runs the restaurant & bar: till, menu and prices, stock, voids, daily closing sign-off and reports.",
};
const ASSIGNABLE = ["front_desk", "hotel_manager", "restaurant_bar", "restaurant_bar_manager", "finance", "general_manager"] as const;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function RoleRadios({ name, value, onChange }: { name: string; value: Exclude<StaffRole, "owner">; onChange: (r: Exclude<StaffRole, "owner">) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] text-ink-700">Role</legend>
      <div className="divide-y divide-hairline rounded-md border border-hairline">
        {ASSIGNABLE.map((r) => (
          <label key={r} className="flex min-h-14 cursor-pointer items-start gap-3 px-4 py-3 has-[:checked]:bg-navy-50">
            <input type="radio" name={name} value={r} checked={value === r} onChange={() => onChange(r)} className="mt-0.5 size-5 shrink-0 accent-navy-800" />
            <span>
              <span className="block text-[15px] text-ink-900">{staffRole[r]}</span>
              <span className="block text-xs text-ink-500">{ROLE_HELP[r]}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const [state, action, pending] = useActionState(inviteStaff, null);
  const [role, setRole] = useState<Exclude<StaffRole, "owner">>("front_desk");
  if (state?.ok) {
    return (
      <div className="space-y-4">
        <FormMessage tone="success">Invitation sent to {state.data.email}. They&apos;ll get an email with a link to sign in.</FormMessage>
        <Button className="w-full" onClick={onDone}>Done</Button>
      </div>
    );
  }
  return (
    <form action={action} onSubmit={keepValues(action)} className="space-y-4">
      {state && !state.ok && !state.fieldErrors ? <FormMessage>{state.message}</FormMessage> : null}
      <Field label="Full name" htmlFor="sname" error={fieldError(state, "fullName")}>
        <Input id="sname" name="fullName" autoComplete="off" required />
      </Field>
      <Field label="Phone" optional htmlFor="sphone" hint="Shown only to signed-in staff, never to guests." error={fieldError(state, "phone")}>
        <Input id="sphone" name="phone" type="tel" inputMode="tel" autoComplete="off" />
      </Field>
      <Field label="Email" htmlFor="semail" error={fieldError(state, "email")}>
        <Input id="semail" name="email" type="email" autoComplete="off" required />
      </Field>
      <RoleRadios name="role" value={role} onChange={setRole} />
      <Button type="submit" size="lg" pending={pending} className="w-full">Send invitation</Button>
    </form>
  );
}

function ResendInvite({ staffId }: { staffId: string }) {
  const [state, action, pending] = useActionState(resendInvite, null);
  return (
    <form action={action} className="space-y-2 border-t border-hairline pt-5">
      <input type="hidden" name="staffId" value={staffId} />
      {state && !state.ok ? <FormMessage>{state.message}</FormMessage> : null}
      {state?.ok ? <FormMessage tone="success">Invitation sent again to {state.data.email}.</FormMessage> : null}
      <Button type="submit" variant="secondary" pending={pending} className="w-full">Send the invitation again</Button>
      <p className="text-xs text-ink-500">The earlier link stops working.</p>
    </form>
  );
}

/** The owner sets or resets a PIN for the counter and desk stations. The person chooses their own at their next sign-in. */
function PinForm({ s, isSelf }: { s: StaffRow; isSelf: boolean }) {
  const [pin, setPinValue] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const save = async () => {
    setPending(true);
    const r = await setPin({ staffId: s.id, pin });
    setPending(false);
    setPinValue("");
    setMessage(r.ok ? { ok: true, text: isSelf ? "Your PIN is changed." : `PIN set. Tell ${s.name.split(" ")[0]} in person; they choose their own the first time they sign in.` } : { ok: false, text: r.message });
  };
  return (
    <div className="space-y-3 border-t border-hairline pt-5">
      <p className="text-[15px] font-medium text-ink-900">PIN for shared stations</p>
      <p className="text-sm text-ink-600">
        {s.hasPin ? (s.pinMustChange ? "PIN set; they haven't chosen their own yet." : "Has a PIN.") : "No PIN yet: they can't sign in at the counter or desk stations."}
      </p>
      {message ? <FormMessage tone={message.ok ? "success" : "error"}>{message.text}</FormMessage> : null}
      <div className="flex flex-wrap items-end gap-3">
        <Field label={s.hasPin ? "New PIN" : "PIN"} hint="4 to 6 digits" htmlFor={`pin-${s.id}`}>
          <Input id={`pin-${s.id}`} type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))} className="w-32 tabular-nums" />
        </Field>
        <Button variant="secondary" pending={pending} disabled={pin.length < 4} onClick={save}>{s.hasPin ? "Reset PIN" : "Set PIN"}</Button>
      </div>
    </div>
  );
}

function ManageForm({ s, isSelf, onDone }: { s: StaffRow; isSelf: boolean; onDone: () => void }) {
  const [state, action, pending] = useActionState(updateStaff, null);
  const [ownerState, ownerAction, ownerPending] = useActionState(makeOwner, null);
  const [role, setRole] = useState<Exclude<StaffRole, "owner">>(s.role === "owner" ? "general_manager" : s.role);
  const [confirmOwner, setConfirmOwner] = useState(false);
  useEffect(() => {
    if (state?.ok || ownerState?.ok) onDone();
  }, [state, ownerState, onDone]);

  const save = (isActive: boolean) => (
    <>
      <input type="hidden" name="staffId" value={s.id} />
      <input type="hidden" name="isActive" value={String(isActive)} />
    </>
  );

  return (
    <div className="space-y-5">
      {state && !state.ok ? <FormMessage>{state.message}</FormMessage> : null}
      {ownerState && !ownerState.ok ? <FormMessage>{ownerState.message}</FormMessage> : null}

      {s.isActive ? (
        <form action={action} onSubmit={keepValues(action)} className="space-y-4">
          {save(true)}
          {s.role === "owner" ? <input type="hidden" name="role" value="owner" /> : <RoleRadios name="role" value={role} onChange={setRole} />}
          <Field label="Phone" optional htmlFor={`phone-${s.id}`}>
            <Input id={`phone-${s.id}`} name="phone" type="tel" inputMode="tel" defaultValue={s.phone ?? ""} />
          </Field>
          <Button type="submit" pending={pending} className="w-full">Save changes</Button>
        </form>
      ) : null}

      {s.isActive ? <PinForm s={s} isSelf={isSelf} /> : null}

      {s.isActive && s.role !== "owner" ? (
        <div className="border-t border-hairline pt-5">
          {confirmOwner ? (
            <form action={ownerAction} onSubmit={keepValues(ownerAction)} className="space-y-3 rounded-md border border-gold-500 p-4">
              <input type="hidden" name="staffId" value={s.id} />
              <input type="hidden" name="confirm" value="yes" />
              <p className="text-[15px] text-ink-900">Make {s.name} an owner?</p>
              <p className="text-sm text-ink-600">Owners can invite and remove staff, change roles and see everything. This is logged with your name.</p>
              <div className="grid grid-cols-2 gap-3">
                <Button variant="secondary" onClick={() => setConfirmOwner(false)} className="w-full">Cancel</Button>
                <Button type="submit" variant="accent" pending={ownerPending} className="w-full">Make owner</Button>
              </div>
            </form>
          ) : (
            <Button variant="ghost" className="w-full" onClick={() => setConfirmOwner(true)}>Make owner…</Button>
          )}
        </div>
      ) : null}

      {s.isActive && s.invited ? <ResendInvite staffId={s.id} /> : null}

      {!isSelf ? (
        <form action={action} onSubmit={keepValues(action)} className="border-t border-hairline pt-5">
          {save(!s.isActive)}
          <input type="hidden" name="role" value={s.role} />
          {s.isActive ? (
            <>
              <Button type="submit" variant="danger" pending={pending} className="w-full">Remove access</Button>
              <p className="mt-2 text-xs text-ink-500">They&apos;re signed out straight away. Their name stays on past records.</p>
            </>
          ) : (
            <Button type="submit" variant="secondary" pending={pending} className="w-full">Restore access</Button>
          )}
        </form>
      ) : (
        <p className="border-t border-hairline pt-5 text-xs text-ink-500">This is you. Another owner would need to change your access.</p>
      )}
    </div>
  );
}

function lastSeen(s: StaffRow, today: string): string {
  if (!s.lastSeen) return "—";
  const d = hotelDateOf(s.lastSeen);
  if (d === today) return `Today ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(s.lastSeen))}`;
  if (d === addDays(today, -1)) return "Yesterday";
  return formatDate(d, { weekday: false, year: d.slice(0, 4) !== today.slice(0, 4) });
}

function access(s: StaffRow): { tone: Tone; label: string; action: string } {
  if (!s.isActive) return { tone: "neutral", label: "No access", action: "Restore" };
  if (s.invited && !s.lastSeen) return { tone: "info", label: "Invited", action: "Resend invite" };
  return { tone: "success", label: "Active", action: "Edit" };
}

export function StaffAccess({ rows, selfId, today, inviteOpen }: { rows: StaffRow[]; selfId: string; today: string; inviteOpen: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const selected = rows.find((r) => r.id === open);

  return (
    <div className="space-y-3">
      <section className="overflow-clip rounded-xl border border-hairline bg-white">
        <h2 className="flex items-center gap-2.5 border-b border-hairline px-4 py-3 text-base font-bold text-ink-900">
          Staff <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-[#eceae4] px-2 text-[13px] font-semibold tabular-nums text-ink-700">{rows.length}</span>
        </h2>
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead>
              <tr className="border-b border-hairline text-[13px] text-ink-500">
                <th scope="col" className="px-4 py-2.5 font-medium">Person</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Role</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Last seen</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Access</th>
                <th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {rows.map((s) => {
                const a = access(s);
                return (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-2.5">
                        <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#e8eefb] text-[11px] font-bold text-navy-800">{initials(s.name)}</span>
                        <span className="min-w-0">
                          <span className="block font-semibold text-ink-900">{s.name}{s.id === selfId ? <span className="font-normal text-ink-500"> (you)</span> : null}</span>
                          <span className="block truncate text-[13px] text-ink-500">{s.email}</span>
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-ink-900">{staffRole[s.role]}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-900">{lastSeen(s, today)}</td>
                    <td className="px-4 py-2.5"><Badge tone={a.tone}>{a.label}</Badge></td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`${a.action}: ${s.name}`}
                        onClick={() => {
                          setOpenKey((k) => k + 1);
                          setOpen(s.id);
                        }}
                      >
                        {a.action}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-sm text-ink-600">Only the owner can invite, change roles or remove access. Removing someone keeps their name on everything they did.</p>

      <BottomSheet open={inviteOpen} onClose={() => router.replace("/app/staff", { scroll: false })} title="Invite someone" subtitle="They get an email with a link to sign in." dialogOnDesktop>
        <InviteForm onDone={() => router.replace("/app/staff", { scroll: false })} />
      </BottomSheet>

      <BottomSheet
        open={Boolean(selected)}
        onClose={() => setOpen(null)}
        title={selected?.name ?? ""}
        subtitle={selected ? `${staffRole[selected.role]} · ${selected.email}` : undefined}
        dialogOnDesktop
      >
        {selected ? <ManageForm key={openKey} s={selected} isSelf={selected.id === selfId} onDone={() => setOpen(null)} /> : null}
      </BottomSheet>
    </div>
  );
}
