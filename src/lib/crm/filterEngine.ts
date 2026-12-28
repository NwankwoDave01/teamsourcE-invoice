import type { CrmModuleKey } from "@/integrations/supabase/appSchema";

export type CrmFieldType = "text" | "number" | "date" | "select" | "boolean";

export type CrmTextOperator =
  | "is"
  | "is_not"
  | "contains"
  | "does_not_contain"
  | "starts_with"
  | "ends_with"
  | "is_empty"
  | "is_not_empty";

export type CrmNumberOperator =
  | "equals"
  | "not_equals"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "is_empty";

export type CrmDateOperator =
  | "is"
  | "before"
  | "after"
  | "between"
  | "today"
  | "yesterday"
  | "tomorrow"
  | "this_week"
  | "last_week"
  | "next_week"
  | "this_month"
  | "last_month"
  | "next_month"
  | "is_overdue"
  | "is_empty"
  | "is_not_empty";

export type CrmSelectOperator = "is" | "is_not" | "is_any_of" | "is_none_of";

export type CrmBooleanOperator = "is_true" | "is_false";

export type CrmFilterOperator =
  | CrmTextOperator
  | CrmNumberOperator
  | CrmDateOperator
  | CrmSelectOperator
  | CrmBooleanOperator;

export interface CrmSelectOption {
  value: string;
  label: string;
}

export interface CrmFieldDefinition {
  key: string;
  column: string;
  label: string;
  type: CrmFieldType;
  group?: string;
  nullable?: boolean;
  sortable?: boolean;
  isTimestamp?: boolean;
  supportsOverdue?: boolean;
  overdueExclusionColumn?: string;
  /** Kept inside a JSON column: an unset field has no value, and yes/no is stored as text. */
  json?: boolean;
  optionsSource?: "static" | "users" | "customers" | "pipelines" | "stages" | "leads" | "contacts";
  options?: CrmSelectOption[];
}

export interface CrmColumnDefinition {
  key: string;
  label: string;
  locked?: boolean;
  defaultVisible?: boolean;
}

export interface CrmFilterCondition {
  id?: string;
  field: string;
  operator: CrmFilterOperator;
  value?: unknown;
}

export interface CrmFilterGroup {
  id?: string;
  match: "all" | "any";
  conditions: CrmFilterCondition[];
  groups?: CrmFilterGroup[];
}

export interface CrmFilterConfig extends CrmFilterGroup {
  version: 1 | 2;
}

export const MAX_FILTER_GROUP_DEPTH = 3;
export const MAX_FILTER_CONDITIONS = 25;
export const MAX_FILTER_GROUPS = 8;

export function countFilterConditions(group: Pick<CrmFilterGroup, "conditions" | "groups">): number {
  return group.conditions.length + (group.groups ?? []).reduce((total, child) => total + countFilterConditions(child), 0);
}

export function countFilterGroups(group: Pick<CrmFilterGroup, "groups">): number {
  return (group.groups ?? []).reduce((total, child) => total + 1 + countFilterGroups(child), 0);
}

export interface CrmSortConfig {
  field: string;
  direction: "asc" | "desc";
}

export interface CrmStandardView {
  id: string;
  name: string;
  description: string;
  buildFilters: (userId: string | null) => CrmFilterConfig;
  sort: CrmSortConfig;
}

/** What a list needs to know about its records to offer filters, sorting and columns. */
export interface CrmListDefinition {
  label: string;
  fields: CrmFieldDefinition[];
  columns: CrmColumnDefinition[];
  defaultSort: CrmSortConfig;
}

export interface CrmModuleDefinition extends CrmListDefinition {
  moduleKey: CrmModuleKey;
  searchColumns: string[];
  standardViews: CrmStandardView[];
}

export const TEXT_OPERATORS: { value: CrmTextOperator; label: string; needsValue: boolean }[] = [
  { value: "is", label: "Is", needsValue: true },
  { value: "is_not", label: "Is not", needsValue: true },
  { value: "contains", label: "Contains", needsValue: true },
  { value: "does_not_contain", label: "Does not contain", needsValue: true },
  { value: "starts_with", label: "Starts with", needsValue: true },
  { value: "ends_with", label: "Ends with", needsValue: true },
  { value: "is_empty", label: "Is empty", needsValue: false },
  { value: "is_not_empty", label: "Is not empty", needsValue: false },
];

