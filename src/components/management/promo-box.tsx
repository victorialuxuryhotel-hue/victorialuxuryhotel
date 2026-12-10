"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { checkPromo } from "@/server/reservations";

export type Promo = { code: string; percentOff: number };

/**
 * Promo code at the desk (walk-in, new booking), as on the website: checked when the desk taps Apply, so the total
 * shown already has the discount. The server checks the code again when the booking is saved.
 */
export function PromoBox({ promo, onChange, serverError }: { promo: Promo | null; onChange: (p: Promo | null) => void; serverError?: string }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const apply = () =>
    startCheck(async () => {
      const r = await checkPromo(text);
      if (r.ok) {
        onChange(r.data);
        setError(null);
      } else {
        setError(r.fieldErrors?.promoCode?.[0] ?? r.message);
      }
    });
  if (promo) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg bg-ivory-100 px-3 py-2 text-sm">
        <span className="text-ink-800">Promo <span className="font-semibold text-ink-900">{promo.code}</span> · {promo.percentOff}% off the room</span>
        <button type="button" onClick={() => { onChange(null); setText(""); }} className="min-h-9 rounded-md px-2 font-medium text-navy-800 hover:underline pointer-coarse:min-h-11">Remove</button>
      </div>
    );
  }
  return (
    <Field label="Promo code" htmlFor="w-promo" optional error={error ?? serverError}>
      <div className="flex gap-2">
        <Input
          id="w-promo"
          value={text}
          onChange={(e) => { setText(e.target.value.toUpperCase()); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) { e.preventDefault(); apply(); } }}
          maxLength={20}
          autoComplete="off"
          spellCheck={false}
          className="w-40 uppercase"
        />
        <Button type="button" variant="secondary" pending={checking} disabled={!text.trim()} onClick={apply}>Apply</Button>
      </div>
    </Field>
  );
}
