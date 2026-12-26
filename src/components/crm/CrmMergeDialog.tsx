import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadError } from "@/components/shared/LoadError";
import { useCrmRecordFields } from "@/hooks/useCrmCustomFields";
import { useCrmMergeRecords, useMergeCrmRecords, type CrmMergeRecord } from "@/hooks/useCrmRecordCare";
import { formatFieldValue, type CrmCustomFieldValue } from "@/lib/crm/customFields";
import { differingFields, mergeFields, mergeValue, suggestChoices, type CrmMergeChoices, type CrmMergeField, type CrmMergeModule } from "@/lib/crm/mergeRecords";
import { cn } from "@/lib/utils";

/** Puts two to five copies side by side: pick the one to keep, then the best answer for each detail. */
export function CrmMergeDialog({ moduleKey, ids, ownerName, onClose, onMerged }: {
  moduleKey: CrmMergeModule;
  /** Empty while closed. */
  ids: string[];
  ownerName: (id: string | null) => string;
  onClose: () => void;
  onMerged: () => void;
}) {
  const open = ids.length > 0;
  const noun = moduleKey === "leads" ? "lead" : "contact";
  const recordsQuery = useCrmMergeRecords(moduleKey, ids);
  const fieldsQuery = useCrmRecordFields(moduleKey, open);
  const merge = useMergeCrmRecords(moduleKey);
  const [keepId, setKeepId] = useState("");
  const [choices, setChoices] = useState<CrmMergeChoices>({});

  const records = useMemo(() => [...(recordsQuery.data?.values() ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)), [recordsQuery.data]);
  const fields = useMemo(() => mergeFields(moduleKey, fieldsQuery.data?.fields ?? []), [moduleKey, fieldsQuery.data]);
  const differing = useMemo(() => differingFields(records, fields), [records, fields]);
  const same = fields.filter((field) => !differing.includes(field) && records[0] && mergeValue(records[0], field));

  // Opening the dialog, or refreshed records, start from a fresh suggestion.
  useEffect(() => {
    const first = records[0]?.id ?? "";
    setKeepId(first);
    setChoices(suggestChoices(records, fields, first));
  }, [records, fields]);

  const keep = (id: string) => { setKeepId(id); setChoices(suggestChoices(records, fields, id)); };
  const show = (record: CrmMergeRecord, field: CrmMergeField) => {
    const value = mergeValue(record, field);
    if (field.custom) return formatFieldValue(field.custom, record.values[field.custom.field_key] as CrmCustomFieldValue | undefined);
    if (field.key === "assigned_user_id") return ownerName(value || null);
    if (field.key === "follow_up_at" && value) return format(new Date(value), "MMM d, yyyy · h:mm a");
    return value;
  };
  const title = (record: CrmMergeRecord) => ("business_name" in record && record.business_name) || record.full_name;
  const run = () => merge.mutate({ keepId, mergeIds: records.filter((record) => record.id !== keepId).map((record) => record.id), choices }, {
    onSuccess: (count) => {
      toast.success(`${count + 1} ${noun}s merged into one`, { description: "The copies are in the Recycle Bin in Setup." });
      onClose();
      onMerged();
    },
    onError: (error) => toast.error("Nothing was merged", { description: error.message }),
  });

  const loading = recordsQuery.isLoading || fieldsQuery.isLoading;
  const failed = recordsQuery.isError || fieldsQuery.isError;
  const cell = "min-w-44 border-b border-border px-3 py-2 text-left align-top";
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !merge.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Merge {noun}s</DialogTitle>
          <DialogDescription>Choose the {noun} to keep, then the best answer for each detail. {moduleKey === "leads" ? "Notes, files and activities" : "Notes, files, activities and deals"} from every copy move to the one you keep.</DialogDescription>
        </DialogHeader>
        {loading ? <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading {noun}s</div>
          : failed ? <LoadError subject={`these ${noun}s`} onRetry={() => { void recordsQuery.refetch(); void fieldsQuery.refetch(); }} retrying={recordsQuery.isFetching} />
            : records.length < 2 ? <p className="p-6 text-sm text-muted-foreground">These {noun}s have already been merged or deleted.</p>
              : (
                <div className="relative min-h-0 flex-1 overflow-auto rounded-md border border-border">
                  <table className="w-full border-separate border-spacing-0 text-sm">
                    <thead>
                      <tr>
                        <th scope="col" className={cn(cell, "sticky left-0 top-0 z-20 min-w-28 bg-muted text-xs font-medium text-muted-foreground")}>Keep</th>
                        {records.map((record) => (
                          <th key={record.id} scope="col" className={cn(cell, "sticky top-0 z-10 bg-muted font-medium")}>
                            <label className="flex cursor-pointer items-start gap-2">
                              <input type="radio" name="crm-merge-keep" className="mt-1 accent-primary" checked={record.id === keepId} onChange={() => keep(record.id)} aria-label={`Keep ${title(record)}, created ${format(new Date(record.created_at), "MMM d, yyyy")}`} />
                              <span className="min-w-0">
                                <span className="block truncate">{title(record)}</span>
                                <span className="block text-xs font-normal text-muted-foreground">Created {format(new Date(record.created_at), "MMM d, yyyy")}</span>
                                {record.id === keepId && <Badge className="mt-1">Kept</Badge>}
                              </span>
                            </label>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {differing.map((field) => (
                        <tr key={field.key} role="radiogroup" aria-label={field.label}>
                          <th scope="row" className={cn(cell, "sticky left-0 z-10 min-w-28 bg-card font-medium")}>{field.label}</th>
                          {records.map((record) => {
                            const text = show(record, field);
                            const chosen = choices[field.key] === record.id;
                            return (
                              <td key={record.id} className={cn(cell, chosen && "bg-primary/5")}>
                                <label className="flex cursor-pointer items-start gap-2">
                                  <input type="radio" name={`crm-merge-${field.key}`} className="mt-1 accent-primary" checked={chosen} onChange={() => setChoices((current) => ({ ...current, [field.key]: record.id }))} aria-label={`${field.label}: ${text || "Empty"}`} />
                                  <span className={cn("line-clamp-4 min-w-0 break-words", !text && "text-muted-foreground")}>{text || "Empty"}</span>
                                </label>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                      {differing.length === 0 && <tr><td colSpan={records.length + 1} className="px-3 py-4 text-muted-foreground">Every detail is the same, so there is nothing to choose.</td></tr>}
                    </tbody>
                  </table>
                  {same.length > 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Already the same: {same.map((field) => field.label).join(", ")}.</p>}
                </div>
              )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={merge.isPending} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={loading || failed || records.length < 2 || !keepId || merge.isPending} onClick={run}>{merge.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Merge {records.length > 1 ? records.length : ""} {noun}s</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
