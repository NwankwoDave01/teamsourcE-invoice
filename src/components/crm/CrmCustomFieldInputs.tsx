import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CrmCustomFieldDraft, CrmRecordField } from "@/lib/crm/customFields";

const EMPTY = "__empty__";

export function CrmCustomFieldInputs({ fields, draft, isLoading, isError, onRetry, onChange, isWholeForm = false }: {
  fields: CrmRecordField[];
  draft: CrmCustomFieldDraft;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onChange: (key: string, value: string) => void;
  /** These fields are the form itself, not extra details below other ones. */
  isWholeForm?: boolean;
}) {
  if (isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
        <span>Your company’s own fields couldn’t be loaded. You can still save the rest.</span>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  if (isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading more details</p>;
  if (fields.length === 0) return null;
  return (
    <fieldset className={isWholeForm ? undefined : "border-t pt-4"}>
      <legend className={isWholeForm ? "sr-only" : "float-left mb-3 w-full text-sm font-semibold"}>{isWholeForm ? "Details" : "More details"}</legend>
      <div className="clear-both grid gap-4 sm:grid-cols-2">
        {fields.map((field) => {
          const id = `crm-custom-${field.field_key}`;
          const value = draft[field.field_key] ?? "";
          const choices = field.field_type === "boolean"
            ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }]
            : field.options.map((option) => ({ value: option, label: option }));
          return (
            <div key={field.id} className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={id}>{field.label}{field.is_required && field.can_write && <span aria-hidden="true"> *</span>}</Label>
              {field.field_type === "select" || field.field_type === "boolean" ? (
                <Select value={value || EMPTY} onValueChange={(next) => onChange(field.field_key, next === EMPTY ? "" : next)} disabled={!field.can_write}>
                  <SelectTrigger id={id} aria-required={field.is_required}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={EMPTY}>Not set</SelectItem>
                    {choices.map((choice) => <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id={id}
                  type={field.field_type === "text" ? "text" : field.field_type}
                  step={field.field_type === "number" ? "any" : undefined}
                  maxLength={field.field_type === "text" ? 5000 : undefined}
                  aria-required={field.is_required}
                  disabled={!field.can_write}
                  value={value}
                  onChange={(event) => onChange(field.field_key, event.target.value)}
                />
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
