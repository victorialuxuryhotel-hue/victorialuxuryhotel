"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Printer } from "lucide-react";
import { Button, buttonStyles } from "@/components/ui/button";
import { Segmented } from "@/components/ui/choice";
import { Field, FormMessage, Input, Select } from "@/components/ui/form";
import { formatNaira } from "@/lib/format";
import { payGroup } from "@/server/payments";
import { BankLine, type PaySettings } from "./offline-payment-form";

type Method = "cash" | "bank_transfer" | "pos_terminal";
type Room = { id: string; reference: string; label: string; owedKobo: number };

/**
 * One payment for every room booked together that still owes. The guest pays once; the system records a payment and
 * a receipt for each room, so every booking is settled. The desk can still go back to the list and pay one room alone.
 */
export function GroupPaymentForm({ groupId, rooms, totalKobo, pay, backHref }: { groupId: string; rooms: Room[]; totalKobo: number; pay: PaySettings; backHref: string }) {
  // One id per room, made when the form opens: a double tap or a retry returns the same payments.
  const [paymentIds] = useState(() => rooms.map(() => crypto.randomUUID()));
  const [method, setMethod] = useState<Method>("bank_transfer");
  const [ref, setRef] = useState("");
  const [sender, setSender] = useState("");
  const [slip, setSlip] = useState("");
  const [terminal, setTerminal] = useState(pay.terminals[0] ?? "");
  const [seen, setSeen] = useState(false);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<{ totalKobo: number; receipts: { reference: string; receiptNumber: string; amountKobo: number }[] } | null>(null);
  const [pending, start] = useTransition();

  const ready = method === "cash" ? seen : method === "bank_transfer" ? seen && (ref.trim().length >= 3 || sender.trim().length >= 2) : /^\d{4}$/.test(slip) && Boolean(terminal) && seen;
  const send = (duplicateOk = false) =>
    start(async () => {
      setMessage(null);
      setDuplicate(null);
      const r = await payGroup({
        groupId, expectedKobo: totalKobo, method, reference: ref || null, senderName: sender || null, slipLast4: slip || null, terminal: terminal || null,
        confirmReceived: seen, duplicateOk, paymentIds,
      });
      if (r.ok) setDone(r.data);
      else if (r.fieldErrors?.duplicate) setDuplicate(r.fieldErrors.duplicate[0]!);
      else setMessage(r.message);
    });

  if (done) {
    return (
      <div className="space-y-4">
        <FormMessage tone="success">{formatNaira(done.totalKobo)} recorded for {done.receipts.length} room{done.receipts.length === 1 ? "" : "s"}. Each room has its own receipt.</FormMessage>
        <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-white">
          {done.receipts.map((r) => (
            <li key={r.receiptNumber} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <span><span className="font-semibold text-ink-900">{r.reference}</span> <span className="text-ink-600">· {formatNaira(r.amountKobo)}</span></span>
              <Link href={`/app/payments/receipt/${r.receiptNumber}`} className={buttonStyles({ variant: "secondary", size: "sm" })}><Printer className="size-4" aria-hidden /> {r.receiptNumber}</Link>
            </li>
          ))}
        </ul>
        <Link href={backHref} className={buttonStyles({ variant: "secondary" })}>Back to the rooms</Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-white">
        {rooms.map((r) => (
          <li key={r.id} className="flex justify-between gap-3 px-4 py-2.5 text-sm">
            <span><span className="font-semibold text-ink-900">{r.reference}</span> <span className="text-ink-600">· {r.label}</span></span>
            <span className="font-semibold tabular-nums text-ink-900">{formatNaira(r.owedKobo)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-3 bg-ivory-50 px-4 py-3">
          <span className="font-bold text-ink-900">To take now · {rooms.length} room{rooms.length === 1 ? "" : "s"}</span>
          <span className="text-xl font-bold tabular-nums text-ink-900">{formatNaira(totalKobo)}</span>
        </li>
      </ul>

      <div className="space-y-4 rounded-xl border border-hairline bg-white p-4">
        <Segmented label="How the guest paid" value={method} onChange={(m) => { setMethod(m); setSeen(false); }} className="w-full sm:w-96" options={[{ value: "bank_transfer", label: "Transfer" }, { value: "cash", label: "Cash" }, { value: "pos_terminal", label: "POS" }]} />
        {method === "bank_transfer" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-3">
              <Field label="Transfer reference" htmlFor="g-ref"><Input id="g-ref" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} className="w-56" /></Field>
              <Field label="Sender's name" htmlFor="g-sender" hint="If there's no reference"><Input id="g-sender" value={sender} onChange={(e) => setSender(e.target.value)} maxLength={80} className="w-60" /></Field>
            </div>
            <BankLine bank={pay.bank} />
          </div>
        ) : null}
        {method === "pos_terminal" ? (
          <div className="flex flex-wrap gap-3">
            <Field label="Slip: last 4 digits" htmlFor="g-slip"><Input id="g-slip" value={slip} onChange={(e) => setSlip(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" className="w-28 tabular-nums" /></Field>
            <Field label="Terminal" htmlFor="g-terminal"><Select id="g-terminal" value={terminal} onChange={(e) => setTerminal(e.target.value)} className="w-52">{pay.terminals.map((t) => <option key={t} value={t}>{t}</option>)}</Select></Field>
          </div>
        ) : null}
        <label className="flex gap-3 text-sm text-ink-800">
          <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-navy-900" />
          <span className="font-semibold text-ink-900">
            {method === "cash" ? `I have ${formatNaira(totalKobo)} in cash in hand` : method === "bank_transfer" ? `I've seen ${formatNaira(totalKobo)} arrive in the hotel's bank app (not the guest's phone)` : `The terminal printed APPROVED for ${formatNaira(totalKobo)}`}
          </span>
        </label>
        {duplicate ? (
          <div role="alert" className="space-y-2 rounded-lg border border-[#f3d28a] bg-[#fff4dc] p-3 text-sm text-[#8a4b06]">
            <p>{duplicate}</p>
            <Button variant="secondary" size="sm" onClick={() => send(true)}>Record anyway</Button>
          </div>
        ) : message ? (
          <FormMessage>{message}</FormMessage>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" pending={pending} disabled={!ready} onClick={() => send()}>Record {formatNaira(totalKobo)} for {rooms.length} room{rooms.length === 1 ? "" : "s"}</Button>
          <Link href={backHref} className={buttonStyles({ variant: "ghost" })}>Back</Link>
        </div>
        <p className="text-xs text-ink-500">Recorded as one payment per room, each for what that room owes, so every booking has its own receipt. To pay one room only, go back and open that booking.</p>
      </div>
    </div>
  );
}
