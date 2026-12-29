"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";

export type DropdownOption<T extends string | number> = { value: T; label: string };

/**
 * A dropdown that looks like the rest of the app: the same box as an input, and a white list under it with a tick on
 * the chosen line. It replaces the browser's own menu (dark, oversized, and on some screens drawn away from its
 * field). The list opens upwards when there is no room below. Keyboard: Enter or Space opens, the arrows move, Enter
 * chooses, Escape closes, and typing a letter jumps to the first line starting with it.
 */
export function Dropdown<T extends string | number>({ id, value, onChange, options, className, disabled, "aria-label": ariaLabel }: {
  id?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly DropdownOption<T>[];
  /** Width of the box, e.g. "w-40". */
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const chosen = options.findIndex((o) => o.value === value);

  const show = () => {
    if (disabled) return;
    const box = button.current?.getBoundingClientRect();
    // About 2.5rem a line, capped like the list itself (max-h-64).
    const needed = Math.min(options.length * 40 + 12, 268);
    setUp(Boolean(box) && window.innerHeight - box!.bottom < needed && box!.top > needed);
    setActive(Math.max(0, chosen));
    setOpen(true);
  };
  const choose = (i: number) => {
    const o = options[i];
    if (o) onChange(o.value);
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Keep the highlighted line in view in a long list.
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive(e.key === "Home" ? 0 : options.length - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key.length === 1) {
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        data-value={String(value)}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
        className={cn(
          "flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-[#bdb7a8] bg-white pl-3 pr-2.5 text-left text-[15px] text-ink-900",
          "hover:border-ink-900/45 focus-visible:border-navy-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-700/20 disabled:opacity-45",
          open && "border-navy-700 ring-2 ring-navy-700/20",
        )}
      >
        <span className="min-w-0 truncate">{options[chosen]?.label ?? ""}</span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-[#6b7280] transition-transform duration-150", open && "rotate-180")} />
      </button>
      {open ? (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          className={cn(
            "absolute left-0 z-50 max-h-64 min-w-full overflow-y-auto rounded-xl border border-hairline bg-white py-1.5 shadow-[0_12px_32px_rgba(11,31,92,.18)]",
            up ? "bottom-full mb-1.5" : "top-full mt-1.5",
          )}
        >
          {options.map((o, i) => (
            <li
              key={String(o.value)}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.value === value}
              data-value={String(o.value)}
              onPointerEnter={() => setActive(i)}
              onClick={() => choose(i)}
              className={cn(
                "flex min-h-10 cursor-pointer items-center gap-2 whitespace-nowrap px-3 text-[15px] pointer-coarse:min-h-11",
                o.value === value ? "font-semibold text-navy-800" : "text-ink-900",
                i === active && "bg-[#e8eefb]",
              )}
            >
              <Check aria-hidden strokeWidth={2.5} className={cn("size-4 shrink-0", o.value === value ? "text-navy-800" : "invisible")} />
              {o.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
