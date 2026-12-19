import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { CrmPipelineStageRequirement } from "@/lib/crm/pipelineExperience";
import { getMissingStageRequiredFields } from "@/lib/crm/pipelineExperience";

export function CrmStageTransitionDialog({
  pending,
  isPending,
  onOpenChange,
  onEditDeal,
  onConfirm,
}: {
  pending: { deal: CrmDealSearchRow; stage: CrmPipelineStage; requirements: CrmPipelineStageRequirement | null } | null;
  isPending: boolean;
  onOpenChange: (open: boolean) => void;
  onEditDeal: (deal: CrmDealSearchRow) => void;
  onConfirm: (reason: string, completedChecklistKeys: string[]) => void;
}) {
  const [reason, setReason] = useState("");
  const [completedKeys, setCompletedKeys] = useState<string[]>([]);
  const missingFields = useMemo(() => pending
    ? getMissingStageRequiredFields(pending.deal, pending.requirements?.required_fields ?? [])
    : [], [pending]);
  const checklistItems = pending?.requirements?.checklist_items ?? [];

  useEffect(() => {
    setReason("");
    setCompletedKeys([]);
  }, [pending?.deal.id, pending?.stage.id]);

  if (!pending) return null;

  const allChecklistComplete = checklistItems.every((item) => completedKeys.includes(item.key));
  const reasonValid = !pending.stage.is_lost || reason.trim().length >= 3;
  const canConfirm = missingFields.length === 0 && allChecklistComplete && reasonValid && !isPending;

  const toggleChecklist = (key: string, checked: boolean) => {
    setCompletedKeys((current) => checked
      ? current.includes(key) ? current : [...current, key]
      : current.filter((item) => item !== key));
  };

  return (
    <Dialog open={Boolean(pending)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Move deal to {pending.stage.name}</DialogTitle>
          <DialogDescription>{pending.deal.title}. Complete the stage requirements before confirming this transition.</DialogDescription>
        </DialogHeader>

        {(pending.requirements?.required_fields.length ?? 0) > 0 && <section className="space-y-2">
          <p className="text-sm font-medium">Required deal information</p>
          {missingFields.length === 0
            ? <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />All required deal fields are complete.</p>
            : <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="mb-2 flex items-center gap-2 text-sm font-medium"><AlertCircle className="h-4 w-4" />Complete these fields first:</p>
              <ul className="list-disc space-y-1 pl-5 text-sm">{missingFields.map((field) => <li key={field}>{field}</li>)}</ul>
              <Button size="sm" variant="outline" className="mt-3" onClick={() => onEditDeal(pending.deal)}>Edit deal</Button>
            </div>}
        </section>}

        {checklistItems.length > 0 && <section className="space-y-2">
          <p className="text-sm font-medium">Required checklist</p>
          {checklistItems.map((item) => (
            <label key={item.key} className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
              <Checkbox className="mt-0.5" checked={completedKeys.includes(item.key)} onCheckedChange={(value) => toggleChecklist(item.key, Boolean(value))} />
              <span>{item.label}</span>
            </label>
          ))}
        </section>}

        {pending.stage.is_lost && <section className="space-y-2">
          <Label htmlFor="crm-transition-loss-reason">Reason for loss *</Label>
          <Textarea id="crm-transition-loss-reason" value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={2000} rows={3} placeholder="e.g. Budget not approved, competitor selected, or project deferred." />
        </section>}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!canConfirm} onClick={() => onConfirm(reason.trim(), completedKeys)}>
            {isPending ? "Updating…" : "Confirm stage change"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
