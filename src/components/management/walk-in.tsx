"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonStyles } from "@/components/ui/button";
import { Segmented } from "@/components/ui/choice";
import { Field, FormMessage, Input, Select, Textarea } from "@/components/ui/form";
import { addDays } from "@/lib/hotel-date";
import { formatDate, formatNaira, plural } from "@/lib/format";
import { cn } from "@/lib/utils/cn";
import { walkInGuest } from "@/server/front-desk";
import { createReservation, guestLastCard, lookupGuestsByName, lookupGuestsByPhone, releaseHold, stayAvailability } from "@/server/reservations";
import { stayPrice } from "@/domain/pricing";
import type { PhoneMatch, TypeAvailability, UnpaidHold } from "@/server/domain/staff-booking";
import { cardToSend, emptyCard, RegistrationFields, type Card } from "./check-in-out";
import { BankLine, type PaySettings } from "./offline-payment-form";
import { PromoBox, type Promo } from "./promo-box";

type RoomType = { id: string; name: string; rateKobo: number; maxOccupancy: number };
type Method = "cash" | "bank_transfer" | "pos_terminal";

function Section({ n, title, children, className }: { n: number; title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-hairline bg-white", className)}>
      <h2 className="border-b border-hairline px-4 py-3 text-base font-bold text-ink-900">{n} · {title}</h2>
      <div className="space-y-4 px-4 py-4">{children}</div>
    </section>
  );
}

type Source = "walk_in" | "phone" | "whatsapp";
const MAX_ROOMS = 8;

/**
 * New booking: the one screen for every booking the hotel takes itself (owner's decision, 29 Dec: the desk used a
 * second, shorter form for walk-ins and then needed three more steps; this screen replaces both).
 * - A walk-in arriving tonight, one room: guest, room, registration card and payment on this screen, checked in at
 *   once (design X1; FUNCTIONALITY.md section 4). "Save without paying" holds the room for the walk-in window.
 * - Anything else (a later date, a phone or WhatsApp booking, several rooms): the booking is saved and held, with
 *   the room asked for kept, and paid now or later. Check-in happens on the day.
 */
/**
 * What has been typed, kept in this tab until the walk-in is saved or discarded: if the screen is left by accident
 * (a mis-tap, or the sign-in hiccup the app recovers from), coming back restores it. The booking's own id is kept too,
 * so a save that went through just before leaving returns that booking instead of making a second one. The full ID
 * number and the payment details are never kept.
 */
const DRAFT_KEY = "vl-walkin-draft";
const DRAFT_HOURS = 2;
type Draft = {
  savedAt: number; tonight: string; requestId: string; phone: string; name: string; guest: PhoneMatch | null;
  nights: number; guests: number; typeId: string | null; promo: Promo | null; card: Omit<Card, "idNumber">;
};
const draftListeners = new Set<() => void>();
const subscribeDraft = (l: () => void) => {
  draftListeners.add(l);
  return () => void draftListeners.delete(l);
};
const rawDraft = () => {
  try {
    return window.sessionStorage.getItem(DRAFT_KEY);
  } catch {
    return null; // storage blocked
  }
};
const parseDraft = (raw: string | null, tonight: string): Draft | null => {
  try {
    const d = JSON.parse(raw ?? "null") as Draft | null;
    return d && d.tonight === tonight && Date.now() - d.savedAt < DRAFT_HOURS * 3_600_000 ? d : null;
  } catch {
    return null;
  }
};
const writeDraft = (d: Draft | null) => {
  try {
    if (d) window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage blocked: nothing kept */
  }
  draftListeners.forEach((l) => l());
};
const clearDraft = () => writeDraft(null);

