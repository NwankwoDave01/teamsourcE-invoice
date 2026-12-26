import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { CrmSortConfig } from "@/lib/crm/filterEngine";
import { nextSort } from "@/lib/crm/listViews";
import { cn } from "@/lib/utils";

/** A column heading that sorts the list when clicked. Without a field it is a plain heading. */
export function CrmSortHeader({ field, sort, onSort, className, children }: {
  field?: string;
  sort: CrmSortConfig;
  onSort: (next: CrmSortConfig) => void;
  className?: string;
  children: ReactNode;
}) {
  if (!field) return <th scope="col" className={cn("font-medium", className)}>{children}</th>;
  const active = sort.field === field;
  const Icon = active ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ChevronsUpDown;
  return (
    <th scope="col" aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"} className={cn("font-medium", className)}>
      <button
        type="button"
        onClick={() => onSort(nextSort(sort, field))}
        className={cn("group -mx-1 inline-flex max-w-48 items-center gap-1 rounded px-1 uppercase tracking-wide hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", active && "text-foreground")}
      >
        <span className="truncate">{children}</span>
        <Icon aria-hidden="true" className={cn("h-3 w-3 shrink-0", !active && "opacity-40 group-hover:opacity-100")} />
      </button>
    </th>
  );
}
