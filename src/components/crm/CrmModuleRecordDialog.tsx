import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CrmCustomFieldInputs } from "@/components/crm/CrmCustomFieldInputs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useSaveCrmModuleRecord } from "@/hooks/useCrmCustomModules";
import { changedValues, draftFromValues, validateDraft, type CrmRecordField } from "@/lib/crm/customFields";
import { singularOf, type CrmCustomModule, type CrmModuleRecord } from "@/lib/crm/customModules";

/** Adds or edits one record. Mount it only while it is open. */
export function CrmModuleRecordDialog({ module, fields, record, onClose, onSaved }: {
  module: CrmCustomModule;
  fields: CrmRecordField[];
  record: CrmModuleRecord | null;
  onClose: () => void;
  onSaved?: (recordId: string) => void;
}) {
  const save = useSaveCrmModuleRecord(module.module_key);
  const canCustomize = Boolean(useCrmAccess().data?.canCustomize);
  const singular = singularOf(module);
  // Kept from when the form opened, so a refresh behind it never replaces what someone typed.
  const [before] = useState(() => ({ title: String(record?.values.title ?? ""), draft: draftFromValues(fields, record?.values ?? {}) }));
  const [title, setTitle] = useState(before.title);
  const [draft, setDraft] = useState(before.draft);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = !title.trim() ? `Enter a name for this ${singular.toLowerCase()}.` : validateDraft(fields, draft);
    setProblem(next);
    if (next) return;
    const values = { ...(title.trim() !== before.title ? { title: title.trim() } : {}), ...changedValues(fields, before.draft, draft) };
    if (Object.keys(values).length === 0) return onClose();
    try {
      const id = await save.mutateAsync({ id: record?.id, values });
      toast.success(record ? `${singular} updated` : `${singular} added`);
      onClose();
      onSaved?.(id);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "It could not be saved.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{record ? `Edit ${singular.toLowerCase()}` : `New ${singular.toLowerCase()}`}</DialogTitle>
          <DialogDescription>{record ? "Changes are saved for everyone who can see this record." : `It will be added to ${module.label} with you as the owner.`}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-module-record-title">{singular} name<span aria-hidden="true"> *</span></Label>
            <Input id="crm-module-record-title" autoFocus aria-required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <CrmCustomFieldInputs isWholeForm fields={fields} draft={draft} isLoading={false} isError={false} onRetry={() => undefined} onChange={(key, value) => setDraft((current) => ({ ...current, [key]: value }))} />
          {fields.length === 0 && canCustomize && (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">This module only has a name so far. <Link className="text-primary hover:underline" to={`/app/crm/setup?section=modules&panel=fields&module=${module.module_key}`}>Add fields</Link> such as a date, a status or an amount.</p>
          )}
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}{record ? "Save changes" : `Add ${singular.toLowerCase()}`}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
