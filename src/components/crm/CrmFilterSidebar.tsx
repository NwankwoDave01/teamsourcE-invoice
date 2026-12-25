import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Filter, Search, Layers } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmFacetCounts } from "@/hooks/useCrmEnterprise";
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
  moduleKey: CrmModuleKey;
  value: CrmFilterConfig;
  onApply: (next: CrmFilterConfig) => void;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  activeSystemViewId?: string | null;
  onSelectSystemView?: (viewId: string, filters: CrmFilterConfig) => void;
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

const FACET_LABELS: Record<string, string> = {
  status: "Status",
  source: "Lead Source",
  is_active: "Active Status",
  is_primary: "Primary Contact",
  currency: "Currency",
  stage_id: "Pipeline Stage",
  activity_type: "Activity Type",
  completed: "Completion",
};

const SYSTEM_VIEW_COUNT_KEYS: Record<string, string> = {
  "std:leads:all": "all",
  "std:leads:mine": "mine",
  "std:leads:new": "new",
  "std:leads:recent": "recent",
  "std:leads:overdue-follow-ups": "overdue_follow_ups",
  "std:leads:no-activity": "no_activity",
  "std:leads:overdue-activity": "overdue_activity",
  "std:contacts:all": "all",
  "std:contacts:mine": "mine",
  "std:contacts:primary": "primary",
  "std:contacts:recent": "recent",
  "std:contacts:no-activity": "no_activity",
  "std:contacts:overdue-activity": "overdue_activity",
  "std:deals:all": "all",
  "std:deals:mine": "mine",
  "std:deals:recent": "recent",
  "std:deals:no-activity": "no_activity",
  "std:deals:overdue-activity": "overdue_activity",
  "std:deals:open-activity": "open_activity",
  "std:activities:all": "all",
  "std:activities:mine": "mine",
  "std:activities:open": "open",
  "std:activities:overdue": "overdue",
  "std:activities:my-open": "my_open",
  "std:activities:recent": "recent",
};

