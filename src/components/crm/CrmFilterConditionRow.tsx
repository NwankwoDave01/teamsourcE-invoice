import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  getDefaultOperatorForField,
  getOperatorsForField,
  type CrmFieldDefinition,
  type CrmFilterCondition,
  type CrmFilterOperator,
  type CrmSelectOption,
} from "@/lib/crm/filterEngine";

interface CrmFilterConditionRowProps {
  condition: CrmFilterCondition;
  fields: CrmFieldDefinition[];
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  error?: string | null;
  onChange: (next: CrmFilterCondition) => void;
  onRemove: () => void;
}

export function CrmFilterConditionRow({
  condition,
  fields,
  dynamicOptions,
  error,
  onChange,
  onRemove,
}: CrmFilterConditionRowProps) {
  const field = fields.find((f) => f.key === condition.field) ?? fields[0];
  const operators = getOperatorsForField(field);
  const currentOpMeta = operators.find((o) => o.value === condition.operator) ?? operators[0];
  const options: CrmSelectOption[] =
    field.optionsSource && field.optionsSource !== "static"
      ? dynamicOptions?.[field.optionsSource] ?? []
      : field.options ?? [];

  const handleFieldChange = (newFieldKey: string) => {
    const nextField = fields.find((f) => f.key === newFieldKey);
    if (!nextField) return;
    onChange({
      ...condition,
      field: nextField.key,
      operator: getDefaultOperatorForField(nextField),
      value: undefined,
    });
  };

  const handleOperatorChange = (newOp: string) => {
    const op = newOp as CrmFilterOperator;
    const nextMeta = operators.find((o) => o.value === op);
    let nextValue = condition.value;
    if (!nextMeta?.needsValue) {
      nextValue = undefined;
    } else if (op === "between") {
      nextValue = { from: "", to: "" };
    } else if (op === "is_any_of" || op === "is_none_of") {
      nextValue = Array.isArray(condition.value) ? condition.value : [];
    } else if (Array.isArray(condition.value) || (condition.value && typeof condition.value === "object")) {
      nextValue = "";
    }
    onChange({ ...condition, operator: op, value: nextValue });
  };

  const renderValueControl = () => {
    if (!currentOpMeta?.needsValue) {
      return (
        <div className="flex h-9 items-center rounded-md border border-dashed border-border bg-muted/30 px-3 text-xs text-muted-foreground">
          No value required
        </div>
      );
    }

    if (field.type === "text") {
      return (
        <Input
          aria-label={`${field.label} value`}
          value={typeof condition.value === "string" ? condition.value : ""}
          onChange={(e) => onChange({ ...condition, value: e.target.value })}
          placeholder={`Enter ${field.label.toLowerCase()}...`}
          className="h-9"
        />
      );
    }

    if (field.type === "number") {
      if (condition.operator === "between") {
        const range = (condition.value && typeof condition.value === "object" && !Array.isArray(condition.value)
          ? condition.value
          : { from: "", to: "" }) as { from?: string | number; to?: string | number };
        return (
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              aria-label={`${field.label} minimum`}
              value={range.from ?? ""}
              onChange={(e) => onChange({ ...condition, value: { ...range, from: e.target.value } })}
              placeholder="Min"
              className="h-9"
            />
            <Input
              type="number"
              aria-label={`${field.label} maximum`}
              value={range.to ?? ""}
              onChange={(e) => onChange({ ...condition, value: { ...range, to: e.target.value } })}
              placeholder="Max"
              className="h-9"
            />
          </div>
        );
      }
      return (
        <Input
          type="number"
          aria-label={`${field.label} value`}
          value={condition.value !== undefined && condition.value !== null ? String(condition.value) : ""}
          onChange={(e) => onChange({ ...condition, value: e.target.value })}
          placeholder="0"
          className="h-9"
        />
      );
    }

    if (field.type === "date") {
      if (condition.operator === "between") {
        const range = (condition.value && typeof condition.value === "object" && !Array.isArray(condition.value)
          ? condition.value
          : { from: "", to: "" }) as { from?: string; to?: string };
        return (
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              aria-label={`${field.label} start date`}
              value={range.from ?? ""}
              onChange={(e) => onChange({ ...condition, value: { ...range, from: e.target.value } })}
              className="h-9"
            />
            <Input
              type="date"
              aria-label={`${field.label} end date`}
              value={range.to ?? ""}
              onChange={(e) => onChange({ ...condition, value: { ...range, to: e.target.value } })}
              className="h-9"
            />
          </div>
        );
      }
      return (
        <Input
          type="date"
          aria-label={`${field.label} date`}
          value={typeof condition.value === "string" ? condition.value : ""}
          onChange={(e) => onChange({ ...condition, value: e.target.value })}
          className="h-9"
        />
      );
    }

    if (field.type === "select") {
      if (condition.operator === "is_any_of" || condition.operator === "is_none_of") {
        const selected = Array.isArray(condition.value) ? (condition.value as string[]) : [];
        return (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 w-full justify-start font-normal">
                {selected.length === 0
                  ? `Select ${field.label.toLowerCase()}...`
                  : `${selected.length} selected`}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="start">
              <div className="max-h-56 space-y-1 overflow-y-auto">
                {options.length === 0 ? (
                  <p className="px-2 py-1 text-xs text-muted-foreground">No options available.</p>
                ) : (
                  options.map((opt) => {
                    const checked = selected.includes(opt.value);
                    return (
                      <label
                        key={opt.value}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(isChecked) => {
                            const next = isChecked
                              ? [...selected, opt.value]
                              : selected.filter((v) => v !== opt.value);
                            onChange({ ...condition, value: next });
                          }}
                        />
                        <span className="truncate">{opt.label}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </PopoverContent>
          </Popover>
        );
      }

      return (
        <Select
          value={typeof condition.value === "string" ? condition.value : ""}
          onValueChange={(v) => onChange({ ...condition, value: v })}
        >
          <SelectTrigger className="h-9" aria-label={`${field.label} option`}>
            <SelectValue placeholder={`Select ${field.label.toLowerCase()}...`} />
          </SelectTrigger>
          <SelectContent>
            {options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }

    return null;
  };

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1.3fr_auto]">
        <Select value={field.key} onValueChange={handleFieldChange}>
          <SelectTrigger className="h-9" aria-label="Filter field">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {fields.map((f) => (
              <SelectItem key={f.key} value={f.key}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={currentOpMeta.value} onValueChange={handleOperatorChange}>
          <SelectTrigger className="h-9" aria-label="Filter operator">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {operators.map((op) => (
              <SelectItem key={op.value} value={op.value}>
                {op.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div>{renderValueControl()}</div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-muted-foreground hover:text-destructive"
          aria-label="Remove condition"
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
