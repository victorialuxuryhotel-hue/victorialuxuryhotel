"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { Input } from "@/components/ui/form";

/** How long after the last key the list is filtered. */
const WAIT_MS = 300;

/**
 * The search box of a list (Bookings, Guests, Payments): the list filters as you type, no Enter needed. It reads the
 * whole form it sits in, so the tab and any filters chosen stay as they are. The address changes in place (replace),
 * so Back leaves the list instead of undoing the search letter by letter. Enter still works, and without JavaScript.
 */
export function LiveSearchInput({ placeholder, defaultQuery, className }: { placeholder: string; defaultQuery?: string; className?: string }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef(defaultQuery ?? "");
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const search = (input: HTMLInputElement) => {
    const form = input.form;
    const q = input.value.trim();
    if (!form || q === last.current.trim()) return;
    // One letter matches too much to be useful; clearing the box shows the whole list again.
    if (q.length === 1) return;
    last.current = q;
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (typeof v === "string" && v !== "" && k !== "page") params.set(k, k === "q" ? q : v);
    if (!q) params.delete("q");
    const action = form.getAttribute("action") ?? window.location.pathname;
    router.replace(params.size ? `${action}?${params}` : action, { scroll: false });
  };

  return (
    <Input
      type="search"
      name="q"
      placeholder={placeholder}
      defaultValue={defaultQuery}
      data-search=""
      aria-keyshortcuts="/"
      autoComplete="off"
      className={className}
      onChange={(e) => {
        const input = e.currentTarget;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => search(input), WAIT_MS);
      }}
    />
  );
}
