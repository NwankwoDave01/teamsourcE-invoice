import { useState } from "react";
import { Building2, Search } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { CARD, EmptyState, HuePill, PageLoading } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { companyPlan, OwnerPage, PLAN_HUES, type OwnerCompany } from "@/components/owner/OwnerLook";
import { PlanDialog, type PlanDialogStart } from "@/components/owner/PlanDialog";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOwnerCompanies } from "@/hooks/useOwner";
import { dayWords } from "@/lib/accounting/calendar";
import { formatNumber } from "@/lib/format";
import { daysWords, trialDaysLeft } from "@/lib/plan";
import { cn } from "@/lib/utils";

const TABS = ["All", "Basic", "Pro", "Trying Pro", "Payment due"] as const;
type Tab = typeof TABS[number];
const inTab = (item: OwnerCompany, tab: Tab) => tab === "All" || (tab === "Payment due" ? item.late : item.name === tab);
const HEAD = "whitespace-nowrap border-b border-border px-5 py-3 text-left text-sm font-medium text-muted-foreground";
const CELL = "border-b border-border px-5 py-2.5 text-sm";

function PlanNote({ item: { company, state, name, late } }: { item: OwnerCompany }) {
  if (name === "Trying Pro") return <>{daysWords(trialDaysLeft(state))} left</>;
  if (late) return <b className="font-semibold text-destructive">Payment was due {dayWords(state.renews_on!)}</b>;
  if (state.renews_on) return <>Paid until {dayWords(state.renews_on)}</>;
  return <>{company.chosen_at ? "No end date" : "Not chosen yet"}</>;
}

export default function OwnerCompanies() {
  const companies = useOwnerCompanies();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<PlanDialogStart | null>(null);
  const tab = TABS.find((name) => name === params.get("show")) ?? "All";
  const all = (companies.data ?? []).map(companyPlan);
  const term = search.trim().toLowerCase();
  const shown = all.filter((item) => inTab(item, tab) && (!term || item.company.name.toLowerCase().includes(term) || item.company.tin?.toLowerCase().includes(term)));

  return (
    <OwnerPage title="Companies">
      <div className={cn(CARD, "overflow-hidden")}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3">
          <div role="group" aria-label="Show" className="flex max-w-full gap-1 overflow-x-auto">{TABS.map((name) => (
            <button key={name} type="button" aria-pressed={tab === name} onClick={() => setParams(name === "All" ? {} : { show: name }, { replace: true })} className={cn("h-9 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", tab === name ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>{name}{companies.data && <span className="ml-2 font-semibold tabular-nums">{all.filter((item) => inTab(item, name)).length}</span>}</button>
          ))}</div>
          <div className="relative w-full sm:w-56"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input type="search" aria-label="Search companies" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or TIN" className="h-9 pl-9" /></div>
        </div>
        {!companies.data ? companies.isError ? <LoadError subject="the companies" onRetry={() => void companies.refetch()} retrying={companies.isFetching} /> : <PageLoading />
          : shown.length === 0 ? <EmptyState icon={Building2} title="No companies here" /> : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[34rem] sm:min-w-[50rem] border-separate border-spacing-0">
              <thead><tr>{["Company", "People", "Invoices", "Plan"].map((label) => <th key={label} scope="col" className={cn(HEAD, (label === "People" || label === "Invoices") && "hidden sm:table-cell")}>{label}</th>)}<th scope="col" className={HEAD}><span className="sr-only">Change</span></th></tr></thead>
              <tbody>{shown.map((item) => {
                const { company, state, name, late } = item;
                const action: { label: string; start: PlanDialogStart } = name === "Trying Pro" ? { label: "Move to Pro", start: { company: item, choice: "pro", paid: true } }
                  : late ? { label: "Record payment", start: { company: item, choice: state.plan, paid: true } } : { label: "Change plan", start: { company: item } };
                return (
                  <tr key={company.id} className="hover:bg-muted/30">
                    <td className={CELL}><span className="flex items-center gap-3"><CrmAvatar name={company.name} /><span className="min-w-0"><Link to={`/companies/${company.id}`} className="block rounded font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{company.name}</Link>{company.status !== "Active" && <span className="block text-muted-foreground">{company.status}</span>}</span></span></td>
                    <td className={cn(CELL, "hidden tabular-nums sm:table-cell text-muted-foreground")}>{formatNumber(company.people)}</td>
                    <td className={cn(CELL, "hidden tabular-nums sm:table-cell text-muted-foreground")}>{formatNumber(company.invoices)}</td>
                    <td className={CELL}><span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><HuePill hue={PLAN_HUES[name]} label={name} /><span className="text-muted-foreground"><PlanNote item={item} /></span></span></td>
                    <td className={cn(CELL, "text-right")}><Button size="sm" variant="outline" aria-label={`${action.label}: ${company.name}`} onClick={() => setDialog(action.start)}>{action.label}</Button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </div>
      {dialog && <PlanDialog start={dialog} onClose={() => setDialog(null)} />}
    </OwnerPage>
  );
}
