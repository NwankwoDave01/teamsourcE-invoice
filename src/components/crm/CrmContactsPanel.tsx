import { useMemo } from "react";
import { Check, Mail, Phone, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useContactsToReach, useCrmRowNextSteps } from "@/hooks/useCrmListPanels";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { createEmptyFilterConfig, type CrmFilterConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { agoWords } from "@/lib/crm/when";
import { cn } from "@/lib/utils";

const NOTHING: CrmFilterConfig = { version: 1, match: "all", conditions: [{ id: "touch-none", field: "open_activity_count", operator: "equals", value: 0 }] };
// The same rule as the Late tab, so both light up together.
const LATE = CRM_MODULE_REGISTRY.contacts.standardViews.find((view) => view.id === "std:contacts:overdue-activity")!.buildFilters(null);
const onBlue = "bg-white/15 text-white hover:bg-white/25 hover:text-white";

/** Who to call or write to next, and the buttons to do it. */
export function CrmContactsPanel({ filters, onFilter, canPlan }: { filters: CrmFilterConfig; onFilter: (next: CrmFilterConfig) => void; canPlan: boolean }) {
  const data = useContactsToReach(true).data;
  const ids = useMemo(() => (data?.people ?? []).map((person) => person.id), [data]);
  const nextStep = useCrmRowNextSteps("contact_id", ids);
  const { markDone, isSaving } = useMarkActivityDone();
  if (!data || data.total === 0) return null;
  if (data.people.length === 0) {
    return <section aria-label="Who to contact next" className="panel-in flex items-center gap-2.5 rounded-2xl bg-gradient-brand px-5 py-3 text-sm text-white shadow-elegant-lg"><Check aria-hidden className="h-4 w-4 shrink-0" /><p><b className="font-semibold">You’re up to date.</b> Every contact has a next step, and none are late.</p></section>;
  }
  const single = data.people.length === 1;
  const show = (label: string, count: number, rule: CrmFilterConfig) => {
    if (count === 0) return null;
    const active = JSON.stringify(rule) === JSON.stringify(filters);
    return <Button type="button" size="sm" variant="ghost" aria-pressed={active} className={cn("h-8", active ? "bg-white text-primary hover:bg-white/90 hover:text-primary" : onBlue)} onClick={() => onFilter(active ? createEmptyFilterConfig() : rule)}>{label} {count}</Button>;
  };
  return (
    <section aria-label="Who to contact next" className="panel-in rounded-2xl bg-gradient-brand p-4 text-white shadow-elegant-lg sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Who to contact next</h2>
        <div className="flex flex-wrap gap-2">{show("Late", data.late, LATE)}{show("Nothing planned", data.none, NOTHING)}</div>
      </div>
      <ul className={cn("mt-3 grid gap-2.5", data.people.length === 3 ? "lg:grid-cols-3" : data.people.length === 2 && "sm:grid-cols-2")}>
        {data.people.map((person) => {
          const step = nextStep(person);
          const late = step.state === "late";
          const why = late ? step.subject ?? "Follow-up" : person.last_activity_at ? `Last in touch ${agoWords(person.last_activity_at)}` : "Not contacted yet";
          return (
            <li key={person.id} className={cn("flex min-w-0 gap-3 rounded-xl bg-white/10 p-3.5", single ? "flex-wrap items-center justify-between" : "flex-col justify-between")}>
              <div className="min-w-0">
                <p className="truncate"><Link to={`/app/crm/contacts/${person.id}`} className="rounded font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">{person.full_name}</Link></p>
                {person.account_name && <p className="truncate text-sm text-white/90">{person.account_name}</p>}
                <p className="mt-1 flex min-w-0 items-center gap-2 text-sm"><span className="truncate">{why}</span>{late && <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-destructive">{step.label}</span>}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {late && step.id
                  ? <Button type="button" size="sm" className="h-8 bg-white text-primary hover:bg-white/90" disabled={isSaving} aria-label={`Mark ${step.subject || "next step"} as done for ${person.full_name}`} onClick={() => markDone(step.id!)}><Check className="mr-1 h-3.5 w-3.5" />Done</Button>
                  : canPlan && <Button asChild size="sm" className="h-8 bg-white text-primary hover:bg-white/90"><Link to={`/app/crm/activities?contact=${encodeURIComponent(person.id)}`} aria-label={`Plan a next step for ${person.full_name}`}><Plus className="mr-1 h-3.5 w-3.5" />Plan next step</Link></Button>}
                {person.phone && <Button asChild size="sm" variant="ghost" className={cn("h-8", !single && "w-8 px-0", onBlue)}><a href={`tel:${person.phone.replace(/[^+\d]/g, "")}`} aria-label={`Call ${person.full_name}`} title={person.phone}><Phone className={cn("h-3.5 w-3.5", single && "mr-1")} />{single && "Call"}</a></Button>}
                {person.email && <Button asChild size="sm" variant="ghost" className={cn("h-8", !single && "w-8 px-0", onBlue)}><a href={`mailto:${person.email}`} aria-label={`Email ${person.full_name}`} title={person.email}><Mail className={cn("h-3.5 w-3.5", single && "mr-1")} />{single && "Email"}</a></Button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
