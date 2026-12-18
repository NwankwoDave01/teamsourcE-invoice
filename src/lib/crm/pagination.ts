export const CRM_PAGE_SIZES = [10, 25, 50, 100] as const;
export type CrmPageSize = (typeof CRM_PAGE_SIZES)[number];

export interface CrmPageRange {
  from: number;
  to: number;
}

/** CRM page numbers are 1-based; Supabase ranges are 0-based and inclusive. */
export function normalizeCrmPage(page: number): number {
  return Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
}

export function normalizeCrmPageSize(pageSize: number): CrmPageSize {
  return (CRM_PAGE_SIZES as readonly number[]).includes(pageSize)
    ? (pageSize as CrmPageSize)
    : 25;
}

export function getCrmPageRange(page: number, pageSize: number): CrmPageRange {
  const normalizedPage = normalizeCrmPage(page);
  const normalizedSize = normalizeCrmPageSize(pageSize);
  const from = (normalizedPage - 1) * normalizedSize;
  return { from, to: from + normalizedSize - 1 };
}

export function getCrmPageCount(totalCount: number, pageSize: number): number {
  const safeCount = Number.isFinite(totalCount) ? Math.max(0, Math.floor(totalCount)) : 0;
  return Math.max(1, Math.ceil(safeCount / normalizeCrmPageSize(pageSize)));
}

export function clampCrmPage(page: number, totalCount: number, pageSize: number): number {
  return Math.min(normalizeCrmPage(page), getCrmPageCount(totalCount, pageSize));
}
