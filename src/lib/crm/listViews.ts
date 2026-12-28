import { countFilterConditions, createEmptyFilterConfig, type CrmFieldDefinition, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";

export type CrmListView = "list" | "kanban" | "table" | "chart" | "split" | "calendar";

/** One board column or chart bar. A null value stands for records where the field is empty. */
export interface CrmGroup {
  value: string | null;
  label: string;
  /** Set when the group has a colour of its own, such as a lead's stage. */
  color?: string;
  hint?: string;
}

/** Something a board or chart can group records by. */
export interface CrmGrouping {
  key: string;
  label: string;
  groups: CrmGroup[];
}

/** Clicking a heading sorts by it; clicking it again turns the order around. */
export const nextSort = (current: CrmSortConfig, field: string): CrmSortConfig => ({
  field,
  direction: current.field === field && current.direction === "asc" ? "desc" : "asc",
});

/** Narrows the current filters to one chart bar, whatever they already say. */
export function withGroupFilter(filters: CrmFilterConfig, field: CrmFieldDefinition, value: string): CrmFilterConfig {
  const condition = field.type === "boolean"
    ? { id: `group-${field.key}`, field: field.key, operator: value === "true" ? "is_true" as const : "is_false" as const }
    : { id: `group-${field.key}`, field: field.key, operator: "is" as const, value };
  if (countFilterConditions(filters) === 0) return { ...createEmptyFilterConfig(), conditions: [condition] };
  // "Match any" filters become one group, so the new condition narrows them instead of widening them.
  if (filters.match === "any") return { version: 2, match: "all", conditions: [condition], groups: [{ match: "any", conditions: filters.conditions, groups: filters.groups }] };
  return { ...filters, conditions: [...filters.conditions.filter((item) => item.field !== field.key), condition] };
}

export const OWNER_UNASSIGNED: CrmGroup = { value: null, label: "Nobody" };

/** One entry per person, however many lists they appear in. */
export function ownerGroups(...lists: Array<Array<{ value: string; label: string }>>): CrmGroup[] {
  const people = new Map<string, string>();
  for (const person of lists.flat()) if (!people.has(person.value)) people.set(person.value, person.label);
  return [...people.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => Number(b.label === "Me") - Number(a.label === "Me") || a.label.localeCompare(b.label));
}

/** The people who can be chosen today. Someone whose access was removed keeps their name on old records, but is never offered again. */
export function currentPeople<T extends { status?: string }>(members: T[] | undefined): T[] {
  return (members ?? []).filter((member) => member.status === "Active");
}
