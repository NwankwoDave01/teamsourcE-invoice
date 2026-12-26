import { customColumnKey, type CrmCustomFieldValues, type CrmRecordField } from "./customFields";

export type CrmMergeModule = "leads" | "contacts";
/** Which record each detail is taken from. */
export type CrmMergeChoices = Record<string, string>;

export interface CrmMergeField { key: string; label: string; custom?: CrmRecordField }
type Mergeable = { id: string; created_at: string; values: CrmCustomFieldValues };

const BUILT_IN: Record<CrmMergeModule, CrmMergeField[]> = {
  leads: [
    { key: "full_name", label: "Name" }, { key: "business_name", label: "Business" }, { key: "email", label: "Email" }, { key: "phone", label: "Phone" },
    { key: "tin", label: "TIN" }, { key: "source", label: "Source" }, { key: "status", label: "Status" }, { key: "assigned_user_id", label: "Owner" },
    { key: "follow_up_at", label: "Follow-up" }, { key: "notes", label: "Notes" },
  ],
  contacts: [
    { key: "full_name", label: "Name" }, { key: "job_title", label: "Job title" }, { key: "department", label: "Department" }, { key: "email", label: "Email" },
    { key: "phone", label: "Phone" }, { key: "assigned_user_id", label: "Owner" }, { key: "notes", label: "Notes" },
  ],
};

export const mergeFields = (moduleKey: CrmMergeModule, fields: CrmRecordField[]): CrmMergeField[] => [
  ...BUILT_IN[moduleKey],
  ...fields.map((field) => ({ key: customColumnKey(field.field_key), label: field.label, custom: field })),
];

export function mergeValue(record: Mergeable, field: CrmMergeField): string {
  const value = field.custom ? record.values[field.custom.field_key] : (record as unknown as Record<string, unknown>)[field.key];
  return value === null || value === undefined ? "" : String(value).trim();
}

/** Details that are not the same on every record, so someone has to choose. */
export const differingFields = (records: Mergeable[], fields: CrmMergeField[]) =>
  fields.filter((field) => new Set(records.map((record) => mergeValue(record, field))).size > 1);

/** Starts from the kept record and fills its gaps from the others, oldest first. */
export function suggestChoices(records: Mergeable[], fields: CrmMergeField[], keepId: string): CrmMergeChoices {
  const ordered = [...records].sort((a, b) => Number(b.id === keepId) - Number(a.id === keepId) || a.created_at.localeCompare(b.created_at));
  return Object.fromEntries(differingFields(records, fields).map((field) => [field.key, (ordered.find((record) => mergeValue(record, field)) ?? ordered[0]).id]));
}