export const NUMBER_OPERATORS: { value: CrmNumberOperator; label: string; needsValue: boolean }[] = [
  { value: "equals", label: "Equals", needsValue: true },
  { value: "not_equals", label: "Does not equal", needsValue: true },
  { value: "gt", label: "Greater than", needsValue: true },
  { value: "gte", label: "Greater than or equal to", needsValue: true },
  { value: "lt", label: "Less than", needsValue: true },
  { value: "lte", label: "Less than or equal to", needsValue: true },
  { value: "between", label: "Between", needsValue: true },
  { value: "is_empty", label: "Is empty", needsValue: false },
];

export const DATE_OPERATORS: { value: CrmDateOperator; label: string; needsValue: boolean }[] = [
  { value: "is", label: "Is", needsValue: true },
  { value: "before", label: "Is before", needsValue: true },
  { value: "after", label: "Is after", needsValue: true },
  { value: "between", label: "Is between", needsValue: true },
  { value: "today", label: "Today", needsValue: false },
  { value: "yesterday", label: "Yesterday", needsValue: false },
  { value: "tomorrow", label: "Tomorrow", needsValue: false },
  { value: "this_week", label: "This week", needsValue: false },
  { value: "last_week", label: "Last week", needsValue: false },
  { value: "next_week", label: "Next week", needsValue: false },
  { value: "this_month", label: "This month", needsValue: false },
  { value: "last_month", label: "Last month", needsValue: false },
  { value: "next_month", label: "Next month", needsValue: false },
  { value: "is_overdue", label: "Is overdue", needsValue: false },
  { value: "is_empty", label: "Is empty", needsValue: false },
  { value: "is_not_empty", label: "Is not empty", needsValue: false },
];

export const SELECT_OPERATORS: { value: CrmSelectOperator; label: string; needsValue: boolean }[] = [
  { value: "is", label: "Is", needsValue: true },
  { value: "is_not", label: "Is not", needsValue: true },
  { value: "is_any_of", label: "Is any of", needsValue: true },
  { value: "is_none_of", label: "Is none of", needsValue: true },
];

export const BOOLEAN_OPERATORS: { value: CrmBooleanOperator; label: string; needsValue: boolean }[] = [
  { value: "is_true", label: "Is true", needsValue: false },
  { value: "is_false", label: "Is false", needsValue: false },
];

export function getOperatorsForField(field: CrmFieldDefinition): { value: CrmFilterOperator; label: string; needsValue: boolean }[] {
  switch (field.type) {
    case "text":
      return field.nullable === false
        ? TEXT_OPERATORS.filter((op) => op.value !== "is_empty" && op.value !== "is_not_empty")
        : TEXT_OPERATORS;
    case "number":
      return field.nullable === false
        ? NUMBER_OPERATORS.filter((op) => op.value !== "is_empty")
        : NUMBER_OPERATORS;
    case "date":
      return DATE_OPERATORS.filter((op) => {
        if ((op.value === "is_empty" || op.value === "is_not_empty") && field.nullable === false) return false;
        if (op.value === "is_overdue" && !field.supportsOverdue) return false;
        return true;
      });
    case "select":
      return SELECT_OPERATORS;
    case "boolean":
      return BOOLEAN_OPERATORS;
  }
}

export function getDefaultOperatorForField(field: CrmFieldDefinition): CrmFilterOperator {
  switch (field.type) {
    case "text":
      return "contains";
    case "number":
      return "equals";
    case "date":
      return "is";
    case "select":
      return "is";
    case "boolean":
      return "is_true";
  }
}

export function createEmptyFilterConfig(): CrmFilterConfig {
  return { version: 1, match: "all", conditions: [] };
}

