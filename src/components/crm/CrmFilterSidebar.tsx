import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Filter, Search } from "lucide-react";
import type { CrmModuleKey } from "@/integrations/supabase/appSchema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  countFilterConditions,
  countFilterGroups,
  createEmptyFilterConfig,
  getDefaultOperatorForField,
  validateCondition,
  validateFilterConfig,
  type CrmFieldDefinition,
  type CrmFilterConfig,
  type CrmFilterGroup,
  type CrmSelectOption,
} from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { CrmFilterConditionRow } from "./CrmFilterConditionRow";
import { CrmFilterGroupEditor } from "./CrmFilterGroupEditor";

type FilterCategory = { name: string; fields: CrmFieldDefinition[] };

interface CrmFilterSidebarProps {
  moduleKey: Exclude<CrmModuleKey, "activities">;
  value: CrmFilterConfig;
  onApply: (next: CrmFilterConfig) => void;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
}

function makeId(prefix: string): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function collectFieldKeys(group: CrmFilterGroup, result = new Set<string>()): Set<string> {
  group.conditions.forEach((condition) => result.add(condition.field));
  (group.groups ?? []).forEach((child) => collectFieldKeys(child, result));
  return result;
}

function removeFieldFromGroup(group: CrmFilterGroup, fieldKey: string): CrmFilterGroup {
  const groups = (group.groups ?? [])
    .map((child) => removeFieldFromGroup(child, fieldKey))
    .filter((child) => child.conditions.length > 0 || (child.groups?.length ?? 0) > 0);
  const next: CrmFilterGroup = {
    ...group,
    conditions: group.conditions.filter((condition) => condition.field !== fieldKey),
  };
  if (groups.length > 0) next.groups = groups;
  else delete next.groups;
  return next;
}

function withCorrectVersion(config: CrmFilterConfig): CrmFilterConfig {
  return { ...config, version: (config.groups?.length ?? 0) > 0 ? 2 : 1 };
}

