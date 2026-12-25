import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { clampCrmPage, getCrmPageCount, normalizeCrmPageSize } from "@/lib/crm/pagination";

export function CrmPagination({
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  const safePageSize = normalizeCrmPageSize(pageSize);
  const pageCount = getCrmPageCount(totalCount, safePageSize);
  const currentPage = clampCrmPage(page, totalCount, safePageSize);
  const firstRow = totalCount === 0 ? 0 : ((currentPage - 1) * safePageSize) + 1;
  const lastRow = Math.min(currentPage * safePageSize, totalCount);

  return (
    <div className="flex flex-col gap-3 border-t border-border px-5 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-live="polite">Total records <span className="font-semibold tabular-nums text-foreground">{totalCount}</span></span>
        <label className="flex items-center gap-2">
          <span>Rows</span>
          <Select value={String(safePageSize)} onValueChange={(value) => { onPageSizeChange(Number(value)); onPageChange(1); }}>
            <SelectTrigger aria-label="Rows per page" className="h-8 w-[76px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[10, 25, 50, 100].map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <span className="mr-1 tabular-nums">{firstRow}–{lastRow}</span>
        <Button type="button" size="sm" variant="outline" disabled={currentPage <= 1} onClick={() => onPageChange(currentPage - 1)}>Previous</Button>
        <span className="min-w-20 text-center tabular-nums">Page {currentPage} of {pageCount}</span>
        <Button type="button" size="sm" variant="outline" disabled={currentPage >= pageCount} onClick={() => onPageChange(currentPage + 1)}>Next</Button>
      </div>
    </div>
  );
}
