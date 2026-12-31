import { useMemo, useState } from "react";
import { Building2, Gem, Hourglass, Search, Tag } from "lucide-react";
import { CARD, EmptyState, HuePill, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { ChangePlanDialog } from "@/components/plan/ChangePlanDialog";
import { PlanPricesDialog } from "@/components/plan/PlanPricesDialog";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAllCompanies } from "@/hooks/useCompanyData";
import { useAllPlans, usePlanPrices } from "@/hooks/usePlan";
import { dayWords } from "@/lib/accounting/calendar";
import type { Hue } from "@/lib/accounting/words";
import { formatNumber } from "@/lib/format";
import { daysWords, paymentLate, planName, planOf, trialDaysLeft, type PlanName, type PlanState } from "@/lib/plan";
import { cn } from "@/lib/utils";

const HUES: Record<PlanName, Hue> = { Basic: "blue", Pro: "violet", "Trying Pro": "orange" };
const HEAD = "whitespace-nowrap border-b border-border px-5 py-3 text-left text-sm font-medium text-muted-foreground";
const CELL = "border-b border-border px-5 py-3 text-sm";

export default function AdminCompanies() {
  const companies = useAllCompanies();
  const plans = useAllPlans();
  const prices = usePlanPrices().data;
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"All" | PlanName>("All");
  const [changing, setChanging] = useState<{ company: { id: string; name: string }; state: PlanState; start: "basic" | "pro" | "trial" } | null>(null);
  const [pricing, setPricing] = useState(false);

  // Without the plans the list still shows; only the plan parts are left out.
  const rows = useMemo(() => (companies.data ?? []).map((company) => {
    const plan = plans.data?.get(company.id);
    const state = plan ? planOf(plan) : null;
    return { company, state, name: state && planName(state), chosen: Boolean(plan?.chosen_at) };
  }), [companies.data, plans.data]);
  const on = (name: PlanName) => rows.filter((row) => row.name === name);
  const ending = on("Trying Pro").filter((row) => trialDaysLeft(row.state!) <= 7).length;
  const unchosen = rows.filter((row) => row.state && !row.chosen).length;
  const term = search.trim().toLowerCase();
  const shown = rows.filter((row) => (tab === "All" || row.name === tab) && (!term || row.company.name.toLowerCase().includes(term) || row.company.tin?.toLowerCase().includes(term)));
  const tiles = [
    { name: "Basic", label: "On Basic", icon: Building2, hue: "blue", note: "Invoicing only" },
    { name: "Pro", label: "On Pro", icon: Gem, hue: "violet", note: unchosen > 0 ? `${unchosen} you have not chosen yet` : "Invoicing, Sales and Accounting" },
    { name: "Trying Pro", label: "Trying Pro", icon: Hourglass, hue: "orange", note: ending > 0 ? `${ending} ${ending === 1 ? "trial ends" : "trials end"} this week` : "Free for 14 days" },
  ] as const;

  return (
    <div>
      <PageHeader title="Companies" description="Every company using your software, and the plan each one is on."
        actions={prices && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPricing(true)}><Tag className="h-4 w-4" />Plan prices</Button>} />
      <div className="space-y-4 p-4 md:p-6">
        {plans.data && <div className="grid gap-4 md:grid-cols-3">{tiles.map((tile) => (
          <div key={tile.name} className={cn(CARD, "flex items-center gap-4 p-5")}><IconTile icon={tile.icon} hue={tile.hue} large /><div className="text-sm text-muted-foreground"><p>{tile.label}</p><p className="text-xl font-bold tabular-nums text-foreground">{on(tile.name).length}</p><p>{tile.note}</p></div></div>
        ))}</div>}
        {plans.isError && !plans.data && <div className={CARD}><LoadError subject="the plans" onRetry={() => void plans.refetch()} retrying={plans.isFetching} className="py-6" /></div>}
        <div className={cn(CARD, "overflow-hidden")}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3">
            <div role="group" aria-label="Show" className="flex max-w-full gap-1 overflow-x-auto">{(["All", ...(plans.data ? ["Basic", "Pro", "Trying Pro"] as const : [])] as const).map((name) => (
              <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)} className={cn("h-9 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", tab === name ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>{name}<span className="ml-2 tabular-nums">{name === "All" ? rows.length : on(name).length}</span></button>
            ))}</div>
            <div className="relative w-full sm:w-64"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input type="search" aria-label="Search companies" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name or TIN" className="h-9 pl-9" /></div>
          </div>
          {!companies.data ? companies.isError ? <LoadError subject="the companies" onRetry={() => void companies.refetch()} retrying={companies.isFetching} /> : <PageLoading />
            : shown.length === 0 ? <EmptyState icon={Building2} title="No companies here" /> : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[46rem] border-separate border-spacing-0">
                <thead><tr>{["Company", "People", "Invoices", "Plan"].map((label) => <th key={label} scope="col" className={HEAD}>{label}</th>)}<th className={HEAD}><span className="sr-only">Change</span></th></tr></thead>
                <tbody>{shown.map(({ company, state, name, chosen }) => {
                  const people = company.company_members?.[0]?.count ?? 0;
                  const days = state ? trialDaysLeft(state) : 0;
                  const action = name === "Trying Pro" ? { label: "Move to Pro", start: "pro" as const } : name === "Basic" && !state!.trial_used ? { label: "Start Pro trial", start: "trial" as const } : { label: "Change plan", start: "pro" as const };
                  return (
                    <tr key={company.id} className="hover:bg-muted/30">
                      <td className={CELL}><span className="flex items-center gap-3"><CrmAvatar name={company.name} small /><span className="min-w-0"><span className="block font-semibold">{company.name}</span>{company.status !== "Active" && <span className="block text-muted-foreground">{company.status}</span>}</span></span></td>
                      <td className={cn(CELL, "whitespace-nowrap text-muted-foreground")}>{people} {people === 1 ? "person" : "people"}</td>
                      <td className={cn(CELL, "tabular-nums text-muted-foreground")}>{formatNumber(company.invoices?.[0]?.count ?? 0)}</td>
                      <td className={CELL}>{state && name ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><HuePill hue={HUES[name]} label={name === "Trying Pro" ? `Trying Pro, ${daysWords(days)} left` : name} />
                        <span className="text-muted-foreground">{!chosen ? "Not chosen yet" : name === "Trying Pro" || !state.renews_on ? "" : `${paymentLate(state) ? "Was due" : "Until"} ${dayWords(state.renews_on)}`}</span></span> : <span className="text-muted-foreground">Not known</span>}</td>
                      <td className={cn(CELL, "text-right")}>{state && <Button size="sm" variant="outline" aria-label={`${action.label}: ${company.name}`} onClick={() => setChanging({ company, state, start: action.start })}>{action.label}</Button>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      {changing && <ChangePlanDialog key={changing.company.id} {...changing} onClose={() => setChanging(null)} />}
      {pricing && prices && <PlanPricesDialog prices={prices} onClose={() => setPricing(false)} />}
    </div>
  );
}