export function CrmFilterSidebar({ moduleKey, value, onApply, dynamicOptions }: CrmFilterSidebarProps) {
  const definition = CRM_MODULE_REGISTRY[moduleKey];
  const [draft, setDraft] = useState<CrmFilterConfig>(value);
  const [fieldSearch, setFieldSearch] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [mobileOpen, setMobileOpen] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    setDraft(value);
    setErrors([]);
  }, [value]);

  const categories = useMemo<FilterCategory[]>(() => {
    const grouped = new Map<string, CrmFieldDefinition[]>();
    for (const field of definition.fields) {
      const label = field.group?.trim() || `${definition.label} details`;
      grouped.set(label, [...(grouped.get(label) ?? []), field]);
    }
    return [...grouped.entries()].map(([name, fields]) => ({ name, fields }));
  }, [definition]);

  const normalizedSearch = fieldSearch.trim().toLowerCase();
  const visibleCategories = categories
    .map((category) => ({
      ...category,
      fields: category.fields.filter((field) =>
        !normalizedSearch
        || field.label.toLowerCase().includes(normalizedSearch)
        || category.name.toLowerCase().includes(normalizedSearch),
      ),
    }))
    .filter((category) => category.fields.length > 0);

  const selectedFieldKeys = useMemo(() => collectFieldKeys(draft), [draft]);
  const conditionCount = countFilterConditions(draft);
  const appliedCount = countFilterConditions(value);
  const validation = useMemo(() => validateFilterConfig(draft, definition.fields), [draft, definition.fields]);
  const canApply = validation.valid && JSON.stringify(draft) !== JSON.stringify(value);

  const toggleField = (field: CrmFieldDefinition, checked: boolean) => {
    if (checked && !selectedFieldKeys.has(field.key) && conditionCount >= 25) {
      setErrors(["A filter can contain at most 25 conditions. Remove a condition before adding another."]);
      return;
    }
    setErrors([]);
    setDraft((current) => {
      if (!checked) return withCorrectVersion(removeFieldFromGroup(current, field.key) as CrmFilterConfig);
      if (collectFieldKeys(current).has(field.key)) return current;
      return withCorrectVersion({
        ...current,
        conditions: [
          ...current.conditions,
          {
            id: makeId("crm-filter"),
            field: field.key,
            operator: getDefaultOperatorForField(field),
            value: undefined,
          },
        ],
      });
    });
  };

  const updateRootCondition = (index: number, nextCondition: CrmFilterConfig["conditions"][number]) => {
    setDraft((current) => ({
      ...current,
      conditions: current.conditions.map((condition, conditionIndex) => conditionIndex === index ? nextCondition : condition),
    }));
  };

  const addGroup = () => {
    if (countFilterGroups(draft) >= 8) {
      setErrors(["A filter can contain at most eight nested groups."]);
      return;
    }
    setErrors([]);
    setDraft((current) => withCorrectVersion({
      ...current,
      groups: [...(current.groups ?? []), { id: makeId("crm-group"), match: "all", conditions: [], groups: [] }],
    }));
  };

  const applyFilters = () => {
    const result = validateFilterConfig(draft, definition.fields);
    if ("errors" in result) {
      setErrors(result.errors);
      return;
    }
    onApply(draft);
    setErrors([]);
    setMobileOpen(false);
  };

  const clearAll = () => {
    const empty = createEmptyFilterConfig();
    setDraft(empty);
    setErrors([]);
    onApply(empty);
    setMobileOpen(false);
  };

  const resetDraft = () => {
    setDraft(value);
    setErrors([]);
  };

  const panel = (
    <div className="rounded-lg border border-border bg-card shadow-sm xl:flex xl:max-h-[calc(100vh-2rem)] xl:flex-col">
      <div className="border-b border-border px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Filter {definition.label} by</h2>
            <p className="mt-1 text-xs text-muted-foreground">Choose fields to narrow your records.</p>
          </div>
          <Badge variant={appliedCount > 0 ? "default" : "outline"}>{appliedCount} active</Badge>
        </div>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={fieldSearch}
            onChange={(event) => setFieldSearch(event.target.value)}
            placeholder="Search filters"
            aria-label={`Search ${definition.label.toLowerCase()} filters`}
            className="h-9 pl-8"
          />
        </div>
      </div>

      <div className="max-h-[42vh] overflow-y-auto border-b border-border p-3 xl:min-h-0 xl:max-h-none xl:flex-1">
        <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Filter categories</p>
        <div className="space-y-2">
          {visibleCategories.map((category, index) => {
            const expanded = expandedGroups[category.name] ?? index === 0;
            const selectedCount = category.fields.filter((field) => selectedFieldKeys.has(field.key)).length;
            return (
              <section key={category.name} className="overflow-hidden rounded-md border border-border/80">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 bg-muted/30 px-3 py-2.5 text-left hover:bg-muted/60"
                  onClick={() => setExpandedGroups((current) => ({ ...current, [category.name]: !expanded }))}
                  aria-expanded={expanded}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "" : "-rotate-90"}`} />
                    <span className="truncate text-xs font-semibold">{category.name}</span>
                  </span>
                  <Badge variant="secondary" className="h-5 min-w-5 justify-center px-1.5 text-[10px]">{selectedCount}/{category.fields.length}</Badge>
                </button>
                {expanded && (
                  <div className="space-y-1 p-2">
                    {category.fields.map((field) => (
                      <label key={field.key} className="flex cursor-pointer items-start gap-2 rounded px-2 py-2 text-xs hover:bg-muted/50">
                        <Checkbox
                          checked={selectedFieldKeys.has(field.key)}
                          onCheckedChange={(checked) => toggleField(field, Boolean(checked))}
                          aria-label={`Filter by ${field.label}`}
                          className="mt-0.5"
                        />
                        <span className="min-w-0 flex-1 leading-5">{field.label}</span>
                      </label>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
          {visibleCategories.length === 0 && (
            <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">No filter fields match your search.</p>
          )}
        </div>
      </div>

      <div className="space-y-3 p-3 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold">Selected filters</p>
            <p className="text-[11px] text-muted-foreground">{conditionCount} {conditionCount === 1 ? "condition" : "conditions"}</p>
          </div>
          <Select value={draft.match} onValueChange={(match) => setDraft((current) => ({ ...current, match: match as "all" | "any" }))}>
            <SelectTrigger className="h-8 w-[132px] text-xs" aria-label="Match filter conditions">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Match ALL</SelectItem>
              <SelectItem value="any">Match ANY</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {draft.conditions.length === 0 && (draft.groups?.length ?? 0) === 0 && (
          <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">Select a field above to add your first filter.</p>
        )}

        <div className="space-y-2">
          {draft.conditions.map((condition, index) => (
            <CrmFilterConditionRow
              key={condition.id ?? `${condition.field}-${index}`}
              condition={condition}
              fields={definition.fields}
              dynamicOptions={dynamicOptions}
              compact
              error={validateCondition(condition, definition.fields)}
              onChange={(next) => updateRootCondition(index, next)}
              onRemove={() => {
                const field = definition.fields.find((item) => item.key === condition.field);
                if (field) toggleField(field, false);
              }}
            />
          ))}
        </div>

        {(draft.groups ?? []).map((group, index) => (
          <CrmFilterGroupEditor
            key={group.id ?? `nested-filter-${index}`}
            group={group}
            fields={definition.fields}
            dynamicOptions={dynamicOptions}
            depth={1}
            groupCount={countFilterGroups(draft)}
            compact
            onChange={(next) => setDraft((current) => withCorrectVersion({
              ...current,
              groups: (current.groups ?? []).map((item, itemIndex) => itemIndex === index ? next : item),
            }))}
            onRemove={() => setDraft((current) => withCorrectVersion({
              ...current,
              groups: (current.groups ?? []).filter((_item, itemIndex) => itemIndex !== index),
            }))}
          />
        ))}

        <Button type="button" variant="outline" size="sm" className="w-full" onClick={addGroup} disabled={countFilterGroups(draft) >= 8}>
          Add nested filter group
        </Button>

        {(!validation.valid || errors.length > 0) && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive">
            {errors[0] ?? ("errors" in validation ? validation.errors[0] : "")}
          </div>
        )}

        <div className="flex items-center gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" size="sm" className="flex-1" onClick={clearAll}>Clear all</Button>
          <Button type="button" variant="outline" size="sm" className="flex-1" onClick={resetDraft}>Reset</Button>
        </div>
        <Button type="button" className="w-full" size="sm" onClick={applyFilters} disabled={!canApply}>
          Apply filters
        </Button>
      </div>
    </div>
  );

  return (
    <aside className="min-w-0 xl:sticky xl:top-4 xl:self-start">
      <div className="mb-2 xl:hidden">
        <Button type="button" variant="outline" size="sm" className="w-full justify-between" onClick={() => setMobileOpen((open) => !open)} aria-expanded={mobileOpen}>
          <span className="inline-flex items-center gap-2"><Filter className="h-4 w-4" />Filters <Badge variant="secondary">{appliedCount}</Badge></span>
          <ChevronDown className={`h-4 w-4 transition-transform ${mobileOpen ? "rotate-180" : ""}`} />
        </Button>
      </div>
      <div className={mobileOpen ? "block" : "hidden xl:block"}>{panel}</div>
    </aside>
  );
}
