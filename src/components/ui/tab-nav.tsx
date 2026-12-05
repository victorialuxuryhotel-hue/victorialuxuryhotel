"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

/**
 * Underline tabs (design R1). Switching tabs never blanks the page: the tab you click is shown as chosen at once,
 * and the page's loading fallback renders the same bar (without `current`), so the header and tabs stay put and
 * only the area under them waits for the new list.
 */
export type TabItem = { value: string; label: ReactNode; href: string; count?: number };

// The tab just clicked on each bar (keyed by the bar's label), until the new page arrives.
const clicked = new Map<string, string>();
const listeners = new Set<() => void>();
function setClicked(bar: string, value: string | null) {
  if (value === null) clicked.delete(bar);
  else clicked.set(bar, value);
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/** Which tab the address points at, for a bar rendered without `current` (a loading fallback). */
function fromAddress(items: TabItem[], param: string | undefined, defaultValue: string | undefined): string | undefined {
  if (param) return new URLSearchParams(window.location.search).get(param) ?? defaultValue;
  return items.find((t) => new URL(t.href, window.location.origin).pathname === window.location.pathname)?.value;
}

const plain = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function TabNav({
  label,
  items,
  current,
  param,
  defaultValue,
  onSelect,
  className,
}: {
  /** Names the bar for screen readers. */
  label: string;
  items: TabItem[];
  /** The chosen tab, known on the server. Leave out in a loading fallback: the address decides. */
  current?: string;
  /** In a fallback: the search parameter that names the tab (`tab`), or none when each tab is its own path. */
  param?: string;
  defaultValue?: string;
  /** Switch on the page instead of loading a new one (the panels are already there). */
  onSelect?: (value: string) => void;
  className?: string;
}) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => `${clicked.get(label) ?? ""}|${window.location.pathname}${window.location.search}`,
    () => null,
  );
  // The page for the clicked tab has arrived: the server's choice is the truth again.
  useEffect(() => {
    if (current !== undefined && !onSelect) setClicked(label, null);
  }, [current, label, onSelect]);

  const pending = onSelect ? undefined : clicked.get(label);
  const active = snapshot === null ? current : (pending ?? current ?? fromAddress(items, param, defaultValue));

  return (
    <nav aria-label={label} className={cn("flex gap-6 overflow-x-auto border-b border-hairline", className)}>
      {items.map((t) => {
        const on = t.value === active;
        return (
          <Link
            key={t.value}
            href={t.href}
            scroll={false}
            aria-current={on ? "page" : undefined}
            onClick={(e) => {
              if (!plain(e)) return;
              if (onSelect) {
                e.preventDefault();
                onSelect(t.value);
              } else if (!on) {
                setClicked(label, t.value);
              }
            }}
            className={cn(
              "-mb-px flex shrink-0 items-center gap-2 border-b-[3px] px-0.5 pb-2.5 text-[15px] font-semibold whitespace-nowrap",
              on ? "border-navy-900 text-ink-900" : "border-transparent text-ink-500 hover:text-ink-900",
            )}
          >
            {t.label}
            {t.count !== undefined ? (
              <span className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1.5 text-xs font-semibold tabular-nums", on ? "bg-navy-900 text-white" : "bg-[#eceae4] text-ink-700")}>
                {t.count}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Tabs whose panels all came with the page: switching is instant, with no trip to the server. The address follows
 * (`?tab=`), so a tab can be shared or reloaded, and Back goes to the previous tab.
 */
export function TabPanels({
  label,
  items,
  initial,
  param = "tab",
  panels,
  className,
  panelClassName,
}: {
  label: string;
  items: Array<{ value: string; label: ReactNode; href: string }>;
  initial: string;
  param?: string;
  panels: Record<string, ReactNode>;
  className?: string;
  panelClassName?: string;
}) {
  const [tab, setTab] = useState(initial);
  useEffect(() => {
    const onPop = () => {
      const v = new URLSearchParams(window.location.search).get(param);
      setTab(items.some((t) => t.value === v) ? v! : items[0]!.value);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [items, param]);

  return (
    <>
      <TabNav
        label={label}
        items={items}
        current={tab}
        className={className}
        onSelect={(v) => {
          if (v === tab) return;
          setTab(v);
          window.history.pushState(null, "", items.find((t) => t.value === v)!.href);
        }}
      />
      {Object.entries(panels).map(([v, panel]) => (
        <div key={v} hidden={v !== tab} className={panelClassName}>
          {panel}
        </div>
      ))}
    </>
  );
}
