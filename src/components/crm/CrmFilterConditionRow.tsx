import { useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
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
  compact?: boolean;
  onChange: (next: CrmFilterCondition) => void;
  onRemove: () => void;
}

export function CrmFilterConditionRow({ condition, fields, dynamicOptions, error, compact = false, onChange, onRemove }: CrmFilterConditionRowProps) {
  const field = fields.find((f) => f.key === condition.field) ?? fields[0];
  const [fieldPickerOpen, setFieldPickerOpen] = useState(false);
  const [fieldSearch, setFieldSearch] = useState("");
  const filteredFields = fields.filter((item) => item.label.toLowerCase().includes(fieldSearch.trim().toLowerCase()) || (item.group ?? "Record details").toLowerCase().includes(fieldSearch.trim().toLowerCase()));
  const operators = getOperatorsForField(field);
  const currentOpMeta = operators.find((o) => o.value === condition.operator) ?? operators[0];
  const options: CrmSelectOption[] = field.optionsSource && field.optionsSource !== "static"
    ? dynamicOptions?.[field.optionsSource] ?? []
    : field.options ?? [];

  const handleFieldChange = (newFieldKey: string) => {
    const nextField = fields.find((f) => f.key === newFieldKey);
    if (!nextField) return;
    onChange({ ...condition, field: nextField.key, operator: getDefaultOperatorForField(nextField), value: undefined });
  };

  const handleOperatorChange = (newOp: string) => {
    const op = newOp as CrmFilterOperator;
    const nextMeta = operators.find((o) => o.value === op);
    let nextValue = condition.value;
    if (!nextMeta?.needsValue) nextValue = undefined;
    else if (op === "between") nextValue = { from: "", to: "" };
    else if (op === "is_any_of" || op === "is_none_of") nextValue = Array.isArray(condition.value) ? condition.value : [];
    else if (Array.isArray(condition.value) || (condition.value && typeof condition.value === "object")) nextValue = "";
    onChange({ ...condition, operator: op, value: nextValue });
  };

  const renderValueControl = () => {
    if (!currentOpMeta?.needsValue) {
      return <div className="flex h-9 items-center rounded-md border border-dashed border-border bg-muted/30 px-3 text-xs text-muted-foreground">No value required</div>;
    }

    if (field.type === "text") {
      return <Input aria-label={`${field.label} value`} value={typeof condition.value === "string" ? condition.value : ""} onChange={(e) => onChange({ ...condition, value: e.target.value })} placeholder={`Enter ${field.label.toLowerCase()}...`} className="h-9" />;
    }

    if (field.type === "number") {
      if (condition.operator === "between") {
        const range = (condition.value && typeof condition.value === "object" && !Array.isArray(condition.value) ? condition.value : { from: "", to: "" }) as { from?: string | number; to?: string | number };
        return <div className="grid grid-cols-2 gap-2"><Input type="number" aria-label={`${field.label} minimum`} value={range.from ?? ""} onChange={(e) => onChange({ ...condition, value: { ...range, from: e.target.value } })} placeholder="Min" className="h-9" /><Input type="number" aria-label={`${field.label} maximum`} value={range.to ?? ""} onChange={(e) => onChange({ ...condition, value: { ...range, to: e.target.value } })} placeholder="Max" className="h-9" /></div>;
      }
      return <Input type="number" aria-label={`${field.label} value`} value={condition.value !== undefined && condition.value !== null ? String(condition.value) : ""} onChange={(e) => onChange({ ...condition, value: e.target.value })} placeholder="0" className="h-9" />;
    }

    if (field.type === "date") {
      if (condition.operator === "between") {
        const range = (condition.value && typeof condition.value === "object" && !Array.isArray(condition.value) ? condition.value : { from: "", to: "" }) as { from?: string; to?: string };
        return <div className="grid grid-cols-2 gap-2"><Input type="date" aria-label={`${field.label} start date`} value={range.from ?? ""} onChange={(e) => onChange({ ...condition, value: { ...range, from: e.target.value } })} className="h-9" /><Input type="date" aria-label={`${field.label} end date`} value={range.to ?? ""} onChange={(e) => onChange({ ...condition, value: { ...range, to: e.target.value } })} className="h-9" /></div>;
      }
      return <Input type="date" aria-label={`${field.label} date`} value={typeof condition.value === "string" ? condition.value : ""} onChange={(e) => onChange({ ...condition, value: e.target.value })} className="h-9" />;
    }

    if (field.type === "select") {
      const lookupType = field.optionsSource === "customers" ? "customer"
        : field.optionsSource === "contacts" ? "contact"
          : field.optionsSource === "leads" ? "lead" : null;
      if (lookupType && condition.operator !== "is_any_of" && condition.operator !== "is_none_of") {
        return <CrmAsyncRecordSelect recordType={lookupType} value={typeof condition.value === "string" ? condition.value : ""} onValueChange={(value) => onChange({ ...condition, value })} placeholder={`Search ${field.label.toLowerCase()}...`} />;
      }
      if (lookupType && (condition.operator === "is_any_of" || condition.operator === "is_none_of")) {
        const selected = Array.isArray(condition.value) ? condition.value as string[] : [];
        const updateItem = (index: number, value: string) => {
          const next = [...selected];
          next[index] = value;
          onChange({ ...condition, value: next.filter(Boolean) });
        };
        return <div className="space-y-2">
          {selected.map((value, index) => <div key={`${index}-${value}`} className="flex items-center gap-1">
            <div className="min-w-0 flex-1"><CrmAsyncRecordSelect recordType={lookupType} value={value} onValueChange={(next) => {
              if (selected.some((item, itemIndex) => itemIndex !== index && item === next)) return;
              updateItem(index, next);
            }} placeholder={`Search ${field.label.toLowerCase()}...`} /></div>
            <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${field.label} filter value`} onClick={() => onChange({ ...condition, value: selected.filter((_, itemIndex) => itemIndex !== index) })}><X className="h-4 w-4" /></Button>
          </div>)}
          <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...condition, value: [...selected, ""] })} disabled={selected.includes("")}><Plus className="mr-1 h-3.5 w-3.5" />Add value</Button>
        </div>;
      }
      if (condition.operator === "is_any_of" || condition.operator === "is_none_of") {
        const selected = Array.isArray(condition.value) ? condition.value as string[] : [];
        return <Popover><PopoverTrigger asChild><Button variant="outline" size="sm" className="h-9 w-full justify-start font-normal">{selected.length === 0 ? `Select ${field.label.toLowerCase()}...` : `${selected.length} selected`}</Button></PopoverTrigger><PopoverContent className="w-64 p-2" align="start"><div className="max-h-56 space-y-1 overflow-y-auto">{options.length === 0 ? <p className="px-2 py-1 text-xs text-muted-foreground">No options available.</p> : options.map((opt) => {
          const checked = selected.includes(opt.value);
          return <label key={opt.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"><Checkbox checked={checked} onCheckedChange={(isChecked) => onChange({ ...condition, value: isChecked ? [...selected, opt.value] : selected.filter((v) => v !== opt.value) })} /><span className="truncate">{opt.label}</span></label>;
        })}</div></PopoverContent></Popover>;
      }
      return <Select value={typeof condition.value === "string" ? condition.value : ""} onValueChange={(value) => onChange({ ...condition, value })}><SelectTrigger className="h-9" aria-label={`${field.label} option`}><SelectValue placeholder={`Select ${field.label.toLowerCase()}...`} /></SelectTrigger><SelectContent>{options.map((opt) => <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>)}</SelectContent></Select>;
    }
    return null;
  };

  const operatorControl = (
    <Select value={currentOpMeta.value} onValueChange={handleOperatorChange}>
      <SelectTrigger className="h-9" aria-label="Filter operator"><SelectValue /></SelectTrigger>
      <SelectContent>{operators.map((op) => <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>)}</SelectContent>
    </Select>
  );
  const removeButton = (
    <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive" aria-label="Remove condition" onClick={onRemove}>
      <Trash2 className="h-4 w-4" />
    </Button>
  );

  return (
    <div className={compact ? "space-y-2 rounded-md border border-border/80 bg-background p-2" : "space-y-1"}>
      <div className={compact ? "flex items-center gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1.3fr_auto]"}>
        <div className="min-w-0 flex-1">
          <Popover open={fieldPickerOpen} onOpenChange={setFieldPickerOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" className="h-9 w-full justify-start truncate text-left font-normal" aria-label="Filter field">{field.label}</Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-2">
              <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input autoFocus value={fieldSearch} onChange={(event) => setFieldSearch(event.target.value)} placeholder="Search fields or categories" className="h-9 pl-8" /></div>
              <div className="mt-2 max-h-64 overflow-y-auto">{filteredFields.map((item) => <button key={item.key} type="button" className="flex w-full flex-col rounded-md px-2 py-2 text-left text-sm hover:bg-muted" onClick={() => { handleFieldChange(item.key); setFieldPickerOpen(false); setFieldSearch(""); }}><span>{item.label}</span>{item.group && <span className="text-xs text-muted-foreground">{item.group}</span>}</button>)}{filteredFields.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">No matching filter fields.</p>}</div>
            </PopoverContent>
          </Popover>
        </div>
        {compact && removeButton}
        {!compact && operatorControl}
        {!compact && <div className="min-w-0">{renderValueControl()}</div>}
        {!compact && removeButton}
      </div>
      {compact && <div className="grid grid-cols-1 gap-2">{operatorControl}<div className="min-w-0">{renderValueControl()}</div></div>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
