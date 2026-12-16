import { useEffect, useState } from "react";
import { Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  createEmptyFilterConfig,
  getDefaultOperatorForField,
  validateCondition,
  type CrmFieldDefinition,
  type CrmFilterConfig,
  type CrmFilterCondition,
  type CrmSelectOption,
} from "@/lib/crm/filterEngine";
import { CrmFilterConditionRow } from "./CrmFilterConditionRow";

interface CrmAdvancedFilterBuilderProps {
  open: boolean;
  fields: CrmFieldDefinition[];
  value: CrmFilterConfig;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  onApply: (next: CrmFilterConfig) => void;
  onClear: () => void;
  onClose: () => void;
}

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
  const [errors, setErrors] = useState<Record<number, string | null>>({});

  useEffect(() => {
    setDraft(value);
    setErrors({});
  }, [value, open]);

  if (!open) return null;

  const addCondition = () => {
    const firstField = fields[0];
    if (!firstField) return;
    const nextCond: CrmFilterCondition = {
      id: `cond-${Date.now()}-${draft.conditions.length}`,
      field: firstField.key,
      operator: getDefaultOperatorForField(firstField),
      value: undefined,
    };
    setDraft((prev) => ({ ...prev, conditions: [...prev.conditions, nextCond] }));
  };

  const updateCondition = (index: number, next: CrmFilterCondition) => {
    setDraft((prev) => ({
      ...prev,
      conditions: prev.conditions.map((c, idx) => (idx === index ? next : c)),
    }));
    setErrors((prev) => ({ ...prev, [index]: null }));
  };

  const removeCondition = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      conditions: prev.conditions.filter((_, idx) => idx !== index),
    }));
    setErrors({});
  };

  const handleApply = () => {
    const nextErrors: Record<number, string | null> = {};
    let hasError = false;
    draft.conditions.forEach((cond, idx) => {
      const err = validateCondition(cond, fields);
      if (err) {
        hasError = true;
        nextErrors[idx] = err;
      }
    });
    setErrors(nextErrors);
    if (hasError) return;
    onApply(draft);
    onClose();
  };

  const handleClear = () => {
    const empty = createEmptyFilterConfig();
    setDraft(empty);
    setErrors({});
    onClear();
  };

  return (
    <Card className="border-border bg-card p-4 shadow-elegant-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Match</span>
          <Select
            value={draft.match}
            onValueChange={(v) => setDraft((prev) => ({ ...prev, match: v as "all" | "any" }))}
          >
            <SelectTrigger className="h-8 w-44" aria-label="Condition match mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">ALL conditions (AND)</SelectItem>
              <SelectItem value="any">ANY conditions (OR)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={addCondition}>
          <Plus className="h-3.5 w-3.5" />
          Add condition
        </Button>
      </div>

      {draft.conditions.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          No conditions added yet. Click &ldquo;Add condition&rdquo; to filter records.
        </p>
      ) : (
        <div className="space-y-2.5">
          {draft.conditions.map((cond, idx) => (
            <CrmFilterConditionRow
              key={cond.id ?? idx}
              condition={cond}
              fields={fields}
              dynamicOptions={dynamicOptions}
              error={errors[idx]}
              onChange={(next) => updateCondition(idx, next)}
              onRemove={() => removeCondition(idx)}
            />
          ))}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={handleClear}>
          <RotateCcw className="h-3.5 w-3.5" />
          Clear filters
        </Button>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" onClick={handleApply}>
            Apply filters
          </Button>
        </div>
      </div>
    </Card>
  );
}
