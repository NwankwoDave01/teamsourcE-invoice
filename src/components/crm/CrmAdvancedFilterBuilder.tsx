import { useEffect, useMemo, useState } from "react";
import { Plus, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  countFilterConditions,
  countFilterGroups,
  createEmptyFilterConfig,
  getDefaultOperatorForField,
  validateFilterConfig,
  type CrmFieldDefinition,
  type CrmFilterConfig,
  type CrmSelectOption,
} from "@/lib/crm/filterEngine";
import { CrmFilterGroupEditor } from "./CrmFilterGroupEditor";

interface CrmAdvancedFilterBuilderProps {
  open: boolean;
  fields: CrmFieldDefinition[];
  value: CrmFilterConfig;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  onApply: (next: CrmFilterConfig) => void;
  onClear: () => void;
  onClose: () => void;
}

type FilterCategory = { name: string; fields: CrmFieldDefinition[] };

export function CrmAdvancedFilterBuilder({
  open,
  fields,
  value,
  dynamicOptions,
  onApply,
  onClear,
  onClose,
}: CrmAdvancedFilterBuilderProps) {
  const [draft, setDraft] = useState<CrmFilterConfig>(value);
  const [errors, setErrors] = useState<string[]>([]);
  const [categorySearch, setCategorySearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("Record details");

  const categories = useMemo<FilterCategory[]>(() => {
    const grouped = new Map<string, CrmFieldDefinition[]>();
    for (const field of fields) {
      const name = field.group?.trim() || "Record details";
      const current = grouped.get(name) ?? [];
      current.push(field);
      grouped.set(name, current);
    }
    return [...grouped.entries()]
      .map(([name, groupedFields]) => ({ name, fields: groupedFields }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [fields]);

  const search = categorySearch.trim().toLowerCase();
  const visibleCategories = useMemo(() => categories.filter((category) =>
    category.name.toLowerCase().includes(search)
    || category.fields.some((field) => field.label.toLowerCase().includes(search)),
  ), [categories, search]);
  const activeCategory = visibleCategories.find((category) => category.name === selectedCategory)
    ?? visibleCategories[0];
  const visibleFields = (activeCategory?.fields ?? []).filter((field) =>
    !search || field.label.toLowerCase().includes(search) || activeCategory?.name.toLowerCase().includes(search),
  );

  useEffect(() => {
    setDraft(value);
    setErrors([]);
  }, [value, open]);

  useEffect(() => {
    if (!visibleCategories.some((category) => category.name === selectedCategory)) {
      setSelectedCategory(visibleCategories[0]?.name ?? "Record details");
    }
  }, [selectedCategory, visibleCategories]);

  if (!open) return null;

  const handleApply = () => {
    const validation = validateFilterConfig(draft, fields);
    if (validation.valid === false) {
      setErrors(validation.errors);
      return;
    }
    onApply(draft);
    onClose();
  };

  const handleClear = () => {
    const empty = createEmptyFilterConfig();
    setDraft(empty);
    setErrors([]);
    onClear();
  };

  const addField = (field: CrmFieldDefinition) => {
    if (countFilterConditions(draft) >= 25) {
      setErrors(["A filter can contain at most 25 conditions. Remove a condition before adding another."]);
      return;
    }
    const conditionId = globalThis.crypto?.randomUUID?.()
      ?? `crm-filter-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    setDraft((current) => ({
      ...current,
      version: current.groups?.length ? 2 : 1,
      conditions: [...current.conditions, {
        id: conditionId,
        field: field.key,
        operator: getDefaultOperatorForField(field),
      }],
    }));
    setErrors([]);
  };

  return (
    <Card className="border-border bg-card p-4 shadow-elegant-sm">
      <div className="mb-3">
        <h3 className="text-sm font-semibold">Build an advanced filter</h3>
        <p className="mt-1 text-xs text-muted-foreground">Browse fields by category, search for a field, and combine conditions with nested ALL/ANY groups. Results remain limited by your CRM access.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="min-w-0 rounded-lg border border-border bg-muted/20 p-3">
          <label htmlFor="crm-filter-category-search" className="mb-2 block text-xs font-medium">Search filter categories</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input id="crm-filter-category-search" value={categorySearch} onChange={(event) => setCategorySearch(event.target.value)} placeholder="Search categories or fields" className="h-9 pl-8" />
          </div>
          <div className="mt-3 space-y-1" role="list" aria-label="Filter categories">
            {visibleCategories.map((category) => (
              <Button key={category.name} type="button" size="sm" variant={activeCategory?.name === category.name ? "secondary" : "ghost"} className="h-8 w-full justify-between px-2 text-left" onClick={() => setSelectedCategory(category.name)}>
                <span className="truncate">{category.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">{category.fields.length}</span>
              </Button>
            ))}
            {visibleCategories.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">No matching categories or fields.</p>}
          </div>
          {activeCategory && (
            <div className="mt-4 border-t border-border pt-3">
              <p className="mb-2 text-xs font-semibold">Add a field from {activeCategory.name}</p>
              <div className="max-h-64 space-y-1 overflow-y-auto">
                {visibleFields.map((field) => (
                  <button key={field.key} type="button" className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => addField(field)}>
                    <span className="min-w-0 truncate">{field.label}</span>
                    <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </button>
                ))}
                {visibleFields.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">No matching fields in this category.</p>}
              </div>
            </div>
          )}
        </aside>
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{countFilterConditions(draft)} conditions · {countFilterGroups(draft)} nested groups</p>
            <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => { setCategorySearch(""); setSelectedCategory("Record details"); }}>Browse fields</Button>
          </div>
          <CrmFilterGroupEditor
            group={draft}
            fields={fields}
            dynamicOptions={dynamicOptions}
            depth={0}
            groupCount={countFilterGroups(draft)}
            onChange={(next) => setDraft(() => ({ ...next, version: next.groups?.length ? 2 : 1 }))}
          />
          {errors.length > 0 && <div role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"><p className="font-medium">Review these filter rules:</p><ul className="mt-1 list-disc space-y-1 pl-4">{errors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul></div>}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={handleClear}><RotateCcw className="h-3.5 w-3.5" />Clear filters</Button>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" onClick={handleApply}>Apply filters</Button>
        </div>
      </div>
    </Card>
  );
}
