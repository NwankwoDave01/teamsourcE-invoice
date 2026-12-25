import { Check } from "lucide-react";
import type { CrmPipelineStage } from "@/integrations/supabase/appSchema";
import { cn } from "@/lib/utils";

/** Shows where a deal is in its pipeline. Choosing a stage hands over to the page's own move-stage checks. */
export function CrmDealStageBar({ stages, currentId, canMove, isMoving, onChoose }: {
  stages: CrmPipelineStage[];
  currentId: string;
  canMove: boolean;
  isMoving: boolean;
  onChoose: (stageId: string) => void;
}) {
  const current = stages.find((stage) => stage.id === currentId);
  const openStages = stages.filter((stage) => !stage.is_won && !stage.is_lost);
  const closedStages = stages.filter((stage) => stage.is_won || stage.is_lost);
  const currentIndex = openStages.findIndex((stage) => stage.id === currentId);
  const isDone = (index: number) => Boolean(current?.is_won) || (currentIndex >= 0 && index < currentIndex);

  const step = (stage: CrmPipelineStage, done: boolean) => {
    const isCurrent = stage.id === currentId;
    const className = cn(
      "flex h-9 w-full min-w-[7rem] items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-sm font-medium transition-colors",
      done && "border-primary/30 bg-primary/10 text-primary",
      !done && !isCurrent && "bg-card text-muted-foreground",
      isCurrent && (stage.is_lost ? "border-destructive bg-destructive text-destructive-foreground" : "border-primary bg-primary text-primary-foreground"),
      canMove && !isCurrent && "hover:border-primary hover:text-primary",
    );
    const content = <>{(done || (isCurrent && stage.is_won)) && <Check aria-hidden="true" className="h-3.5 w-3.5" />}{stage.name}</>;
    return (
      <li key={stage.id} aria-current={isCurrent ? "step" : undefined} className={stage.is_won || stage.is_lost ? undefined : "flex-1"}>
        {canMove && !isCurrent
          ? <button type="button" className={cn(className, "disabled:opacity-60")} disabled={isMoving} onClick={() => onChoose(stage.id)}><span className="sr-only">Move to </span>{content}</button>
          : <span className={className}>{content}</span>}
      </li>
    );
  };

  if (stages.length === 0) return null;
  return (
    <ol aria-label="Deal stage" className="relative flex gap-1.5 overflow-x-auto pb-1">
      {openStages.map((stage, index) => step(stage, isDone(index)))}
      {closedStages.map((stage) => step(stage, false))}
    </ol>
  );
}
