import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  countFilterConditions,
  type CrmColumnDefinition,
  type CrmFilterConfig,
  type CrmListDefinition,
  type CrmSelectOption,
  type CrmSortConfig,
} from "@/lib/crm/filterEngine";
import { CrmColumnSelector } from "./CrmColumnSelector";
import { CrmFilterSidebar } from "./CrmFilterSidebar";

/** The row above every CRM list: find, filter, choose a view, sort and pick columns. */
export function CrmListControls({ definition, facets, search, onSearchChange, searchPlaceholder, filters, onFiltersChange, onClear, sort, onSortChange, showSort = true, columns, visibleColumns, onVisibleColumnsChange, dynamicOptions, children, trailing }: {
  definition: CrmListDefinition;
  facets?: Record<string, Record<string, number>> | null;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  filters: CrmFilterConfig;
  onFiltersChange: (next: CrmFilterConfig) => void;
  onClear: () => void;
  sort: CrmSortConfig;
  onSortChange: (next: CrmSortConfig) => void;
  showSort?: boolean;
  /** Left out where the view decides its own columns. */
  columns?: CrmColumnDefinition[];
  visibleColumns: string[];
  onVisibleColumnsChange: (next: string[]) => void;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  /** Extra list controls, placed after Filters. */
  children?: ReactNode;
  trailing?: ReactNode;
}) {
  const sortableFields = definition.fields.filter((field) => field.sortable !== false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[200px] flex-1 md:max-w-xs">
        <ListFilter aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder.replace(/…$/, "")}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          className="h-9 pl-9"
        />
      </div>
      <CrmFilterSidebar definition={definition} facets={facets} value={filters} onApply={onFiltersChange} dynamicOptions={dynamicOptions} />
      {(countFilterConditions(filters) > 0 || search.trim()) && (
        <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={onClear}>Clear</Button>
      )}
      {children}
      {showSort && (
        <div className="flex items-center gap-1 md:ml-auto">
          <Select value={sort.field} onValueChange={(field) => onSortChange({ ...sort, field })}>
            <SelectTrigger className="h-9 w-[136px] text-left xl:w-[150px]" aria-label="Sort by"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sortableFields.map((field) => <SelectItem key={field.key} value={field.key}>{field.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label={sort.direction === "asc" ? "Sorted ascending. Sort descending" : "Sorted descending. Sort ascending"}
            title={sort.direction === "asc" ? "Ascending" : "Descending"}
            onClick={() => onSortChange({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })}
          >
            {sort.direction === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
          </Button>
        </div>
      )}
      {(columns || trailing) && <div className={showSort ? "flex items-center gap-1" : "flex items-center gap-1 md:ml-auto"}>
        {columns && <CrmColumnSelector columns={columns} visibleColumns={visibleColumns} onChange={onVisibleColumnsChange} />}
        {trailing}
      </div>}
    </div>
  );
}
