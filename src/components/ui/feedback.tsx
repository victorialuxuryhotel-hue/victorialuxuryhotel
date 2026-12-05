import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

export function Spinner({ className, label = "Loading", ...rest }: { className?: string; label?: string; "data-form-pending"?: string }) {
  return (
    <span role="status" aria-label={label} {...rest} className={cn("inline-block size-5 animate-spin rounded-full border-2 border-current border-r-transparent", className)} />
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="delayed-show flex min-h-48 flex-1 items-center justify-center gap-3 text-ink-500">
      <Spinner className="size-3.5 border-[1.5px] text-navy-700" />
      <span className="text-sm">{label}</span>
    </div>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-hairline px-6 py-12 text-center">
      {icon ? <div aria-hidden className="mb-2 text-gold-600 [&_svg]:size-7">{icon}</div> : null}
      <p className="font-display text-[21px] font-semibold text-ink-900">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm text-ink-500">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", description, onRetry, reference }: { title?: string; description?: string; onRetry?: () => void; reference?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center rounded-card border border-danger-700 px-6 py-12 text-center">
      <p className="font-display text-[21px] font-semibold text-ink-900">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-ink-600">{description ?? "The connection may have dropped. Nothing was changed. Please try again."}</p>
      {reference ? <p className="mt-2 text-sm text-ink-600">If it happens again, contact support and quote <span className="font-mono font-medium text-ink-900">Ref {reference}</span>.</p> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="mt-4 min-h-11 rounded-md border border-hairline px-4 text-sm hover:bg-ink-900/7">
          Try again
        </button>
      ) : null}
    </div>
  );
}
