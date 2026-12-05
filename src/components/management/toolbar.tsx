import Form from "next/form";
import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/form";
import { FilterMenu } from "./filter-menu";
import { cn } from "@/lib/utils/cn";
import { FiltersToggle } from "./filters-toggle";
import { SlashHint } from "./shortcuts";

export function ListToolbar({
  action,
  placeholder,
  filters,
  className,
  defaultQuery,
  hidden,
  filtersActive,
}: {
  /** The list's own page, e.g. "/app/guests": searching updates it in place, without a full reload. */
  action: string;
  placeholder: string;
  filters?: ReactNode;
  className?: string;
  defaultQuery?: string;
  hidden?: Record<string, string>;
  filtersActive?: boolean;
}) {
  return (
    <Form
      action={action}
      className={cn(
        "sticky top-14 z-10 grid grid-cols-[1fr_auto] gap-2 bg-ivory-100 py-2 md:static md:flex md:flex-wrap md:items-center md:gap-2.5 md:bg-transparent md:py-0 lg:top-0",
        !filters && "grid-cols-1",
        className,
      )}
    >
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label className="relative md:w-80">
        <span className="sr-only">Search</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
        <Input type="search" name="q" placeholder={placeholder} defaultValue={defaultQuery} data-search="" aria-keyshortcuts="/" className="h-11 pl-9 text-sm md:h-10 pointer-fine:md:pr-9" />
        <SlashHint />
      </label>
      {filters ? <FiltersToggle initiallyOpen={filtersActive}>{filters}</FiltersToggle> : null}
    </Form>
  );
}

/** A list filter (design D2): a dropdown with the choices, a tick on the chosen one, and Clear. */
export function FilterSelect({ name, label, options, value }: { name: string; label: string; options: Array<[string, string]>; value?: string }) {
  return <FilterMenu name={name} label={label} value={value} options={options} />;
}
