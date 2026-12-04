import { Children, cloneElement, isValidElement, type InputHTMLAttributes, type ReactElement, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn";

const control =
  "block w-full rounded-lg border border-[#bdb7a8] bg-white px-3 text-[15px] text-ink-900 guest:rounded-md guest:text-base guest:md:text-sm caret-navy-700 placeholder:text-ink-400 hover:border-ink-900/45 focus:border-navy-700 focus:outline-none focus:ring-2 focus:ring-navy-700/20 disabled:opacity-45 aria-invalid:border-danger-600 guest:border-ink-300 guest:bg-white";

export function Field({ label, htmlFor, hint, error, optional, children, className }: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const describedBy = error ? `${htmlFor}-error` : hint ? `${htmlFor}-hint` : undefined;
  const only = Children.count(children) === 1 ? Children.only(children) : null;
  const control =
    only && isValidElement(only) && describedBy
      ? cloneElement(only as ReactElement<Record<string, unknown>>, {
          "aria-describedby": describedBy,
          ...(error ? { "aria-invalid": true } : {}),
        })
      : children;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-ink-900 guest:text-sm guest:font-medium">
        {label}
        {optional ? <span className="font-normal text-ink-500"> (optional)</span> : null}
      </label>
      {control}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-sm text-danger-700">{error}</p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-sm text-ink-500">{hint}</p>
      ) : null}
    </div>
  );
}

/** Guest-site heights apply only when the page doesn't set its own. */
const guestHeight = (className: string | undefined) => (className && /(^|\s)([\w-]+:)*h-/.test(className) ? "" : "guest:h-11.5 guest:md:h-10");

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(control, "h-11", guestHeight(className), className)} {...props} />;
}

/** An amount in naira: ₦ inside the box, tabular, as wide as an amount (design R1). */
export function MoneyInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={cn("flex h-11 w-48 items-center rounded-lg border border-[#bdb7a8] bg-white px-3 focus-within:border-navy-700 focus-within:ring-2 focus-within:ring-navy-700/20 has-[[aria-invalid=true]]:border-danger-600", className)}>
      <span aria-hidden className="mr-2.5 border-r border-hairline pr-2 text-ink-500">₦</span>
      <input inputMode="decimal" className="h-full w-full min-w-0 bg-transparent text-[15px] font-semibold tabular-nums text-ink-900 outline-none" {...props} />
    </span>
  );
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(control, "select-chevron h-11 pr-10", guestHeight(className), className)} {...props}>
      {children}
    </select>
  );
}

/**
 * The look of a button that opens a dropdown menu (a filter, a sort): the same box as a Select, with the chevron from
 * `MenuChevron` (src/components/ui/menu.tsx) on the right. Open, it keeps the focus outline.
 */
export const dropdownButton =
  "flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-[#bdb7a8] bg-white pl-3 pr-2.5 text-left text-sm text-ink-900 hover:border-ink-900/45 focus-visible:border-navy-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-700/20 aria-expanded:border-navy-700 aria-expanded:ring-2 aria-expanded:ring-navy-700/20";

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(control, "min-h-24 py-2", className)} {...props} />;
}

export function FormMessage({ tone = "error", children }: { tone?: "error" | "success"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-md border px-3 py-2 text-sm",
        tone === "error" ? "border-danger-600/20 bg-danger-50 text-danger-700" : "border-success-600/20 bg-success-50 text-success-700",
      )}
    >
      {children}
    </div>
  );
}