export function validateCondition(
  condition: CrmFilterCondition,
  fields: CrmFieldDefinition[]
): string | null {
  const field = fields.find((f) => f.key === condition.field);
  if (!field) return `Unknown field "${condition.field}".`;

  const validOps = getOperatorsForField(field);
  const opMeta = validOps.find((o) => o.value === condition.operator);
  if (!opMeta) {
    return `Operator "${condition.operator}" is not supported for ${field.label}.`;
  }

  if (!opMeta.needsValue) return null;

  const val = condition.value;
  if (field.type === "text") {
    if (typeof val !== "string" || val.trim().length === 0) {
      return `Enter a value for ${field.label}.`;
    }
    return null;
  }

  if (field.type === "number") {
    if (condition.operator === "between") {
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        return `Enter both min and max values for ${field.label}.`;
      }
      const { from, to } = val as { from?: unknown; to?: unknown };
      const nFrom = Number(from);
      const nTo = Number(to);
      if (from === "" || from === undefined || to === "" || to === undefined || !Number.isFinite(nFrom) || !Number.isFinite(nTo)) {
        return `Enter valid numeric bounds for ${field.label}.`;
      }
      if (nFrom > nTo) {
        return `Minimum value cannot exceed maximum value for ${field.label}.`;
      }
      return null;
    }
    if (val === "" || val === null || val === undefined || !Number.isFinite(Number(val))) {
      return `Enter a valid number for ${field.label}.`;
    }
    return null;
  }

  if (field.type === "date") {
    if (condition.operator === "between") {
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        return `Select a start and end date for ${field.label}.`;
      }
      const { from, to } = val as { from?: unknown; to?: unknown };
      if (typeof from !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(from) || typeof to !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return `Select valid start and end dates for ${field.label}.`;
      }
      if (from > to) {
        return `Start date cannot be after end date for ${field.label}.`;
      }
      return null;
    }
    if (typeof val !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return `Select a valid date for ${field.label}.`;
    }
    return null;
  }

  if (field.type === "select") {
    if (condition.operator === "is_any_of" || condition.operator === "is_none_of") {
      if (!Array.isArray(val) || val.length === 0 || val.some((v) => typeof v !== "string" || !v)) {
        return `Select at least one option for ${field.label}.`;
      }
      return null;
    }
    if (typeof val !== "string" || val.length === 0) {
      return `Select a value for ${field.label}.`;
    }
    return null;
  }

  return null;
}

export function validateFilterConfig(
  config: CrmFilterConfig,
  fields: CrmFieldDefinition[]
): { valid: true } | { valid: false; errors: string[] } {
  if (!config || typeof config !== "object" || Array.isArray(config)
    || (config.version !== 1 && config.version !== 2)
    || (config.match !== "all" && config.match !== "any")
    || !Array.isArray(config.conditions)
    || (config.groups !== undefined && !Array.isArray(config.groups))) {
    return { valid: false, errors: ["Malformed filter configuration."] };
  }
  if (config.version === 1 && (config.groups?.length ?? 0) > 0) {
    return { valid: false, errors: ["Nested filter groups require filter configuration version 2."] };
  }
  if (config.version === 2 && config.conditions.length === 0 && (config.groups?.length ?? 0) === 0) {
    return { valid: false, errors: ["An empty nested filter cannot be saved."] };
  }

  const errors: string[] = [];
  let conditionCount = 0;
  let groupCount = 0;

  const visit = (group: CrmFilterGroup, depth: number, isRoot: boolean) => {
    if (!group || typeof group !== "object" || Array.isArray(group)
      || (group.match !== "all" && group.match !== "any")
      || !Array.isArray(group.conditions)
      || (group.groups !== undefined && !Array.isArray(group.groups))) {
      errors.push("Malformed nested filter group.");
      return;
    }
    if (depth > MAX_FILTER_GROUP_DEPTH) {
      errors.push(`Filter groups can be nested only ${MAX_FILTER_GROUP_DEPTH} levels deep.`);
      return;
    }
    if (!isRoot) {
      groupCount += 1;
      if (group.conditions.length + (group.groups?.length ?? 0) === 0) {
        errors.push("A nested filter group cannot be empty.");
      }
    }
    if (groupCount > MAX_FILTER_GROUPS) {
      errors.push(`A filter can contain at most ${MAX_FILTER_GROUPS} nested groups.`);
      return;
    }

    conditionCount += group.conditions.length;
    if (conditionCount > MAX_FILTER_CONDITIONS) {
      errors.push(`A filter can contain at most ${MAX_FILTER_CONDITIONS} conditions.`);
      return;
    }
    for (const condition of group.conditions) {
      if (!condition || typeof condition !== "object" || Array.isArray(condition)) {
        errors.push("Malformed filter condition.");
        continue;
      }
      const error = validateCondition(condition, fields);
      if (error) errors.push(error);
    }
    for (const child of group.groups ?? []) visit(child, depth + 1, false);
  };

  visit(config, 0, true);
  return errors.length === 0 ? { valid: true } : { valid: false, errors };
}

