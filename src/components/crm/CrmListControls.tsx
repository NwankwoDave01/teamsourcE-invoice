import type { ReactNode } from "react";
import { ArrowUpDown, Columns3, MoreHorizontal, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  countFilterConditions,
  type CrmColumnDefinition,
  type CrmFilterConfig,
  type CrmListDefinition,
  type CrmSelectOption,
  type CrmSortConfig,
} from "@/lib/crm/filterEngine";
import { CrmFilterSidebar } from "./CrmFilterSidebar";

const stayOpen = (event: Event) => event.preventDefault();

/** The row above every CRM list: ready-made views, find, filter, how to view it, and a menu for the rest. */
export function CrmListControls({ definition, facets, search, onSearchChange, searchPlaceholder, filters, onFiltersChange, onClear, hideClear, sort, onSortChange, showSort = true, columns, visibleColumns, onVisibleColumnsChange, dynamicOptions, tabs, children, menu }: {
  definition: CrmListDefinition;
  facets?: Record<string, Record<string, number>> | null;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  filters: CrmFilterConfig;
  onFiltersChange: (next: CrmFilterConfig) => void;
  onClear: () => void;
  /** A ready-made view is on, so its own tab already says what the list shows. */
  hideClear?: boolean;
  sort: CrmSortConfig;
  onSortChange: (next: CrmSortConfig) => void;
  showSort?: boolean;
  /** Left out where the view decides its own columns. */
  columns?: CrmColumnDefinition[];
  visibleColumns: string[];
  onVisibleColumnsChange: (next: string[]) => void;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  /** The ready-made views, at the start of the row. */
  tabs?: ReactNode;
  /** The view switcher and other list controls, placed after Filters. */
  children?: ReactNode;
  /** More entries for the "…" menu, after sorting and columns. */
  menu?: ReactNode;
}) {
  const sortableFields = definition.fields.filter((field) => field.sortable !== false);
  const toggleColumn = (key: string, checked: boolean) => onVisibleColumnsChange(checked
    ? Array.from(new Set([...visibleColumns, key]))
    : visibleColumns.filter((item) => item !== key));
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
      {tabs}
      <div className="relative min-w-28 flex-1 basis-28 md:ml-auto md:max-w-64">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder.replace(/…$/, "")}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          className="h-9 pl-9"
        />
      </div>
      <CrmFilterSidebar definition={definition} facets={facets} value={filters} onApply={onFiltersChange} dynamicOptions={dynamicOptions} />
      {((countFilterConditions(filters) > 0 && !hideClear) || search.trim()) && (
        <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={onClear}>Clear</Button>
      )}
      {children}
      {(showSort || columns || menu) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="More list actions" title="Sort, columns and more"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {showSort && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><ArrowUpDown className="mr-2 h-4 w-4" /> Sort by</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-56 overflow-y-auto">
                  <DropdownMenuRadioGroup value={sort.direction} onValueChange={(direction) => onSortChange({ ...sort, direction: direction as CrmSortConfig["direction"] })}>
                    <DropdownMenuRadioItem value="asc" onSelect={stayOpen}>Lowest, earliest or A first</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="desc" onSelect={stayOpen}>Highest, latest or Z first</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup value={sort.field} onValueChange={(field) => onSortChange({ ...sort, field })}>
                    {sortableFields.map((field) => <DropdownMenuRadioItem key={field.key} value={field.key} onSelect={stayOpen}>{field.label}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {columns && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><Columns3 className="mr-2 h-4 w-4" /> Columns</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-56 overflow-y-auto">
                  {columns.map((column) => (
                    <DropdownMenuCheckboxItem key={column.key} checked={column.locked || visibleColumns.includes(column.key)} disabled={column.locked} onSelect={stayOpen} onCheckedChange={(checked) => toggleColumn(column.key, checked)}>
                      <span className="truncate">{column.label}</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {menu && (showSort || columns) && <DropdownMenuSeparator />}
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
