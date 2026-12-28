import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CrmSortConfig } from "@/lib/crm/filterEngine";
import { isRowClick } from "@/lib/crm/rowClick";
import { CrmEditableCell, type CrmCellEdit } from "@/components/crm/CrmEditableCell";
import { cn } from "@/lib/utils";
import { CrmSortHeader } from "./CrmSortHeader";

export interface CrmTableColumn<T> {
  key: string;
  label: string;
  sortField?: string;
  align?: "right";
  cell: (row: T) => ReactNode;
  /** How this detail is changed in place; nothing when this person can't. */
  edit?: (row: T) => CrmCellEdit | null | undefined | false;
}

/** A spreadsheet-style grid: every detail in its own column, with the record's name always in sight. */
export function CrmTableView<T extends { id: string }>({ label, nameLabel, nameSortField, name, href, rows, columns, sort, onSort, selectedId, onOpen, nameEdit }: {
  label: string;
  nameLabel: string;
  nameSortField?: string;
  name: (row: T) => string;
  href: (row: T) => string;
  rows: T[];
  columns: Array<CrmTableColumn<T>>;
  sort: CrmSortConfig;
  onSort: (next: CrmSortConfig) => void;
  selectedId?: string | null;
  onOpen: (row: T) => void;
  nameEdit?: CrmTableColumn<T>["edit"];
}) {
  const cellClass = "border-b border-r border-border px-3 py-1.5";
  return (
    <div className="relative max-h-[calc(100svh-13rem)] min-h-64 overflow-auto">
      {/* Separate borders keep the grid lines attached to the sticky cells. */}
      <table aria-label={label} className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <CrmSortHeader field={nameSortField} sort={sort} onSort={onSort} className={cn(cellClass, "sticky left-0 top-0 z-20 bg-muted")}>{nameLabel}</CrmSortHeader>
            {columns.map((column) => (
              <CrmSortHeader key={column.key} field={column.sortField} sort={sort} onSort={onSort} className={cn(cellClass, "sticky top-0 z-10 max-w-60 whitespace-nowrap bg-muted", column.align === "right" && "text-right")}>{column.label}</CrmSortHeader>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} onClick={(event) => { if (isRowClick(event)) onOpen(row); }} data-state={selectedId === row.id ? "selected" : undefined} className="group cursor-pointer bg-card data-[state=selected]:bg-accent">
              <th scope="row" className={cn(cellClass, "sticky left-0 z-10 max-w-64 bg-card text-left font-medium group-hover:bg-muted group-data-[state=selected]:bg-accent")}>
                <CrmEditableCell edit={nameEdit?.(row)}><Link to={href(row)} className="block truncate text-primary hover:underline" title={name(row)}>{name(row)}</Link></CrmEditableCell>
              </th>
              {columns.map((column) => {
                const value = column.cell(row);
                return <td key={column.key} title={typeof value === "string" ? value : undefined} className={cn(cellClass, "max-w-60 truncate group-hover:bg-muted/40", column.align === "right" && "text-right tabular-nums")}><CrmEditableCell edit={column.edit?.(row)} alignRight={column.align === "right"}>{value || <span className="text-muted-foreground">—</span>}</CrmEditableCell></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