export function parseSavedFilterConfig(
  raw: unknown,
  fields: CrmFieldDefinition[]
): CrmFilterConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Partial<CrmFilterConfig>;
  if ((candidate.version !== 1 && candidate.version !== 2)
    || (candidate.match !== "all" && candidate.match !== "any")
    || !Array.isArray(candidate.conditions)
    || (candidate.groups !== undefined && !Array.isArray(candidate.groups))) return null;
  if (candidate.version === 1 && (candidate.groups?.length ?? 0) > 0) return null;
  if (candidate.version === 2 && candidate.conditions.length === 0 && (candidate.groups?.length ?? 0) === 0) return null;

  const normalizeCondition = (condition: unknown, index: number): CrmFilterCondition => {
    const value = condition && typeof condition === "object" && !Array.isArray(condition)
      ? condition as Partial<CrmFilterCondition>
      : {};
    return {
      id: typeof value.id === "string" ? value.id : `cond-${index}`,
      field: String(value.field ?? ""),
      operator: String(value.operator ?? "") as CrmFilterOperator,
      value: value.value,
    };
  };

  const normalizeGroup = (value: unknown, index: number, depth: number): CrmFilterGroup | null => {
    if (!value || typeof value !== "object" || Array.isArray(value) || depth > MAX_FILTER_GROUP_DEPTH) return null;
    const item = value as Partial<CrmFilterGroup>;
    if ((item.match !== "all" && item.match !== "any")
      || !Array.isArray(item.conditions)
      || (item.groups !== undefined && !Array.isArray(item.groups))) return null;
    const children = (item.groups ?? []).map((child, childIndex) => normalizeGroup(child, childIndex, depth + 1));
    if (children.some((child) => child === null)) return null;
    return {
      id: typeof item.id === "string" ? item.id : `group-${index}`,
      match: item.match,
      conditions: item.conditions.map(normalizeCondition),
      ...(children.length ? { groups: children as CrmFilterGroup[] } : {}),
    };
  };

  const groups = (candidate.groups ?? []).map((group, index) => normalizeGroup(group, index, 1));
  if (groups.some((group) => group === null)) return null;
  const normalized: CrmFilterConfig = {
    version: candidate.version,
    match: candidate.match,
    conditions: candidate.conditions.map(normalizeCondition),
    ...(groups.length ? { groups: groups as CrmFilterGroup[] } : {}),
  };
  const check = validateFilterConfig(normalized, fields);
  return check.valid ? normalized : null;
}
export function escapeIlikeValue(input: string): string {
  return input.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function escapePostgrestLiteral(input: string): string {
  const escaped = input.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toIsoDate(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function getDefaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function getLocalDateParts(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return { year, month, day };
}

export function toDateInTimeZone(utcIso: string, timeZone: string): string {
  const { year, month, day } = getLocalDateParts(new Date(utcIso), timeZone);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function getTimeZoneOffsetMs(utcDate: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(utcDate);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(utcDate.getTime() / 1000) * 1000;
}

function zonedBoundaryToUtcIso(
  year: number,
  month: number,
  day: number,
  endOfDay: boolean,
  timeZone: string
): string {
  const hour = endOfDay ? 23 : 0;
  const minute = endOfDay ? 59 : 0;
  const second = endOfDay ? 59 : 0;
  const ms = endOfDay ? 999 : 0;
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  const offset = getTimeZoneOffsetMs(approxUtc, timeZone);
  const exact = new Date(approxUtc.getTime() - offset);
  return exact.toISOString();
}

export function resolveDateRange(
  operator: CrmDateOperator,
  value: unknown,
  now = new Date(),
  timeZone = getDefaultTimeZone()
): { start?: string; end?: string; exact?: string } {
  const { year, month, day } = getLocalDateParts(now, timeZone);
  const localTodayUtcMarker = new Date(Date.UTC(year, month - 1, day));
  const addDays = (d: Date, days: number) => {
    const copy = new Date(d);
    copy.setUTCDate(copy.getUTCDate() + days);
    return copy;
  };
  const startOfDayIso = (d: Date) =>
    zonedBoundaryToUtcIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), false, timeZone);
  const endOfDayIso = (d: Date) =>
    zonedBoundaryToUtcIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), true, timeZone);

  switch (operator) {
    case "today":
      return { start: startOfDayIso(localTodayUtcMarker), end: endOfDayIso(localTodayUtcMarker), exact: toIsoDate(localTodayUtcMarker) };
    case "yesterday": {
      const y = addDays(localTodayUtcMarker, -1);
      return { start: startOfDayIso(y), end: endOfDayIso(y), exact: toIsoDate(y) };
    }
    case "tomorrow": {
      const t = addDays(localTodayUtcMarker, 1);
      return { start: startOfDayIso(t), end: endOfDayIso(t), exact: toIsoDate(t) };
    }
    case "this_week": {
      const dow = localTodayUtcMarker.getUTCDay();
      const diffToMon = (dow + 6) % 7;
      const mon = addDays(localTodayUtcMarker, -diffToMon);
      const sun = addDays(mon, 6);
      return { start: startOfDayIso(mon), end: endOfDayIso(sun) };
    }
    case "last_week": {
      const dow = localTodayUtcMarker.getUTCDay();
      const diffToMon = (dow + 6) % 7;
      const thisMon = addDays(localTodayUtcMarker, -diffToMon);
      const lastMon = addDays(thisMon, -7);
      const lastSun = addDays(thisMon, -1);
      return { start: startOfDayIso(lastMon), end: endOfDayIso(lastSun) };
    }
    case "next_week": {
      const dow = localTodayUtcMarker.getUTCDay();
      const diffToMon = (dow + 6) % 7;
      const thisMon = addDays(localTodayUtcMarker, -diffToMon);
      const nextMon = addDays(thisMon, 7);
      const nextSun = addDays(thisMon, 13);
      return { start: startOfDayIso(nextMon), end: endOfDayIso(nextSun) };
    }
    case "this_month": {
      const first = new Date(Date.UTC(year, month - 1, 1));
      const last = new Date(Date.UTC(year, month, 0));
      return { start: startOfDayIso(first), end: endOfDayIso(last) };
    }
    case "last_month": {
      const first = new Date(Date.UTC(year, month - 2, 1));
      const last = new Date(Date.UTC(year, month - 1, 0));
      return { start: startOfDayIso(first), end: endOfDayIso(last) };
    }
    case "next_month": {
      const first = new Date(Date.UTC(year, month, 1));
      const last = new Date(Date.UTC(year, month + 1, 0));
      return { start: startOfDayIso(first), end: endOfDayIso(last) };
    }
    case "is_overdue":
      return { end: now.toISOString(), exact: toIsoDate(localTodayUtcMarker) };
    case "is": {
      const [y, m, d] = String(value).split("-").map(Number);
      return {
        start: zonedBoundaryToUtcIso(y, m, d, false, timeZone),
        end: zonedBoundaryToUtcIso(y, m, d, true, timeZone),
        exact: String(value),
      };
    }
    case "before": {
      const [y, m, d] = String(value).split("-").map(Number);
      return { end: zonedBoundaryToUtcIso(y, m, d, false, timeZone), exact: String(value) };
    }
    case "after": {
      const [y, m, d] = String(value).split("-").map(Number);
      // Use next local midnight to exclude the whole selected calendar day,
      // including PostgreSQL timestamp values with sub-millisecond precision.
      const nextDay = new Date(Date.UTC(y, m - 1, d + 1));
      return {
        start: zonedBoundaryToUtcIso(
          nextDay.getUTCFullYear(),
          nextDay.getUTCMonth() + 1,
          nextDay.getUTCDate(),
          false,
          timeZone
        ),
        exact: String(value),
      };
    }
    case "between": {
      const { from, to } = value as { from: string; to: string };
      const [fy, fm, fd] = from.split("-").map(Number);
      const [ty, tm, td] = to.split("-").map(Number);
      return {
        start: zonedBoundaryToUtcIso(fy, fm, fd, false, timeZone),
        end: zonedBoundaryToUtcIso(ty, tm, td, true, timeZone),
      };
    }
    default:
      return {};
  }
}

