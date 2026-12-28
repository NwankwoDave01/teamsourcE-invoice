import { Check, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { CrmDue } from "@/components/crm/CrmLook";
import { Button } from "@/components/ui/button";
import type { CrmRowStep } from "@/hooks/useCrmListPanels";
import type { CrmActivitySummary } from "@/integrations/supabase/appSchema";
import { agoWords } from "@/lib/crm/when";

/** What comes next, and when, in a list row. */
export function CrmNextStepCell({ step }: { step: CrmRowStep }) {
  return (
    <div className="min-w-0">
      <CrmDue state={step.state} label={step.label} />
      {step.subject && <p className="max-w-44 truncate text-xs text-muted-foreground" title={step.subject}>{step.subject}</p>}
    </div>
  );
}

export function CrmLastActivity({ summary }: { summary: CrmActivitySummary }) {
  if (!summary.last_activity_at) return <span className="text-muted-foreground">Nothing yet</span>;
  return <>{summary.last_activity_type ?? "Activity"}, {agoWords(summary.last_activity_at)}</>;
}

/** The one thing to do with a row: tick off its next step, or plan one. */
export function CrmStepButton({ step, name, planTo, onDone, disabled }: { step: CrmRowStep; name: string; planTo: string; onDone: (id: string) => void; disabled?: boolean }) {
  if (step.id) {
    const id = step.id;
    return <Button type="button" size="sm" variant="outline" className="h-8 px-2.5" disabled={disabled} aria-label={`Mark ${step.subject || "next step"} as done for ${name}`} onClick={() => onDone(id)}><Check className="mr-1 h-3.5 w-3.5" />Done</Button>;
  }
  return <Button asChild size="sm" variant="outline" className="h-8 px-2.5"><Link to={planTo} aria-label={`Plan a next step for ${name}`}><Plus className="mr-1 h-3.5 w-3.5" />Plan</Link></Button>;
}
