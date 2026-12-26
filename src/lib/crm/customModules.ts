import type { Json } from "@/integrations/supabase/types";
import { formatFieldValue, type CrmCustomFieldValue, type CrmCustomFieldValues, type CrmRecordField } from "./customFields";
import {
  createEmptyFilterConfig,
  resolveDateRange,
  toDateInTimeZone,
  getDefaultTimeZone,
  type CrmDateOperator,
  type CrmFieldDefinition,
  type CrmFilterCondition,
  type CrmFilterConfig,
  type CrmFilterGroup,
  type CrmListDefinition,
} from "./filterEngine";
import type { CrmGroup, CrmGrouping } from "./listViews";

export interface CrmCustomModule {
  id: string;
  module_key: string;
  label: string;
  singular_label: string | null;
  icon: string;
  position: number;
  is_hidden: boolean;
  description: string | null;
}

export interface CrmModuleRecord {
  id: string;
  values: CrmCustomFieldValues;
  owner_id: string;
  owner_name: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  can_write: boolean;
}

// The @ keeps these apart from a company's own fields, whose names always start with a letter.
export const OWNER_FIELD = "@owner_id";
export const CREATED_FIELD = "@created_at";
export const UPDATED_FIELD = "@updated_at";

export const modulePath = (moduleKey: string, recordId?: string) => `/app/crm/modules/${moduleKey}${recordId ? `/${recordId}` : ""}`;
export const singularOf = (module: Pick<CrmCustomModule, "label" | "singular_label">) => module.singular_label?.trim() || module.label;
export const moduleNoun = (module: Pick<CrmCustomModule, "label" | "singular_label">) => ({ one: singularOf(module).toLowerCase(), many: module.label.toLowerCase() });
export const recordTitle = (record: Pick<CrmModuleRecord, "values">) => String(record.values.title ?? "") || "Untitled";

const MODULE_KEY = /^[a-z][a-z0-9_]{1,39}$/;
const RESERVED = ["leads", "contacts", "deals", "accounts", "activities", "notes"];

/** The stored name behind a module. It never changes, so renaming a module keeps its records and links. */
export function moduleKeyFromLabel(label: string, taken: string[]): string {
  const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 34).replace(/_+$/, "");
  const start = MODULE_KEY.test(base) && !RESERVED.includes(base) ? base : `module_${base}`.replace(/_+$/, "").slice(0, 34);
  let key = start;
  for (let copy = 2; taken.includes(key); copy += 1) key = `${start}_${copy}`;
  return key;
}

export function moduleDefinition(module: CrmCustomModule, fields: CrmRecordField[]): CrmListDefinition {
  return {
    label: module.label,
    defaultSort: { field: UPDATED_FIELD, direction: "desc" },
    fields: [
      { key: "title", column: "title", label: `${singularOf(module)} name`, type: "text", group: `${singularOf(module)} details` },
      ...fields.map((field): CrmFieldDefinition => ({
        key: field.field_key,
        column: field.field_key,
        label: field.label,
        type: field.field_type,
        group: `${singularOf(module)} details`,
        nullable: true,
        ...(field.field_type === "select" ? { optionsSource: "static" as const, options: field.options.map((option) => ({ value: option, label: option })) } : {}),
      })),
      { key: OWNER_FIELD, column: OWNER_FIELD, label: "Owner", type: "select", sortable: false, optionsSource: "users", group: "Record information" },
      { key: CREATED_FIELD, column: CREATED_FIELD, label: "Created date", type: "date", isTimestamp: true, group: "Record information" },
      { key: UPDATED_FIELD, column: UPDATED_FIELD, label: "Modified date", type: "date", isTimestamp: true, group: "Record information" },
    ],
    columns: [
      { key: "title", label: `${singularOf(module)} name`, locked: true, defaultVisible: true },
      ...fields.map((field, index) => ({ key: field.field_key, label: field.label, defaultVisible: index < 5 })),
      { key: OWNER_FIELD, label: "Owner", defaultVisible: true },
      { key: CREATED_FIELD, label: "Created", defaultVisible: false },
      { key: UPDATED_FIELD, label: "Modified", defaultVisible: true },
    ],
  };
}

type ServerCondition = { field: string; op: string; value?: Json };
type ServerGroup = { match: "all" | "any"; conditions: ServerCondition[]; groups: ServerGroup[] };

const SIMPLE_OPS: Record<string, string> = {
  is: "eq", is_not: "neq", contains: "contains", does_not_contain: "not_contains", starts_with: "starts", ends_with: "ends",
  is_empty: "empty", is_not_empty: "not_empty", equals: "eq", not_equals: "neq", gt: "gt", gte: "gte", lt: "lt", lte: "lte",
  is_any_of: "in", is_none_of: "not_in",
};