const NEGATIVE_OPERATORS = new Set<CrmFilterOperator>(["is_not", "does_not_contain", "not_equals", "is_none_of"]);

function buildPostgrestOrExpression(condition: CrmFilterCondition, field: CrmFieldDefinition, now: Date, timeZone: string): string[] {
  const expressions = buildFieldExpression(condition, field, now, timeZone);
  // Most records leave a company's own field empty, and empty is also "not Lagos".
  return field.json && NEGATIVE_OPERATORS.has(condition.operator) ? [`${field.column}.is.null`, ...expressions] : expressions;
}

function buildFieldExpression(
  condition: CrmFilterCondition,
  field: CrmFieldDefinition,
  now: Date,
  timeZone: string
): string[] {
  const col = field.column;
  const val = condition.value;

  if (field.type === "text") {
    const str = String(val ?? "").trim();
    const esc = escapeIlikeValue(str);
    switch (condition.operator) {
      case "is":
        return [`${col}.eq.${escapePostgrestLiteral(str)}`];
      case "is_not":
        return [`${col}.neq.${escapePostgrestLiteral(str)}`];
      case "contains":
        return [`${col}.ilike.${escapePostgrestLiteral(`%${esc}%`)}`];
      case "does_not_contain":
        return [`${col}.not.ilike.${escapePostgrestLiteral(`%${esc}%`)}`];
      case "starts_with":
        return [`${col}.ilike.${escapePostgrestLiteral(`${esc}%`)}`];
      case "ends_with":
        return [`${col}.ilike.${escapePostgrestLiteral(`%${esc}`)}`];
      case "is_empty":
        return [`${col}.is.null`, `${col}.eq.""`];
      case "is_not_empty":
        return [`and(${col}.not.is.null,${col}.neq."")`];
    }
  }

  if (field.type === "number") {
    switch (condition.operator) {
      case "equals":
        return [`${col}.eq.${Number(val)}`];
      case "not_equals":
        return [`${col}.neq.${Number(val)}`];
      case "gt":
        return [`${col}.gt.${Number(val)}`];
      case "gte":
        return [`${col}.gte.${Number(val)}`];
      case "lt":
        return [`${col}.lt.${Number(val)}`];
      case "lte":
        return [`${col}.lte.${Number(val)}`];
      case "between": {
        const { from, to } = val as { from: number; to: number };
        return [`and(${col}.gte.${Number(from)},${col}.lte.${Number(to)})`];
      }
      case "is_empty":
        return [`${col}.is.null`];
    }
  }

  if (field.type === "date") {
    if (condition.operator === "is_empty") return [`${col}.is.null`];
    if (condition.operator === "is_not_empty") return [`${col}.not.is.null`];
    const range = resolveDateRange(condition.operator as CrmDateOperator, val, now, timeZone);
    if (condition.operator === "is_overdue") {
      const bound = field.isTimestamp ? range.end! : range.exact!;
      const parts = [`${col}.not.is.null`, `${col}.lt.${escapePostgrestLiteral(bound)}`];
      if (field.overdueExclusionColumn) {
        parts.push(`${field.overdueExclusionColumn}.is.null`);
      }
      return [`and(${parts.join(",")})`];
    }
    if (condition.operator === "before") {
      const bound = field.isTimestamp ? range.end! : range.exact!;
      return [`${col}.lt.${escapePostgrestLiteral(bound)}`];
    }
    if (condition.operator === "after") {
      if (field.isTimestamp) return [`${col}.gte.${escapePostgrestLiteral(range.start!)}`];
      return [`${col}.gt.${escapePostgrestLiteral(range.exact!)}`];
    }
    if (!field.isTimestamp && range.exact && (condition.operator === "is" || condition.operator === "today" || condition.operator === "yesterday" || condition.operator === "tomorrow")) {
      return [`${col}.eq.${escapePostgrestLiteral(range.exact)}`];
    }
    if (!field.isTimestamp && condition.operator === "between") {
      const { from, to } = val as { from: string; to: string };
      return [`and(${col}.gte.${escapePostgrestLiteral(from)},${col}.lte.${escapePostgrestLiteral(to)})`];
    }
    if (range.start && range.end) {
      const start = field.isTimestamp ? range.start : toDateInTimeZone(range.start, timeZone);
      const end = field.isTimestamp ? range.end : toDateInTimeZone(range.end, timeZone);
      return [`and(${col}.gte.${escapePostgrestLiteral(start)},${col}.lte.${escapePostgrestLiteral(end)})`];
    }
  }

  if (field.type === "select") {
    switch (condition.operator) {
      case "is":
        return [`${col}.eq.${escapePostgrestLiteral(String(val))}`];
      case "is_not":
        return [`${col}.neq.${escapePostgrestLiteral(String(val))}`];
      case "is_any_of": {
        const list = (val as string[]).map(escapePostgrestLiteral).join(",");
        return [`${col}.in.(${list})`];
      }
      case "is_none_of": {
        const list = (val as string[]).map(escapePostgrestLiteral).join(",");
        return [`${col}.not.in.(${list})`];
      }
    }
  }

  if (field.type === "boolean") {
    return [`${col}.${field.json ? "eq" : "is"}.${condition.operator === "is_true"}`];
  }

  return [];
}

