import type { CrmAccountSearchRow, CrmContactSearchRow, CrmDealSearchRow, CrmLeadSearchRow } from "@/integrations/supabase/appSchema";
import { generateCsv } from "@/lib/csvExport";
import type { CrmCustomFieldValues, CrmRecordField } from "./customFields";

export interface CrmExportRows {
  leads: CrmLeadSearchRow;
  contacts: CrmContactSearchRow;
  deals: CrmDealSearchRow;
  accounts: CrmAccountSearchRow;
}
export type CrmExportModule = keyof CrmExportRows;

/** Names for the ids that records hold. */
export interface CrmExportNames {
  user: (id: string | null) => string;
  pipeline: (id: string) => string;
  stage: (id: string) => string;
}

type Column<T> = [label: string, value: (row: T, names: CrmExportNames) => unknown];
const yesNo = (value: boolean) => value ? "Yes" : "No";

const COLUMNS: { [M in CrmExportModule]: Array<Column<CrmExportRows[M]>> } = {
  leads: [
    ["Full Name", (row) => row.full_name], ["Business", (row) => row.business_name], ["Email", (row) => row.email], ["Phone", (row) => row.phone],
    ["TIN", (row) => row.tin], ["Source", (row) => row.source], ["Status", (row) => row.status], ["Owner", (row, names) => names.user(row.assigned_user_id)],
    ["Score", (row) => row.score], ["Follow-up", (row) => row.follow_up_at], ["Notes", (row) => row.notes], ["Converted At", (row) => row.converted_at],
    ["Last Activity", (row) => row.last_activity_at], ["Created At", (row) => row.created_at], ["Updated At", (row) => row.updated_at], ["Record ID", (row) => row.id],
  ],
  contacts: [
    ["Full Name", (row) => row.full_name], ["Account", (row) => row.account_name], ["Job Title", (row) => row.job_title], ["Department", (row) => row.department],
    ["Email", (row) => row.email], ["Phone", (row) => row.phone], ["Primary Contact", (row) => yesNo(row.is_primary)], ["Status", (row) => row.is_active ? "Active" : "Inactive"],
    ["Owner", (row, names) => names.user(row.assigned_user_id)], ["Notes", (row) => row.notes], ["Last Activity", (row) => row.last_activity_at],
    ["Created At", (row) => row.created_at], ["Updated At", (row) => row.updated_at], ["Record ID", (row) => row.id],
  ],
  deals: [
    ["Title", (row) => row.title], ["Account", (row) => row.account_name], ["Contact", (row) => row.contact_name], ["Pipeline", (row, names) => names.pipeline(row.pipeline_id)],
    ["Stage", (row, names) => names.stage(row.stage_id)], ["Amount", (row) => Number(row.amount)], ["Currency", (row) => row.currency], ["Expected Close", (row) => row.expected_close_date],
    ["Owner", (row, names) => names.user(row.owner_id)], ["Description", (row) => row.description], ["Last Activity", (row) => row.last_activity_at],
    ["Created At", (row) => row.created_at], ["Updated At", (row) => row.updated_at], ["Record ID", (row) => row.id],
  ],
  accounts: [
    ["Account", (row) => row.name], ["Email", (row) => row.email], ["Phone", (row) => row.phone], ["TIN", (row) => row.tin], ["City", (row) => row.city], ["State", (row) => row.state],
    ["Status", (row) => row.status], ["Classification", (row) => row.classification], ["Industry", (row) => row.industry], ["Website", (row) => row.website],
    ["Owner", (row, names) => names.user(row.account_owner_id)], ["Contacts", (row) => row.contact_count], ["Open Deals", (row) => row.open_deal_count], ["Won Deals", (row) => row.won_deal_count],
    ["Last Activity", (row) => row.last_activity_at], ["Created At", (row) => row.created_at], ["Record ID", (row) => row.id],
  ],
};

/** Every column of the module, then the company's own fields. */
export function buildCrmCsv<M extends CrmExportModule>(moduleKey: M, rows: Array<CrmExportRows[M] & { cf?: unknown }>, names: CrmExportNames, fields: CrmRecordField[]): string {
  const columns = COLUMNS[moduleKey] as Array<Column<CrmExportRows[M]>>;
  return generateCsv(
    [...columns.map(([label]) => label), ...fields.map((field) => field.label)],
    rows.map((row) => [
      ...columns.map(([, value]) => value(row, names)),
      ...fields.map((field) => {
        const value = (row.cf as CrmCustomFieldValues | null | undefined)?.[field.field_key];
        return typeof value === "boolean" ? yesNo(value) : value;
      }),
    ]),
  );
}

export interface CrmExportPage<T> { rows: T[]; total: number | null }

/** Reads page after page until everything has arrived, whatever page size the server allows. */
export async function collectPages<T extends { id: string }>(load: (from: number, to: number) => Promise<CrmExportPage<T>>, onProgress?: (done: number, total: number) => void, pageSize = 1000): Promise<T[]> {
  // Keyed by record, because one added meanwhile can push another onto the next page as well.
  const found = new Map<string, T>();
  let from = 0;
  let total = Infinity;
  while (from < total) {
    const page = await load(from, from + pageSize - 1);
    if (page.total !== null) total = page.total;
    if (page.rows.length === 0) break;
    for (const row of page.rows) found.set(row.id, row);
    from += page.rows.length;
    onProgress?.(found.size, Number.isFinite(total) ? total : found.size);
  }
  return [...found.values()];
}
