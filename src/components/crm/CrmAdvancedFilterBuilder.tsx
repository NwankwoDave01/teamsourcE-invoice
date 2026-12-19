import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  countFilterGroups,
  createEmptyFilterConfig,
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

  useEffect(() => {
    setDraft(value);
    setErrors([]);
  }, [value, open]);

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

  return (
    <Card className="border-border bg-card p-4 shadow-elegant-sm">
      <div className="mb-3">
        <h3 className="text-sm font-semibold">Build an advanced filter</h3>
        <p className="mt-1 text-xs text-muted-foreground">Combine record fields and related account, contact, lead or deal information. Add nested groups when your rules need more than one level of AND/OR logic.</p>
      </div>
      <CrmFilterGroupEditor
        group={draft}
        fields={fields}
        dynamicOptions={dynamicOptions}
        depth={0}
        groupCount={countFilterGroups(draft)}
        onChange={(next) => setDraft(() => ({
          ...next,
          version: next.groups?.length ? 2 : 1,
        }))}
      />
      {errors.length > 0 && <div role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"><p className="font-medium">Review these filter rules:</p><ul className="mt-1 list-disc space-y-1 pl-4">{errors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul></div>}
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