/** One condition becomes one or two server conditions that must all hold. */
function translate(condition: CrmFilterCondition, field: CrmFieldDefinition, now: Date, timeZone: string): ServerCondition[] {
  const { operator, value } = condition;
  const one = (op: string, arg?: Json): ServerCondition => ({ field: field.key, op, value: arg });
  if (operator === "is_empty" || operator === "is_not_empty") return [one(SIMPLE_OPS[operator])];
  if (field.type === "boolean") return [one("eq", operator === "is_true" ? "true" : "false")];
  if (field.type === "number") {
    if (operator === "between") {
      const range = value as { from: number; to: number };
      return [one("gte", Number(range.from)), one("lte", Number(range.to))];
    }
    return [one(SIMPLE_OPS[operator], Number(value))];
  }
  if (field.type === "date") {
    // Dates are stored as days and record times as moments, so each needs its own kind of edge.
    const range = resolveDateRange(operator as CrmDateOperator, value, now, timeZone);
    if (operator === "before" || operator === "is_overdue") return [one("lt", field.isTimestamp ? range.end! : range.exact!)];
    if (operator === "after") return [field.isTimestamp ? one("gte", range.start!) : one("gt", range.exact!)];
    if (!field.isTimestamp && operator === "between") {
      const days = value as { from: string; to: string };
      return [one("gte", days.from), one("lte", days.to)];
    }
    if (!field.isTimestamp && range.exact) return [one("eq", range.exact)];
    const edge = (moment: string) => field.isTimestamp ? moment : toDateInTimeZone(moment, timeZone);
    return [one("gte", edge(range.start!)), one("lte", edge(range.end!))];
  }
  return [one(SIMPLE_OPS[operator], (typeof value === "string" ? value.trim() : value) as Json)];
}

function toServerGroup(group: CrmFilterGroup, fields: CrmFieldDefinition[], now: Date, timeZone: string): ServerGroup {
  const result: ServerGroup = { match: group.match, conditions: [], groups: (group.groups ?? []).map((child) => toServerGroup(child, fields, now, timeZone)) };
  for (const condition of group.conditions) {
    const field = fields.find((item) => item.key === condition.field);
    if (!field) throw new Error("One of these filters uses a field that is no longer available. Clear the filters and try again.");
    const parts = translate(condition, field, now, timeZone);
    if (parts.length === 1 || group.match === "all") result.conditions.push(...parts);
    else result.groups.push({ match: "all", conditions: parts, groups: [] });
  }
  return result;
}

/** What the database function expects. `group` limits the result to one board column. */
export function toServerFilter(filters: CrmFilterConfig, fields: CrmFieldDefinition[], group?: { key: string; value: string | null }, now = new Date(), timeZone = getDefaultTimeZone()): ServerGroup | null {
  const base = toServerGroup(filters, fields, now, timeZone);
  const hasFilters = base.conditions.length > 0 || base.groups.length > 0;
  if (!group) return hasFilters ? base : null;
  const own: ServerCondition = group.value === null ? { field: group.key, op: "empty" } : { field: group.key, op: "eq", value: group.value };
  return { match: "all", conditions: [own], groups: hasFilters ? [base] : [] };
}

/** Pick lists, yes/no fields and the owner can be board columns or chart bars. */
export function moduleGroupings(fields: CrmRecordField[], owners: CrmGroup[]): CrmGrouping[] {
  return [
    ...fields.filter((field) => field.field_type === "select" || field.field_type === "boolean").map((field) => ({
      key: field.field_key,
      label: field.label,
      groups: [
        ...(field.field_type === "boolean" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : field.options.map((option) => ({ value: option, label: option }))),
        ...(field.is_required ? [] : [{ value: null, label: "Not set" }]),
      ],
    })),
    { key: OWNER_FIELD, label: "Owner", groups: owners },
  ];
}

/** The stored value for a board column; empty clears the field. */
export function groupToValue(field: CrmRecordField, group: CrmGroup): CrmCustomFieldValue | null {
  if (group.value === null) return null;
  return field.field_type === "boolean" ? group.value === "true" : group.value;
}

/** The first few filled-in details, for cards and compact lists. */
export const recordSummary = (record: CrmModuleRecord, fields: CrmRecordField[], limit: number) => fields
  .map((field) => ({ label: field.label, text: formatFieldValue(field, record.values[field.field_key]) }))
  .filter((item) => item.text)
  .slice(0, limit);

export const moduleViews = (label: string) => [
  { id: "all", name: `All ${label}`, build: () => createEmptyFilterConfig() },
  { id: "mine", name: `My ${label}`, build: (userId: string): CrmFilterConfig => ({ version: 1, match: "all", conditions: [{ field: OWNER_FIELD, operator: "is", value: userId }] }) },
  { id: "week", name: "Created this week", build: (): CrmFilterConfig => ({ version: 1, match: "all", conditions: [{ field: CREATED_FIELD, operator: "this_week" }] }) },
];