export function CrmFilterSidebar({
  moduleKey,
  value,
  onApply,
  dynamicOptions,
  activeSystemViewId,
  onSelectSystemView,
}: CrmFilterSidebarProps) {
  const { user } = useAuth();
  const definition = CRM_MODULE_REGISTRY[moduleKey];
  const facetCountsQuery = useCrmFacetCounts(moduleKey);
  const facetCounts = facetCountsQuery.data?.data ?? null;

  const [draft, setDraft] = useState<CrmFilterConfig>(value);
  const [fieldSearch, setFieldSearch] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [systemViewsOpen, setSystemViewsOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [localSystemViewId, setLocalSystemViewId] = useState<string | null>(definition.standardViews[0]?.id ?? null);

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
  const visibleSystemViews = definition.standardViews.filter(
    (sv) => !normalizedSearch || sv.name.toLowerCase().includes(normalizedSearch),
  );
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
  const currentSystemViewId = activeSystemViewId ?? localSystemViewId;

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

  const toggleQuickFacetValue = (fieldKey: string, facetVal: string, checked: boolean) => {
    const field = definition.fields.find((f) => f.key === fieldKey);
    if (!field) return;
    const typedValue: string | boolean =
      field.type === "boolean" ? facetVal === "true" : facetVal;

    setDraft((current) => {
      const existing = current.conditions.filter((c) => c.field === fieldKey);
      let nextConditions = current.conditions.filter((c) => c.field !== fieldKey);
      if (checked) {
        if (field.type === "boolean") {
          nextConditions = [
            ...nextConditions,
            { id: makeId("facet"), field: fieldKey, operator: typedValue ? "is_true" : "is_false" },
          ];
        } else {
          const prevValues = existing.flatMap((c) => {
            if (c.operator === "is_any_of" && Array.isArray(c.value)) return c.value.map(String);
            if (c.operator === "is" && c.value !== undefined) return [String(c.value)];
            return [];
          });
          const merged = Array.from(new Set([...prevValues, String(typedValue)]));
          nextConditions = [
            ...nextConditions,
            merged.length === 1
              ? { id: makeId("facet"), field: fieldKey, operator: "is", value: merged[0] }
              : { id: makeId("facet"), field: fieldKey, operator: "is_any_of", value: merged },
          ];
        }
      } else if (field.type !== "boolean") {
        const remaining = existing
          .flatMap((c) => {
            if (c.operator === "is_any_of" && Array.isArray(c.value)) return c.value.map(String);
            if (c.operator === "is" && c.value !== undefined) return [String(c.value)];
            return [];
          })
          .filter((v) => v !== String(typedValue));
        if (remaining.length === 1) {
          nextConditions.push({ id: makeId("facet"), field: fieldKey, operator: "is", value: remaining[0] });
        } else if (remaining.length > 1) {
          nextConditions.push({ id: makeId("facet"), field: fieldKey, operator: "is_any_of", value: remaining });
        }
      }
      const next = withCorrectVersion({ ...current, conditions: nextConditions });
      onApply(next);
      return next;
    });
  };

  const isFacetValueChecked = (fieldKey: string, facetVal: string): boolean => {
    const field = definition.fields.find((f) => f.key === fieldKey);
    if (!field) return false;
    return draft.conditions.some((c) => {
      if (c.field !== fieldKey) return false;
      if (field.type === "boolean") {
        return (facetVal === "true" && c.operator === "is_true") || (facetVal === "false" && c.operator === "is_false");
      }
      if (c.operator === "is") return String(c.value ?? "") === facetVal;
      if (c.operator === "is_any_of" && Array.isArray(c.value)) return c.value.map(String).includes(facetVal);
      return false;
    });
  };

  const resolveFacetOptionLabel = (fieldKey: string, facetVal: string): string => {
    if (facetVal === "true") return "Yes";
    if (facetVal === "false") return "No";
    const field = definition.fields.find((f) => f.key === fieldKey);
    const fromStatic = field?.options?.find((o) => o.value === facetVal)?.label;
    if (fromStatic) return fromStatic;
    const fromDyn = dynamicOptions?.[field?.optionsSource ?? ""]?.find((o) => o.value === facetVal)?.label;
    if (fromDyn) return fromDyn;
    return facetVal;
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
    setLocalSystemViewId(null);
    onApply(draft);
    setErrors([]);
    setMobileOpen(false);
  };

  const clearAll = () => {
    const empty = createEmptyFilterConfig();
    setDraft(empty);
    setLocalSystemViewId(definition.standardViews[0]?.id ?? null);
    setErrors([]);
    onApply(empty);
    setMobileOpen(false);
  };

  const resetDraft = () => {
    setDraft(value);
    setErrors([]);
  };

  const handleSelectSystemView = (viewId: string) => {
    const view = definition.standardViews.find((v) => v.id === viewId);
    if (!view) return;
    const built = view.buildFilters(user?.id ?? null);
    setLocalSystemViewId(viewId);
    setDraft(built);
    setErrors([]);
    if (onSelectSystemView) onSelectSystemView(viewId, built);
    else onApply(built);
    setMobileOpen(false);
  };

  const facetEntries = useMemo(() => {
    if (!facetCounts?.facets) return [];
    return Object.entries(facetCounts.facets)
      .filter(([key, map]) => {
        if (key === "completed" && moduleKey !== "activities") return false;
        return map && Object.keys(map).length > 0;
      })
      .map(([key, map]) => ({
        key,
        label: FACET_LABELS[key] ?? key,
        values: Object.entries(map).filter(([val]) => {
          if (!normalizedSearch) return true;
          const label = resolveFacetOptionLabel(key, val).toLowerCase();
          return label.includes(normalizedSearch) || (FACET_LABELS[key] ?? key).toLowerCase().includes(normalizedSearch);
        }),
      }))
      .filter((entry) => entry.values.length > 0);
  }, [facetCounts, moduleKey, normalizedSearch, dynamicOptions]);

  const panel = (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm lg:max-h-[calc(100vh-5.5rem)]">
      {/* Header + Search */}
      <div className="shrink-0 border-b border-border px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">Filters</h2>
            <p className="truncate text-[11px] text-muted-foreground">Filter {definition.label.toLowerCase()} by view or field.</p>
          </div>
          <Badge variant={appliedCount > 0 ? "default" : "outline"} className="shrink-0 text-[10px]">
            {appliedCount} active
          </Badge>
        </div>
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={fieldSearch}
            onChange={(event) => setFieldSearch(event.target.value)}
            placeholder="Search filters…"
            aria-label={`Search ${definition.label.toLowerCase()} filters`}
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {/* System Views */}
        {visibleSystemViews.length > 0 && (
          <section className="space-y-1">
            <button
              type="button"
              className="flex w-full items-center justify-between px-1 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground"
              onClick={() => setSystemViewsOpen((o) => !o)}
              aria-expanded={systemViewsOpen}
            >
              <span className="inline-flex items-center gap-1.5">
                <Layers className="h-3 w-3" />
                System Views
              </span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${systemViewsOpen ? "" : "-rotate-90"}`} />
            </button>
            {systemViewsOpen && (
              <div className="space-y-0.5">
                {visibleSystemViews.map((view) => {
                  const isActive = currentSystemViewId === view.id;
                  const countKey = SYSTEM_VIEW_COUNT_KEYS[view.id];
                  const liveCount = countKey && facetCounts?.system_views ? facetCounts.system_views[countKey] : undefined;
                  return (
                    <button
                      key={view.id}
                      type="button"
                      onClick={() => handleSelectSystemView(view.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                        isActive
                          ? "bg-primary/10 font-medium text-primary"
                          : "text-foreground/85 hover:bg-muted/70"
                      }`}
                    >
                      <span className="truncate">{view.name}</span>
                      {typeof liveCount === "number" && (
                        <span className={`shrink-0 tabular-nums text-[11px] ${isActive ? "font-semibold text-primary" : "text-muted-foreground"}`}>
                          {liveCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Quick Checkbox Facets with Live Counts */}
        {facetEntries.length > 0 && (
          <section className="space-y-2 border-t border-border pt-3">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Filter by</p>
            {facetEntries.map((facet) => {
              const expanded = expandedGroups[`facet:${facet.key}`] ?? true;
              return (
                <div key={facet.key} className="space-y-1">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between rounded px-1 py-1 text-xs font-medium text-foreground hover:bg-muted/50"
                    onClick={() => setExpandedGroups((c) => ({ ...c, [`facet:${facet.key}`]: !expanded }))}
                    aria-expanded={expanded}
                  >
                    <span>{facet.label}</span>
                    <ChevronDown className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${expanded ? "" : "-rotate-90"}`} />
                  </button>
                  {expanded && (
                    <div className="space-y-0.5 pl-1">
                      {facet.values.slice(0, 12).map(([val, cnt]) => {
                        const checked = isFacetValueChecked(facet.key, val);
                        return (
                          <label
                            key={val}
                            className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted/50"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(next) => toggleQuickFacetValue(facet.key, val, Boolean(next))}
                                aria-label={`${facet.label}: ${resolveFacetOptionLabel(facet.key, val)}`}
                              />
                              <span className="truncate text-foreground/90">{resolveFacetOptionLabel(facet.key, val)}</span>
                            </span>
                            <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">({cnt})</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* Filter Categories (Advanced Field Selector) */}
        <section className="space-y-2 border-t border-border pt-3">
          <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Filter categories</p>
          <div className="space-y-1.5">
            {visibleCategories.map((category, index) => {
              const expanded = expandedGroups[category.name] ?? (!facetEntries.length && index === 0);
              const selectedCount = category.fields.filter((field) => selectedFieldKeys.has(field.key)).length;
              return (
                <section key={category.name} className="overflow-hidden rounded-md border border-border/80">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 bg-muted/30 px-2.5 py-2 text-left hover:bg-muted/60"
                    onClick={() => setExpandedGroups((current) => ({ ...current, [category.name]: !expanded }))}
                    aria-expanded={expanded}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${expanded ? "" : "-rotate-90"}`} />
                      <span className="truncate text-xs font-semibold">{category.name}</span>
                    </span>
                    <Badge variant="secondary" className="h-4 min-w-4 justify-center px-1 text-[10px]">{selectedCount}/{category.fields.length}</Badge>
                  </button>
                  {expanded && (
                    <div className="space-y-0.5 p-1.5">
                      {category.fields.map((field) => (
                        <label key={field.key} className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1.5 text-xs hover:bg-muted/50">
                          <Checkbox
                            checked={selectedFieldKeys.has(field.key)}
                            onCheckedChange={(checked) => toggleField(field, Boolean(checked))}
                            aria-label={`Filter by ${field.label}`}
                            className="mt-0.5"
                          />
                          <span className="min-w-0 flex-1 leading-4">{field.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
            {visibleCategories.length === 0 && (
              <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">No filter fields match your search.</p>
            )}
          </div>
        </section>

        {/* Active / Nested AND-OR Builder */}
        <section className="space-y-2.5 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold">Selected filters</p>
              <p className="text-[11px] text-muted-foreground">{conditionCount} {conditionCount === 1 ? "condition" : "conditions"}</p>
            </div>
            <Select value={draft.match} onValueChange={(match) => setDraft((current) => ({ ...current, match: match as "all" | "any" }))}>
              <SelectTrigger className="h-7 w-[116px] text-xs" aria-label="Match filter conditions">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Match ALL</SelectItem>
                <SelectItem value="any">Match ANY</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {draft.conditions.length === 0 && (draft.groups?.length ?? 0) === 0 && (
            <p className="rounded-md border border-dashed px-2.5 py-3 text-center text-[11px] text-muted-foreground">
              Select a checkbox above to filter records.
            </p>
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

          <Button type="button" variant="outline" size="sm" className="h-8 w-full text-xs" onClick={addGroup} disabled={countFilterGroups(draft) >= 8}>
            Add nested group (AND/OR)
          </Button>

          {(!validation.valid || errors.length > 0) && (
            <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
              {errors[0] ?? ("errors" in validation ? validation.errors[0] : "")}
            </div>
          )}
        </section>
      </div>

      {/* Sticky Footer Apply / Clear */}
      <div className="shrink-0 space-y-1.5 border-t border-border bg-card p-3">
        <div className="flex items-center gap-2">
          <Button type="button" className="flex-1" size="sm" onClick={applyFilters} disabled={!canApply}>
            Apply
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={clearAll}>
            Clear
          </Button>
        </div>
        {JSON.stringify(draft) !== JSON.stringify(value) && (
          <Button type="button" variant="ghost" size="sm" className="h-6 w-full text-[11px] text-muted-foreground" onClick={resetDraft}>
            Revert unsaved changes
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start" aria-label={`${definition.label} filter sidebar`}>
      <div className="mb-2 lg:hidden">
        <Button type="button" variant="outline" size="sm" className="w-full justify-between" onClick={() => setMobileOpen((open) => !open)} aria-expanded={mobileOpen}>
          <span className="inline-flex items-center gap-2"><Filter className="h-4 w-4" />Filters <Badge variant="secondary">{appliedCount}</Badge></span>
          <ChevronDown className={`h-4 w-4 transition-transform ${mobileOpen ? "rotate-180" : ""}`} />
        </Button>
      </div>
      <div className={mobileOpen ? "block" : "hidden lg:block"}>{panel}</div>
    </aside>
  );
}