export function WalkIn({ types, tonight, holdMinutes, staffHoldHours, pay, initial, start: preset }: {
  types: RoomType[]; tonight: string; holdMinutes: number; staffHoldHours: number; pay: PaySettings; initial: TypeAvailability[];
  /** Opened from the calendar or Today with a type, date or room already chosen. */
  start?: { typeId?: string; arrive?: string; roomId?: string };
}) {
  const router = useRouter();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [matches, setMatches] = useState<PhoneMatch[]>([]);
  const [guest, setGuest] = useState<PhoneMatch | null>(null);
  const [nights, setNights] = useState(1);
  const [guests, setGuests] = useState(1);
  const [avail, setAvail] = useState<TypeAvailability[]>(initial);
  const [typeId, setTypeId] = useState<string | null>(preset?.typeId ?? null);
  const [roomId, setRoomId] = useState<string | null>(preset?.roomId ?? null);
  const [arrive, setArrive] = useState(preset?.arrive && preset.arrive >= tonight ? preset.arrive : tonight);
  const [source, setSource] = useState<Source>("walk_in");
  const [email, setEmail] = useState("");
  const [requests, setRequests] = useState("");
  const [roomsWanted, setRoomsWanted] = useState(1);
  // One id per room when several are booked together, so a retry never makes extra bookings.
  const [moreIds] = useState(() => Array.from({ length: MAX_ROOMS - 1 }, () => crypto.randomUUID()));
  const [card, setCard] = useState<Card>(emptyCard);
  const [method, setMethod] = useState<Method>("cash");
  const [ref, setRef] = useState("");
  const [sender, setSender] = useState("");
  const [slip, setSlip] = useState("");
  const [terminal, setTerminal] = useState(pay.terminals[0] ?? "");
  const [seen, setSeen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [promo, setPromo] = useState<Promo | null>(null);
  const [pending, start] = useTransition();
  const lookup = useRef(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [restored, setRestored] = useState(false);
  const dirty = Boolean(phone.trim() || name.trim() || guest || typeId || promo || card.address.trim() || card.comingFrom.trim() || card.idNumber.trim());
  // A walk-in left unsaved in this tab (server render: none).
  const saved = parseDraft(useSyncExternalStore(subscribeDraft, rawDraft, () => null), tonight);
  const restore = (d: Draft) => {
    setRequestId(d.requestId);
    setPhone(d.phone);
    setName(d.name);
    setGuest(d.guest);
    setNights(d.nights);
    setGuests(d.guests);
    setTypeId(d.typeId);
    setPromo(d.promo);
    setCard({ ...emptyCard, ...d.card, idNumber: "" });
    setRestored(true);
  };

  // Keep it as it's typed (only once something is typed, so an untouched screen never replaces a kept walk-in).
  useEffect(() => {
    if (!dirty) return;
    const cardKept: Omit<Card, "idNumber"> = { idType: card.idType, address: card.address, comingFrom: card.comingFrom, nationality: card.nationality, purpose: card.purpose, rulesAccepted: card.rulesAccepted };
    writeDraft({ savedAt: Date.now(), tonight, requestId, phone, name, guest, nights, guests, typeId, promo, card: cardKept });
  }, [dirty, tonight, requestId, phone, name, guest, nights, guests, typeId, promo, card]);

  // Returning guest: look up by phone as it's typed.
  useEffect(() => {
    const n = ++lookup.current;
    if (guest) return;
    const byPhone = phone.replace(/\D/g, "").length >= 7;
    if (!byPhone && name.trim().length < 3) return;
    // By phone once enough digits are typed; otherwise by name, so a regular guest is one tap away.
    const t = setTimeout(() => void (byPhone ? lookupGuestsByPhone(phone) : lookupGuestsByName(name)).then((m) => n === lookup.current && setMatches(m)), 250);
    return () => clearTimeout(t);
  }, [phone, name, guest]);

  // A returning guest: their phone and last registration card are filled in (the ID shows as its last 4 only).
  const pickGuest = (m: PhoneMatch) => {
    setGuest(m);
    if (m.phone) setPhone(m.phone);
    void guestLastCard(m.id).then((c) => {
      if (!c) return;
      setCard((now) => (now.address.trim() || now.idNumber.trim() ? now : { ...now, idType: c.idType, idNumber: c.idLast4, address: c.address, comingFrom: c.comingFrom, nationality: c.nationality, purpose: c.purpose }));
    });
  };

  // Rooms free for the chosen nights.
  const [reloads, setReloads] = useState(0);
  const validArrive = /^\d{4}-\d{2}-\d{2}$/.test(arrive) && arrive >= tonight ? arrive : tonight;
  useEffect(() => {
    let live = true;
    void stayAvailability(validArrive, addDays(validArrive, nights)).then((a) => live && a && setAvail(a));
    return () => {
      live = false;
    };
  }, [nights, validArrive, reloads]);

  const type = types.find((t) => t.id === typeId) ?? null;
  const freeOf = (id: string) => avail.find((a) => a.categoryId === id);
  const rooms = typeId ? (freeOf(typeId)?.rooms ?? []) : [];
  const room = rooms.find((r) => r.id === roomId) ?? null;
  // The same sum the server makes, so the amount taken is the amount the booking owes.
  const price = stayPrice({ nightlyRateKobo: type?.rateKobo ?? 0, nights, discountPct: promo?.percentOff ?? 0 });
  const total = price.roomKobo;
  const isTonight = validArrive === tonight;
  const mostRooms = Math.max(1, Math.min(MAX_ROOMS, typeId ? (freeOf(typeId)?.free ?? MAX_ROOMS) : MAX_ROOMS));
  const roomCount = Math.min(roomsWanted, mostRooms);
  // The guest is at the desk now and takes one room: pay and check in here. Anything else is saved and held.
  const atDesk = isTonight && source === "walk_in" && roomCount === 1;
  const due = price.totalKobo * (atDesk ? 1 : roomCount);
  const when = isTonight ? "tonight" : `on ${formatDate(validArrive, { year: false })}`;

  // A later date, a phone or WhatsApp booking, or several rooms: saved and held (the same step the old form used).
  const saveBooking = (next: "payment" | "reservation") =>
    start(async () => {
      setMessage(null);
      setDuplicate(null);
      const fd = new FormData();
      const fields: Record<string, string> = {
        categoryId: typeId ?? "", checkIn: validArrive, checkOut: addDays(validArrive, nights), guests: String(guests), source,
        fullName: guest?.name ?? name, phone, email: guest?.email ?? email, specialRequests: requests, guestId: guest?.id ?? "",
        preferredRoomId: roomCount === 1 ? (roomId ?? "") : "", next, requestId, promoCode: promo?.code ?? "",
        rooms: String(roomCount), moreRequestIds: moreIds.slice(0, roomCount - 1).join(","),
      };
      for (const [k, v] of Object.entries(fields)) fd.set(k, v);
      clearDraft();
      const r = await createReservation(null, fd); // on success the server sends the browser on to the booking
      if (r && !r.ok) {
        setErrors(r.fieldErrors ?? {});
        setMessage(r.message);
      }
    });

  const send = (paying: boolean, duplicateOk = false) =>
    start(async () => {
      setMessage(null);
      setDuplicate(null);
      const r = await walkInGuest({
        requestId,
        guestId: guest?.id ?? null,
        fullName: guest?.name ?? name,
        phone,
        nights,
        guests,
        categoryId: typeId ?? "",
        promoCode: promo?.code ?? null,
        email: guest?.email ?? (email || null),
        specialRequests: requests || null,
        roomId, // unpaid too: the chosen room is kept for when the payment is recorded
        payment: paying ? { method, reference: ref || null, senderName: sender || null, slipLast4: slip || null, terminal: terminal || null, confirmReceived: method === "bank_transfer" ? seen : true, duplicateOk } : null,
        card: paying || (card.idNumber.trim() && card.address.trim()) ? cardToSend(card) : null, // kept with an unpaid booking too
      });
      if (r.ok) {
        clearDraft();
        router.push(`/app/reservations/${r.data.id}${r.data.receiptNumber ? `?paid=${encodeURIComponent(r.data.receiptNumber)}` : ""}`);
        return;
      }
      if (r.fieldErrors?.duplicate) setDuplicate(r.fieldErrors.duplicate[0]!);
      setErrors(r.fieldErrors ?? {});
      setMessage(r.message);
    });

  const payReady =
    type && room && (method === "cash" || (method === "bank_transfer" && seen && (ref.trim().length >= 3 || sender.trim().length >= 2)) || (method === "pos_terminal" && /^\d{4}$/.test(slip) && terminal));

  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1 space-y-4">
        {saved && !dirty && !restored ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#bfd3f5] bg-[#eef4ff] px-4 py-3 text-sm text-navy-900">
            <span>You have an unsaved booking{saved.guest?.name || saved.name ? <> for <span className="font-semibold">{saved.guest?.name || saved.name}</span></> : null}.</span>
            <span className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={clearDraft}>Discard</Button>
              <Button size="sm" onClick={() => restore(saved)}>Restore</Button>
            </span>
          </div>
        ) : null}
        {restored ? <p className="text-sm text-ink-600">Restored. Enter the ID number again; it&apos;s never kept.</p> : null}
        <Section n={1} title="Guest">
          <div className="flex flex-wrap gap-4">
            <Field label="Phone" htmlFor="phone" error={errors.phone?.[0]}>
              <Input id="phone" type="tel" inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setGuest(null); }} placeholder="0806 220 1934" className="w-48 tabular-nums" autoFocus />
            </Field>
            <Field label="Full name" htmlFor="name" error={errors.fullName?.[0]}>
              <Input id="name" value={guest?.name ?? name} onChange={(e) => { setName(e.target.value); setGuest(null); }} maxLength={120} className="w-72" />
            </Field>
          </div>
          {!guest && matches.length && (phone.replace(/\D/g, "").length >= 7 || name.trim().length >= 3) ? (
            <div className="flex flex-wrap gap-2">
              {matches.map((m) => (
                <button key={m.id} type="button" onClick={() => pickGuest(m)} className="w-fit rounded-lg border border-hairline px-3 py-2 text-left text-sm hover:border-navy-700">
                  <span className="font-semibold text-ink-900">{m.name}</span> <span className="text-ink-500">· {m.phone} · {m.stays} past stay{m.stays === 1 ? "" : "s"}</span>
                </button>
              ))}
            </div>
          ) : null}
          {guest ? <p className="text-sm text-[#166534]">Returning guest: {guest.stays} past stay{guest.stays === 1 ? "" : "s"}. Details filled in.</p> : null}
          <div className="flex flex-wrap items-end gap-4">
            {guest ? null : (
              <Field label="Email" optional htmlFor="email" hint="For the receipt and confirmation." error={errors.email?.[0]}>
                <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" maxLength={254} className="w-72" />
              </Field>
            )}
            <Segmented label="Booked by" value={source} onChange={(v) => setSource(v)} options={[{ value: "walk_in", label: "Walk-in" }, { value: "phone", label: "Phone" }, { value: "whatsapp", label: "WhatsApp" }]} />
          </div>
        </Section>

        <Section n={2} title="Stay">
          <div className="flex flex-wrap gap-4">
            <Field label="Arrive" htmlFor="arrive" hint={isTonight ? "Tonight" : formatDate(validArrive, { weekday: true })} error={errors.checkIn?.[0]}>
              <Input id="arrive" type="date" min={tonight} value={arrive} onChange={(e) => { setArrive(e.target.value); setRoomId(null); }} className="w-44" />
            </Field>
            <Field label="Nights" htmlFor="nights">
              <Select id="nights" value={nights} onChange={(e) => { setNights(Number(e.target.value)); setRoomId(null); }} className="w-24">
                {Array.from({ length: 14 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
            <Field label="Guests" htmlFor="guests" error={errors.guests?.[0]}>
              <Select id="guests" value={guests} onChange={(e) => setGuests(Number(e.target.value))} className="w-32">
                {Array.from({ length: 6 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} {n === 1 ? "adult" : "adults"}</option>)}
              </Select>
            </Field>
            <Field label="Rooms" htmlFor="rooms" error={errors.rooms?.[0]} hint={roomCount > 1 ? "One booking per room." : undefined}>
              <Select id="rooms" value={roomCount} onChange={(e) => { setRoomsWanted(Number(e.target.value)); setRoomId(null); }} className="w-24">
                {Array.from({ length: mostRooms }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {types.map((t) => {
              const a = freeOf(t.id);
              const ready = a?.rooms.filter((r) => r.ready).length ?? 0;
              const full = !a || a.free <= 0;
              const tooMany = guests > t.maxOccupancy;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-type={t.id}
                  disabled={full || tooMany}
                  aria-pressed={typeId === t.id}
                  onClick={() => { setTypeId(t.id); setRoomId(null); }}
                  className={cn("rounded-xl border p-3 text-left disabled:opacity-55", typeId === t.id ? "border-2 border-navy-900 bg-[#e8eefb]" : "border-hairline bg-white hover:border-ink-400")}
                >
                  <span className="block font-semibold text-ink-900">{t.name}</span>
                  <span className="block text-sm tabular-nums text-ink-700">{formatNaira(t.rateKobo)}/night</span>
                  <span className={cn("mt-1 block text-xs", full ? "text-[#a61b1b]" : "text-ink-500")}>
                    {full ? (isTonight ? "Full tonight" : "Full for these dates") : tooMany ? `Sleeps ${t.maxOccupancy}` : isTonight ? `${ready} ready tonight` : `${a.free} free`}
                  </span>
                </button>
              );
            })}
          </div>
          {types.map((t) => {
            const a = freeOf(t.id);
            return a && a.free <= 0 && a.holds.length ? <HeldRooms key={t.id} typeName={t.name} holds={a.holds} onReleased={() => setReloads((n) => n + 1)} /> : null;
          })}
        </Section>

        <Section n={3} title={atDesk ? "Room" : "Room (optional)"}>
          {roomCount > 1 ? (
            <p className="text-sm text-ink-600">Each of the {roomCount} rooms gets its own booking. A room is given to each when it&apos;s paid, and can be changed on the booking.</p>
          ) : type ? (
            rooms.length ? (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 xl:grid-cols-6">
                {rooms.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    data-room={r.number}
                    disabled={atDesk && !r.ready}
                    aria-pressed={roomId === r.id}
                    onClick={() => setRoomId(roomId === r.id && !atDesk ? null : r.id)}
                    className={cn("flex flex-col items-start gap-1 rounded-lg border p-2.5 disabled:opacity-55", roomId === r.id ? "border-2 border-navy-900 bg-[#e8eefb]" : "border-hairline bg-white")}
                  >
                    <span className="text-base font-bold text-ink-900">{r.number}</span>
                    {isTonight ? <Badge tone={r.ready ? "success" : "warning"}>{r.ready ? "Ready" : "To clean"}</Badge> : <Badge tone="success">Free</Badge>}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink-600">No {type.name} room is free {when}.</p>
            )
          ) : (
            <p className="text-sm text-ink-500">Choose a room type first.</p>
          )}
          {errors.roomId ? <p className="text-sm text-danger-700">{errors.roomId[0]}</p> : null}
          {!atDesk && roomCount === 1 && type && rooms.length ? <p className="text-xs text-ink-500">{room ? `Room ${room.number} is kept for this booking and given to it when it's paid.` : "Pick the room the guest wants, or leave it: one is given when the booking is paid."}</p> : null}
        </Section>

        {atDesk ? (
          <section className="rounded-xl border border-hairline bg-white">
            <h2 className="border-b border-hairline px-4 py-3 text-base font-bold text-ink-900">Registration card</h2>
            <div className="px-4 py-4"><RegistrationFields card={card} onChange={setCard} errors={errors} /></div>
          </section>
        ) : null}
        <section className="rounded-xl border border-hairline bg-white px-4 py-4">
          <Field label="Special requests" optional htmlFor="requests"><Textarea id="requests" value={requests} onChange={(e) => setRequests(e.target.value)} rows={2} maxLength={1000} /></Field>
        </section>
      </div>

      <aside className="w-full shrink-0 space-y-3.5 lg:sticky lg:top-4 lg:w-[380px]">
        <Section n={4} title={atDesk ? "Pay and check in" : "Save the booking"}>
          <PromoBox promo={promo} onChange={setPromo} serverError={errors.promoCode?.[0]} />
          <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
            <dt className="text-ink-600">{type ? `${roomCount > 1 && !atDesk ? `${roomCount} × ` : ""}${type.name} · ${nights} night${nights === 1 ? "" : "s"}` : "Room type"}</dt><dd className="text-right tabular-nums">{type ? formatNaira(total * (atDesk ? 1 : roomCount)) : "-"}</dd>
            {promo && type ? <><dt className="text-ink-600">Discount (promo {promo.code})</dt><dd className="text-right tabular-nums">−{formatNaira(price.discountKobo * (atDesk ? 1 : roomCount))}</dd></> : null}
            <dt className="text-ink-600">Arrives</dt><dd className="text-right">{isTonight ? "Tonight" : formatDate(validArrive, { year: false })}</dd>
            {roomCount === 1 ? <><dt className="text-ink-600">Room</dt><dd className="text-right">{room?.number ?? (atDesk ? "-" : "Any")}</dd></> : null}
            <dt className="border-t border-hairline pt-2 font-semibold text-ink-900">Total</dt><dd className="border-t border-hairline pt-2 text-right text-xl font-bold tabular-nums">{formatNaira(due)}</dd>
          </dl>
          {atDesk ? (
            <>
          <Segmented label="How the guest paid" value={method} onChange={setMethod} className="w-full" options={[{ value: "cash", label: "Cash" }, { value: "pos_terminal", label: "POS" }, { value: "bank_transfer", label: "Transfer" }]} />
          {method === "bank_transfer" ? (
            <div className="space-y-3">
              <Field label="Transfer reference" htmlFor="w-ref" error={errors.reference?.[0]}><Input id="w-ref" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} className="w-52" /></Field>
              <Field label="Sender's name" htmlFor="w-sender" hint="If there's no reference"><Input id="w-sender" value={sender} onChange={(e) => setSender(e.target.value)} maxLength={80} className="w-60" /></Field>
              <BankLine bank={pay.bank} />
              <label className="flex gap-3 text-sm text-ink-800">
                <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-navy-900" />
                <span><span className="font-semibold text-ink-900">I&apos;ve seen {formatNaira(due)} arrive in the hotel&apos;s bank app</span> (not the guest&apos;s phone)</span>
              </label>
            </div>
          ) : null}
          {method === "pos_terminal" ? (
            <div className="flex flex-wrap gap-3">
              <Field label="Slip: last 4 digits" htmlFor="w-slip" error={errors.slipLast4?.[0]}><Input id="w-slip" value={slip} onChange={(e) => setSlip(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" className="w-28 tabular-nums" /></Field>
              <Field label="Terminal" htmlFor="w-terminal"><Select id="w-terminal" value={terminal} onChange={(e) => setTerminal(e.target.value)} className="w-52">{pay.terminals.map((t) => <option key={t} value={t}>{t}</option>)}</Select></Field>
              <p className="text-xs text-ink-500">Only once the terminal prints APPROVED.</p>
            </div>
          ) : null}
            </>
          ) : null}
          {duplicate ? (
            <div role="alert" className="space-y-2 rounded-lg border border-[#f3d28a] bg-[#fff4dc] p-3 text-sm text-[#8a4b06]">
              <p>{duplicate}</p>
              <Button variant="secondary" size="sm" onClick={() => send(true, true)}>Record anyway</Button>
            </div>
          ) : message ? (
            <FormMessage>{message}</FormMessage>
          ) : null}
          {atDesk ? (
          <div className="flex flex-col items-center gap-2">
            <Button size="lg" className="w-full" pending={pending} disabled={!payReady} onClick={() => send(true)}>
              {type ? `Take ${formatNaira(due)} and check in` : "Take payment and check in"}
            </Button>
            <Button variant="ghost" disabled={!type || pending} onClick={() => send(false)}>Save without paying (hold {holdMinutes < 60 ? `${holdMinutes} min` : plural(Math.round(holdMinutes / 60), "hour")})</Button>
          </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              {roomCount > 1 ? (
                <Button size="lg" className="w-full" pending={pending} disabled={!type} onClick={() => saveBooking("reservation")}>Book {roomCount} rooms</Button>
              ) : (
                <>
                  <Button size="lg" className="w-full" pending={pending} disabled={!type} onClick={() => saveBooking("payment")}>Save and take payment</Button>
                  <Button variant="ghost" disabled={!type || pending} onClick={() => saveBooking("reservation")}>Save, pay later (held {plural(staffHoldHours, "hour")})</Button>
                </>
              )}
              <p className="text-center text-xs text-ink-500">
                {roomCount > 1 ? "Then take one payment for all the rooms, or pay each on its own." : isTonight ? "The guest is checked in from the booking once it's paid." : `Check-in opens ${when}.`}
              </p>
            </div>
          )}
        </Section>
        {/* Kept well away from Save without paying, and it asks first: a mis-tap used to throw the whole walk-in away. */}
        <div className="mt-6 text-center">
          {confirmDiscard ? (
            <div role="alert" className="space-y-2 rounded-xl border border-hairline bg-white p-3 text-sm text-ink-800">
              <p>Discard this booking? What you&apos;ve typed will be lost.</p>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" className="w-full" onClick={() => setConfirmDiscard(false)}>Keep it</Button>
                <Button variant="danger" className="w-full" onClick={() => { clearDraft(); router.push("/app/today"); }}>Discard</Button>
              </div>
            </div>
          ) : dirty ? (
            <Button variant="ghost" onClick={() => setConfirmDiscard(true)}>Cancel</Button>
          ) : (
            <Link href="/app/today" className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
          )}
        </div>
      </aside>
    </div>
  );
}

const minutesLeft = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000)) : null);
const holdSource: Record<string, string> = { walk_in: "walk-in", phone: "phone", whatsapp: "WhatsApp", staff: "desk", website: "website" };

/**
 * A room type that is full only because of unpaid bookings: who is holding it and for how long, with Release for a
 * guest who pays now. A guest paying online at this moment can't be released.
 */
function HeldRooms({ typeName, holds, onReleased }: { typeName: string; holds: UnpaidHold[]; onReleased: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="rounded-lg border border-[#e6d3a3] bg-[#fdf8ec] p-3 text-sm">
      <p className="font-semibold text-ink-900">{typeName} is full because of unpaid bookings</p>
      <ul className="mt-2 divide-y divide-[#efe3c4]">
        {holds.map((h) => {
          const left = minutesLeft(h.expiresAt);
          return (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 text-ink-700">
                <span className="font-medium text-ink-900">{h.guestName}</span> · {holdSource[h.source] ?? h.source}
                {left !== null ? ` · ${left < 60 ? `${left} min left` : `${plural(Math.round(left / 60), "hour")} left`}` : ""}
              </span>
              {!h.releasable ? (
                <span className="text-xs text-ink-500">Paying online now</span>
              ) : asking === h.id ? (
                <span className="flex items-center gap-2">
                  <span className="text-ink-700">Release {h.guestName.split(" ")[0]}&apos;s hold?</span>
                  <Button
                    size="sm"
                    variant="danger"
                    pending={pending}
                    onClick={() =>
                      start(async () => {
                        setError(null);
                        const r = await releaseHold(h.id);
                        if (!r.ok) return setError(r.message);
                        setAsking(null);
                        onReleased();
                      })
                    }
                  >
                    Release
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Keep</Button>
                </span>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setAsking(h.id)}>Release</Button>
              )}
            </li>
          );
        })}
      </ul>
      {error ? <p role="alert" className="mt-1 text-danger-700">{error}</p> : null}
    </div>
  );
}
