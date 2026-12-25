import { useEffect, useMemo, useState } from "react";
import { MoreHorizontal, Settings2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCrmPipelineBoardPreferences, useCrmPipelineStageRequirements, useSaveCrmPipelineBoardPreferences, useSaveCrmPipelineStageRequirements } from "@/hooks/useCrmDeals";
import type { CrmPipelineStage } from "@/integrations/supabase/appSchema";
import {
  CRM_BOARD_CARD_FIELD_OPTIONS,
  CRM_STAGE_REQUIRED_FIELD_OPTIONS,
  DEFAULT_CRM_BOARD_CARD_FIELDS,
  buildStageChecklistItems,
  type CrmBoardCardField,
  type CrmStageRequiredField,
} from "@/lib/crm/pipelineExperience";

export function CrmPipelineExperienceControls({
  pipelineId,
  stages,
  canManage,
  showBoardFields = true,
  asMenu = false,
}: {
  pipelineId: string;
  stages: CrmPipelineStage[];
  canManage: boolean;
  showBoardFields?: boolean;
  /** Group the controls in one "…" menu instead of separate buttons. */
  asMenu?: boolean;
}) {
  const boardQuery = useCrmPipelineBoardPreferences(pipelineId);
  const requirementsQuery = useCrmPipelineStageRequirements(pipelineId);
  const saveBoard = useSaveCrmPipelineBoardPreferences();
  const saveRequirements = useSaveCrmPipelineStageRequirements();
  const [boardOpen, setBoardOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [cardFields, setCardFields] = useState<CrmBoardCardField[]>(DEFAULT_CRM_BOARD_CARD_FIELDS);
  const [stageId, setStageId] = useState(stages[0]?.id ?? "");
  const [requiredFields, setRequiredFields] = useState<CrmStageRequiredField[]>([]);
  const [checklistText, setChecklistText] = useState("");

  const requirementsByStage = useMemo(
    () => new Map((requirementsQuery.data ?? []).map((item) => [item.stage_id, item])),
    [requirementsQuery.data],
  );

  useEffect(() => {
    if (boardOpen) setCardFields(boardQuery.data?.card_fields ?? DEFAULT_CRM_BOARD_CARD_FIELDS);
  }, [boardOpen, boardQuery.data?.updated_at]);

  useEffect(() => {
    if (!stageId && stages[0]) setStageId(stages[0].id);
  }, [stageId, stages]);

  useEffect(() => {
    const current = requirementsByStage.get(stageId);
    setRequiredFields(current?.required_fields ?? []);
    setChecklistText((current?.checklist_items ?? []).map((item) => item.label).join("\n"));
  }, [stageId, requirementsByStage, rulesOpen]);

  const toggleCardField = (field: CrmBoardCardField, checked: boolean) => {
    setCardFields((current) => checked
      ? current.includes(field) ? current : [...current, field]
      : current.filter((item) => item !== field));
  };

  const saveCardFields = async () => {
    if (boardQuery.isLoading || boardQuery.isError) {
      toast.error("Your saved card layout could not be loaded", { description: "Reload the pipeline before saving a new layout." });
      return;
    }
    if (cardFields.length === 0 || cardFields.length > 8) {
      toast.error("Choose between one and eight card fields.");
      return;
    }
    try {
      await saveBoard.mutateAsync({ pipelineId, cardFields });
      toast.success("Kanban card layout saved for your account.");
      setBoardOpen(false);
    } catch (error) {
      toast.error("Card layout could not be saved", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const toggleRequiredField = (field: CrmStageRequiredField, checked: boolean) => {
    setRequiredFields((current) => checked
      ? current.includes(field) ? current : [...current, field]
      : current.filter((item) => item !== field));
  };

  const saveStageRules = async () => {
    if (!stageId) return;
    if (requirementsQuery.isLoading || requirementsQuery.isError) {
      toast.error("Stage requirements could not be loaded", { description: "Reload the pipeline before changing stage rules." });
      return;
    }
    const checklistItems = buildStageChecklistItems(checklistText.split("\n"));
    const nonEmptyLines = checklistText.split("\n").filter((line) => line.trim()).length;
    if (nonEmptyLines > 10) {
      toast.error("A stage can have at most ten checklist items.");
      return;
    }
    if (checklistItems.length !== nonEmptyLines) {
      toast.error("Checklist items must have unique, meaningful labels. Remove duplicates or symbols-only entries.");
      return;
    }
    try {
      await saveRequirements.mutateAsync({
        pipelineId,
        stageId,
        requiredFields,
        checklistItems,
      });
      toast.success("Stage transition requirements saved.");
      setRulesOpen(false);
    } catch (error) {
      toast.error("Stage requirements could not be saved", { description: error instanceof Error ? error.message : "CRM pipeline-management access is required to manage stage requirements." });
    }
  };

  const canSetRules = canManage && Boolean(pipelineId) && stages.length > 0;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {asMenu && (showBoardFields || canManage) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon" variant="outline" className="h-9 w-9" aria-label="Board options"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {showBoardFields && <DropdownMenuItem disabled={!pipelineId} onClick={() => setBoardOpen(true)}><SlidersHorizontal className="mr-2 h-4 w-4" />Card fields</DropdownMenuItem>}
            {canManage && <DropdownMenuItem disabled={!canSetRules} onClick={() => setRulesOpen(true)}><Settings2 className="mr-2 h-4 w-4" />Stage rules</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {!asMenu && showBoardFields && <Button size="sm" variant="outline" onClick={() => setBoardOpen(true)} disabled={!pipelineId}>
        <SlidersHorizontal className="mr-2 h-4 w-4" />Card fields
      </Button>}
      {!asMenu && canManage && <Button size="sm" variant="outline" onClick={() => setRulesOpen(true)} disabled={!canSetRules}>
        <Settings2 className="mr-2 h-4 w-4" />Stage rules
      </Button>}

      {showBoardFields && <Dialog open={boardOpen} onOpenChange={setBoardOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Configure Kanban cards</DialogTitle>
            <DialogDescription>Choose which details appear on deal cards in this pipeline. This layout is personal to your account.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {CRM_BOARD_CARD_FIELD_OPTIONS.map((field) => (
              <label key={field.key} className="flex cursor-pointer items-center gap-2 rounded-md border p-3 text-sm">
                <Checkbox checked={cardFields.includes(field.key)} disabled={!cardFields.includes(field.key) && cardFields.length >= 8} onCheckedChange={(value) => toggleCardField(field.key, Boolean(value))} />
                <span>{field.label}</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Select 1–8 fields. Stage and probability remain visible in the column context.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCardFields(DEFAULT_CRM_BOARD_CARD_FIELDS)}>Reset defaults</Button>
            <Button variant="outline" onClick={() => setBoardOpen(false)}>Cancel</Button>
            <Button onClick={() => void saveCardFields()} disabled={boardQuery.isLoading || boardQuery.isError || saveBoard.isPending || cardFields.length === 0 || cardFields.length > 8}>
              {saveBoard.isPending ? "Saving…" : "Save layout"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}

      {canManage && <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Stage transition requirements</DialogTitle>
            <DialogDescription>These rules are checked again by the database when a deal moves into the selected stage. Existing deals are not changed.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label>Pipeline stage</Label>
            <Select value={stageId} onValueChange={setStageId}>
              <SelectTrigger><SelectValue placeholder="Select a stage" /></SelectTrigger>
              <SelectContent>{stages.map((stage) => <SelectItem key={stage.id} value={stage.id}>{stage.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-3">
            <div>
              <p className="mb-2 text-sm font-medium">Deal fields that must be complete</p>
              {CRM_STAGE_REQUIRED_FIELD_OPTIONS.map((field) => (
                <label key={field.key} className="flex cursor-pointer items-center gap-2 py-2 text-sm">
                  <Checkbox checked={requiredFields.includes(field.key)} disabled={!requiredFields.includes(field.key) && requiredFields.length >= 3} onCheckedChange={(value) => toggleRequiredField(field.key, Boolean(value))} />
                  <span>{field.label}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-stage-checklist">Required checklist</Label>
              <Textarea
                id="crm-stage-checklist"
                value={checklistText}
                onChange={(event) => setChecklistText(event.target.value)}
                rows={5}
                maxLength={1600}
                placeholder={"Confirm decision-maker is identified\nValidate budget and timing\nAgree the next meeting"}
              />
              <p className="text-xs text-muted-foreground">Enter one item per line, up to ten items. Users must confirm every item before entering this stage; the completed checklist is stored with stage history.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRulesOpen(false)}>Cancel</Button>
            <Button onClick={() => void saveStageRules()} disabled={requirementsQuery.isLoading || requirementsQuery.isError || saveRequirements.isPending || !stageId}>
              {saveRequirements.isPending ? "Saving…" : "Save stage rules"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </div>
  );
}
