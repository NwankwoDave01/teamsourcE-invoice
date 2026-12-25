import { format } from "date-fns";

/** Record types that can hold a company's own fields. */
export type CrmFieldModule = "leads" | "contacts" | "deals";
export type CrmCustomFieldType = "text" | "number" | "date" | "boolean" | "select";
export type CrmCustomFieldValue = string | number | boolean;
export type CrmCustomFieldValues = Record<string, CrmCustomFieldValue>;
/** Form inputs hold text; it becomes a typed value when saved. */
export type CrmCustomFieldDraft = Record<string, string>;

export interface CrmRecordField {
  id: string;
  field_key: string;
  label: string;
  field_type: CrmCustomFieldType;
  is_required: boolean;
  options: string[];
  position: number;
  can_write: boolean;
}

export const CRM_FIELD_MODULES: Array<{ key: CrmFieldModule; label: string; singular: string }> = [
  { key: "leads", label: "Leads", singular: "lead" },
  { key: "contacts", label: "Contacts", singular: "contact" },
  { key: "deals", label: "Deals", singular: "deal" },
];

export const CRM_FIELD_TYPE_LABELS: Record<CrmCustomFieldType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  boolean: "Yes / No",
  select: "Pick list",
};

const FIELD_KEY = /^[a-z][a-z0-9_]{1,39}$/;
const COLUMN_PREFIX = "cf:";

export const customColumnKey = (fieldKey: string) => `${COLUMN_PREFIX}${fieldKey}`;
export const isCustomColumnKey = (key: string) => key.startsWith(COLUMN_PREFIX) && FIELD_KEY.test(key.slice(COLUMN_PREFIX.length));

/** The stored name behind a label. It never changes, so renaming a field keeps its values. */
export function fieldKeyFromLabel(label: string): string {
  const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const key = (base === "title" || !FIELD_KEY.test(base.slice(0, 40)) ? `field_${base}` : base).slice(0, 40).replace(/_+$/, "");
  return key || "field";
}

export function parseOptions(options: unknown): string[] {
  return Array.isArray(options) ? options.filter((option): option is string => typeof option === "string") : [];
}

export function toFieldValue(fieldType: string, raw: string): CrmCustomFieldValue | null {
  const text = raw.trim();
  if (!text) return null;
  if (fieldType === "number") return Number(text);
  if (fieldType === "boolean") return text === "true";
  return text;
}

export function draftFromValues(fields: CrmRecordField[], values: CrmCustomFieldValues): CrmCustomFieldDraft {
  return Object.fromEntries(fields.map((field) => [field.field_key, values[field.field_key] === undefined ? "" : String(values[field.field_key])]));
}

/** The first problem to show, or null when the form can be saved. */
export function validateDraft(fields: CrmRecordField[], draft: CrmCustomFieldDraft): string | null {
  for (const field of fields) {
    if (!field.can_write) continue;
    const value = toFieldValue(field.field_type, draft[field.field_key] ?? "");
    if (value === null) {
      if (field.is_required) return `Enter ${field.label}. It is a required field.`;
    } else if (field.field_type === "number" && !Number.isFinite(value)) return `Enter a number for ${field.label}.`;
  }
  return null;
}

/** Only what this person changed, so two people editing different fields keep both changes. */
export function changedValues(fields: CrmRecordField[], before: CrmCustomFieldDraft, draft: CrmCustomFieldDraft): Record<string, CrmCustomFieldValue | null> {
  return Object.fromEntries(fields
    .filter((field) => field.can_write && (draft[field.field_key] ?? "").trim() !== (before[field.field_key] ?? "").trim())
    .map((field) => [field.field_key, toFieldValue(field.field_type, draft[field.field_key] ?? "")]));
}

export function formatFieldValue(field: Pick<CrmRecordField, "field_type">, value: CrmCustomFieldValue | undefined): string {
  if (value === undefined || value === null || value === "") return "";
  if (field.field_type === "boolean") return value ? "Yes" : "No";
  if (field.field_type === "number") return Number(value).toLocaleString(undefined, { maximumFractionDigits: 20 });
  if (field.field_type === "date") {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? String(value) : format(date, "MMM d, yyyy");
  }
  return String(value);
}
