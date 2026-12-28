import { CrmPanel } from "@/components/crm/CrmPanel";
import { Button } from "@/components/ui/button";
import { useCrmFacetCounts } from "@/hooks/useCrmEnterprise";
import { useLongestWaitingLead } from "@/hooks/useCrmListPanels";
import { createEmptyFilterConfig, type CrmFilterConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { LEAD_STAGES } from "@/lib/crm/look";
import { dayCount, daysSince } from "@/lib/crm/when";

const DOTS: Record<string, string> = { New: "bg-cyan-400", Contacted: "bg-sky-300", Qualified: "bg-violet-300", Converted: "bg-emerald-400" };
const lateView = () => CRM_MODULE_REGISTRY.leads.standardViews.find((view) => view.id === "std:leads:overdue-activity")!.buildFilters(null);
// Uses the same rule as the New tab, so both light up together.
const stageFilter = (status: string): CrmFilterConfig => ({ version: 1, match: "all", conditions: [{ id: status === "New" ? "std-lead-new" : `stage-${status}`, field: "status", operator: "is", value: status }] });

export function CrmLeadsPanel({ filters, onFilter }: { filters: CrmFilterConfig; onFilter: (next: CrmFilterConfig) => void }) {
  const counts = useCrmFacetCounts("leads").data?.data;
  const stages = counts?.facets?.status;
  const late = Number(counts?.system_views?.overdue_activity ?? 0);
  const waiting = useLongestWaitingLead(late > 0).data;
  if (!stages) return null;
  const count = (status: string) => Number(stages[status] ?? 0);
  const total = LEAD_STAGES.reduce((sum, stage) => sum + count(stage.value), 0);
  if (total === 0) return null;
  const isOn = (next: CrmFilterConfig) => JSON.stringify(next) === JSON.stringify(filters);
  const toggle = (next: CrmFilterConfig) => onFilter(isOn(next) ? createEmptyFilterConfig() : next);
  const lateOn = isOn(lateView());
  const waitingName = waiting && (waiting.lead_business_name || waiting.lead_name);
  return (
    <CrmPanel
      title={<>
        Where your {total} {total === 1 ? "lead is" : "leads are"}
        {count("Unqualified") > 0 && <> · <button type="button" aria-pressed={isOn(stageFilter("Unqualified"))} className="rounded underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={() => toggle(stageFilter("Unqualified"))}>{count("Unqualified")} not a good fit</button></>}
      </>}
      tiles={LEAD_STAGES.filter((stage) => stage.value !== "Unqualified").map((stage) => ({
        key: stage.value,
        label: stage.value === "Converted" ? "Customers" : stage.label,
        hint: stage.hint,
        count: count(stage.value),
        dot: DOTS[stage.value],
        active: isOn(stageFilter(stage.value)),
        onClick: () => toggle(stageFilter(stage.value)),
      }))}
    >
      {late > 0 ? <>
        <p className="text-base font-semibold">{late} {late === 1 ? "lead has" : "leads have"} a late follow-up</p>
        {waitingName && waiting?.due_at && <p className="mt-1 break-words text-white/90">{waitingName} has waited the longest{daysSince(waiting.due_at) > 0 ? `, ${dayCount(daysSince(waiting.due_at))}` : ""}.</p>}
        <Button size="sm" className="mt-3 bg-white text-primary hover:bg-white/90" onClick={() => toggle(lateView())}>{lateOn ? "Show all leads" : "Show late follow-ups"}</Button>
      </> : <>
        <p className="text-base font-semibold">Nothing is late</p>
        <p className="mt-1 text-white/90">{count("New") > 0 ? `${count("New")} new ${count("New") === 1 ? "lead is" : "leads are"} waiting for a first contact.` : "Every follow-up is on time."}</p>
      </>}
    </CrmPanel>
  );
}