export function compileNestedFilterExpression(
  group: CrmFilterGroup,
  fields: CrmFieldDefinition[],
  now = new Date(),
  timeZone = getDefaultTimeZone(),
  depth = 0
): string | null {
  if (depth > MAX_FILTER_GROUP_DEPTH) throw new Error("Filter nesting exceeds the supported depth.");
  const expressions: string[] = [];
  for (const condition of group.conditions) {
    const field = fields.find((item) => item.key === condition.field);
    if (!field) throw new Error(`Unknown field "${condition.field}".`);
    const alternatives = buildPostgrestOrExpression(condition, field, now, timeZone);
    if (alternatives.length === 0) throw new Error(`Unsupported condition for "${field.label}" (${condition.operator}).`);
    expressions.push(alternatives.length === 1 ? alternatives[0] : `or(${alternatives.join(",")})`);
  }
  for (const child of group.groups ?? []) {
    const expression = compileNestedFilterExpression(child, fields, now, timeZone, depth + 1);
    if (expression) expressions.push(expression);
  }
  if (expressions.length === 0) return null;
  if (expressions.length === 1) return expressions[0];
  const operator = group.match === "all" ? "and" : "or";
  return `${operator}(${expressions.join(",")})`;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FilterableQuery = any;

export function applyCrmFilterQuery<T>(
  query: T,
  definition: Pick<CrmModuleDefinition, "fields" | "searchColumns" | "defaultSort">,
  options?: {
    filters?: CrmFilterConfig;
    search?: string;
    relatedSearchOrClauses?: string[];
    sort?: CrmSortConfig;
    now?: Date;
    timeZone?: string;
  }
): T {
  let q: FilterableQuery = query;
  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone ?? getDefaultTimeZone();
  const search = options?.search?.trim();

  if (search && (definition.searchColumns.length > 0 || (options?.relatedSearchOrClauses?.length ?? 0) > 0)) {
    const esc = escapeIlikeValue(search);
    const directClauses = definition.searchColumns.map(
      (col) => `${col}.ilike.${escapePostgrestLiteral(`%${esc}%`)}`
    );
    const allSearchClauses = [...directClauses, ...(options?.relatedSearchOrClauses ?? [])];
    if (allSearchClauses.length > 0) {
      q = q.or(allSearchClauses.join(","));
    }
  }

  if (options?.filters !== undefined) {
    const filters = options.filters;
    const validation = validateFilterConfig(filters, definition.fields);
    if (validation.valid === false) {
      throw new Error(validation.errors[0] ?? "Invalid filter configuration.");
    }

    if ((filters.groups?.length ?? 0) > 0) {
      const expression = compileNestedFilterExpression(filters, definition.fields, now, timeZone);
      if (expression) q = q.or(expression);
    } else if (filters.conditions.length > 0) {
      if (filters.match === "any") {
        const orParts: string[] = [];
        for (const cond of filters.conditions) {
          const field = definition.fields.find((f) => f.key === cond.field);
          if (!field) throw new Error(`Unknown field "${cond.field}".`);
          const exprs = buildPostgrestOrExpression(cond, field, now, timeZone);
          if (exprs.length === 0) {
            throw new Error(`Unsupported condition for "${field.label}" (${cond.operator}).`);
          }
          orParts.push(...exprs);
        }
        q = q.or(orParts.join(","));
      } else {
        for (const cond of filters.conditions) {
          const field = definition.fields.find((f) => f.key === cond.field);
          if (!field) throw new Error(`Unknown field "${cond.field}".`);
          if (field.json) {
            q = q.or(buildPostgrestOrExpression(cond, field, now, timeZone).join(","));
            continue;
          }
          const col = field.column;
          const val = cond.value;
          let compiled = false;

          if (field.type === "text") {
            const str = String(val ?? "").trim();
            const esc = escapeIlikeValue(str);
            switch (cond.operator) {
              case "is": q = q.eq(col, str); compiled = true; break;
              case "is_not": q = q.neq(col, str); compiled = true; break;
              case "contains": q = q.ilike(col, `%${esc}%`); compiled = true; break;
              case "does_not_contain": q = q.not(col, "ilike", `%${esc}%`); compiled = true; break;
              case "starts_with": q = q.ilike(col, `${esc}%`); compiled = true; break;
              case "ends_with": q = q.ilike(col, `%${esc}`); compiled = true; break;
              case "is_empty": q = q.or(`${col}.is.null,${col}.eq.""`); compiled = true; break;
              case "is_not_empty": q = q.not(col, "is", null).neq(col, ""); compiled = true; break;
            }
          } else if (field.type === "number") {
            switch (cond.operator) {
              case "equals": q = q.eq(col, Number(val)); compiled = true; break;
              case "not_equals": q = q.neq(col, Number(val)); compiled = true; break;
              case "gt": q = q.gt(col, Number(val)); compiled = true; break;
              case "gte": q = q.gte(col, Number(val)); compiled = true; break;
              case "lt": q = q.lt(col, Number(val)); compiled = true; break;
              case "lte": q = q.lte(col, Number(val)); compiled = true; break;
              case "between": {
                const { from, to } = val as { from: number; to: number };
                q = q.gte(col, Number(from)).lte(col, Number(to));
                compiled = true;
                break;
              }
              case "is_empty": q = q.is(col, null); compiled = true; break;
            }
          } else if (field.type === "date") {
            if (cond.operator === "is_empty") {
              q = q.is(col, null);
              compiled = true;
            } else if (cond.operator === "is_not_empty") {
              q = q.not(col, "is", null);
              compiled = true;
            } else {
              const range = resolveDateRange(cond.operator as CrmDateOperator, val, now, timeZone);
              if (cond.operator === "is_overdue") {
                const bound = field.isTimestamp ? range.end! : range.exact!;
                q = q.not(col, "is", null).lt(col, bound);
                if (field.overdueExclusionColumn) {
                  q = q.is(field.overdueExclusionColumn, null);
                }
                compiled = true;
              } else if (cond.operator === "before") {
                q = q.lt(col, field.isTimestamp ? range.end! : range.exact!);
                compiled = true;
              } else if (cond.operator === "after") {
                if (field.isTimestamp) q = q.gte(col, range.start!);
                else q = q.gt(col, range.exact!);
                compiled = true;
              } else if (!field.isTimestamp && range.exact && (cond.operator === "is" || cond.operator === "today" || cond.operator === "yesterday" || cond.operator === "tomorrow")) {
                q = q.eq(col, range.exact);
                compiled = true;
              } else if (!field.isTimestamp && cond.operator === "between") {
                const { from, to } = val as { from: string; to: string };
                q = q.gte(col, from).lte(col, to);
                compiled = true;
              } else if (range.start && range.end) {
                const start = field.isTimestamp ? range.start : toDateInTimeZone(range.start, timeZone);
                const end = field.isTimestamp ? range.end : toDateInTimeZone(range.end, timeZone);
                q = q.gte(col, start).lte(col, end);
                compiled = true;
              }
            }
          } else if (field.type === "select") {
            switch (cond.operator) {
              case "is": q = q.eq(col, String(val)); compiled = true; break;
              case "is_not": q = q.neq(col, String(val)); compiled = true; break;
              case "is_any_of": q = q.in(col, val as string[]); compiled = true; break;
              case "is_none_of": {
                const list = (val as string[]).map(escapePostgrestLiteral).join(",");
                q = q.not(col, "in", `(${list})`);
                compiled = true;
                break;
              }
            }
          } else if (field.type === "boolean") {
            q = q.is(col, cond.operator === "is_true");
            compiled = true;
          }

          if (!compiled) {
            throw new Error(`Unsupported condition for "${field.label}" (${cond.operator}).`);
          }
        }
      }
    }
  }

  const requestedSort = options?.sort;
  const validSortField = requestedSort
    ? definition.fields.find((f) => f.key === requestedSort.field && f.sortable !== false)
    : undefined;
  const sortField = validSortField?.column ?? definition.defaultSort.field;
  const ascending = (requestedSort && validSortField ? requestedSort.direction : definition.defaultSort.direction) === "asc";

  // Records without a value come last either way, so sorting never starts with a page of blanks.
  q = q.order(sortField, validSortField?.json || (!ascending && validSortField?.nullable) ? { ascending, nullsFirst: false } : { ascending });
  if (sortField !== "id") {
    q = q.order("id", { ascending: true });
  }
  return q as T;
}
