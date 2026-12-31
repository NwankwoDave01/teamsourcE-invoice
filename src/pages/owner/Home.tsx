import { useState } from "react";
import { Building2, Gem, Hourglass, Plus, Smartphone } from "lucide-react";
import { Link, useOutletContext } from "react-router-dom";
import { BLUE_PANEL, CARD, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { CountUp } from "@/components/home/CountUp";
import { companyPlan, dateWords, Line, LineList, ListCard, naira, Nothing, OwnerPage, type OwnerCompany } from "@/components/owner/OwnerLook";
import { PhoneResetDialog } from "@/components/owner/PhoneResetDialog";
import { PlanDialog, type PlanDialogStart } from "@/components/owner/PlanDialog";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { useOwnerCompanies, useOwnerMoney, usePhoneRequests, usePhoneResetOn } from "@/hooks/useOwner";
import type { OwnerMoney, OwnerPhoneRequest } from "@/integrations/supabase/appSchema";
import { daysWords, paymentWords, planToday, trialDaysLeft } from "@/lib/plan";
import { cn } from "@/lib/utils";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LINK = "rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const short = (value: number) => value >= 999_500 ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}m` : value >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value));
const greeting = () => { const hour = new Date().getHours(); return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"; };
const companiesWords = (count: number) => count === 1 ? "1 company" : `${count} companies`;
const inDays = (iso: string) => Math.round((Date.parse(iso) - Date.parse(planToday())) / 86_400_000);

function Received({ money }: { money: OwnerMoney }) {
  const totals = money.months.map((month) => Number(month.basic) + Number(month.pro));
  const sum = (plan: "basic" | "pro") => money.months.reduce((all, month) => all + Number(month[plan]), 0);
  const most = Math.max(...totals, 1);
  const thisMonth = Number(planToday().slice(5, 7)) - 1;
  return (
    <section aria-label={`Received in ${money.year}`} className={cn(BLUE_PANEL, "grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-8")}>
      <div>
        <p className="text-white/90">Received in {money.year}</p>
        <CountUp value={sum("basic") + sum("pro")} format={naira} className="block break-words text-3xl font-bold tabular-nums" />
        <p className="text-sm text-white/90">From companies paying for TS-360</p>
        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">{(["basic", "pro"] as const).map((plan) => <div key={plan}><dt className="text-white/90">{plan === "basic" ? "Basic" : "Pro"}</dt><dd className="text-base font-bold tabular-nums">{naira(sum(plan))}</dd></div>)}</dl>
      </div>
      <ol aria-label="Received each month" className="flex h-32 items-end gap-1 sm:gap-3">{totals.map((total, month) => (
        <li key={MONTHS[month]} title={`${MONTHS[month]}: ${naira(total)}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 text-[11px] sm:text-xs">
          <span aria-hidden className="hidden text-white/90 sm:block">{month > thisMonth && !total ? "" : short(total)}</span>
          <span aria-hidden className={cn("bar-in w-full max-w-8 rounded-t", month === thisMonth ? "bg-white" : "bg-white/50")} style={{ height: total ? `${Math.max(3, total / most * 80)}px` : 0, animationDelay: `${month * 35}ms` }} />
          <span aria-hidden>{MONTHS[month]}</span><span className="sr-only">{MONTHS[month]}: {naira(total)}</span>
        </li>
      ))}</ol>
    </section>
  );
}

/** Late payments first, then whatever ends soonest. */
function needsYou(companies: OwnerCompany[]) {
  return companies.flatMap((item) => {
    const { state, name, late } = item;
    if (name === "Trying Pro") { const days = trialDaysLeft(state); return days <= 7 ? [{ item, order: days, words: `Pro trial ends in ${daysWords(days)}`, trial: true }] : []; }
    if (!state.renews_on) return [];
    const days = inDays(state.renews_on);
    const plan = state.plan === "pro" ? "Pro" : "Basic";
    if (late) return [{ item, order: days, words: `${plan} payment was due ${dateWords(state.renews_on)}`, trial: false }];
    return days <= 14 ? [{ item, order: days, words: `${plan} renews ${days === 0 ? "today" : `on ${dateWords(state.renews_on)}`}`, trial: false }] : [];
  }).sort((a, b) => a.order - b.order);
}

export default function OwnerHome() {
  const me = useOutletContext<{ name: string }>();
  const companies = useOwnerCompanies();
  const money = useOwnerMoney();
  const requests = usePhoneRequests();
  const resetOn = usePhoneResetOn();
  const [dialog, setDialog] = useState<PlanDialogStart | null>(null);
  const [agreeing, setAgreeing] = useState<OwnerPhoneRequest | null>(null);
  const all = (companies.data ?? []).map(companyPlan);
  const count = (name: string) => all.filter((item) => item.name === name).length;
  const ending = all.filter((item) => item.name === "Trying Pro" && trialDaysLeft(item.state) <= 7).length;
  const unchosen = all.filter((item) => !item.company.chosen_at).length;
  const needs = needsYou(all);
  const phones = resetOn ? (requests.data ?? []).filter((request) => !request.about_me) : [];
  const tiles = [
    { name: "Basic", label: "On Basic", icon: Building2, hue: "blue", note: "Invoicing only" },
    { name: "Pro", label: "On Pro", icon: Gem, hue: "violet", note: unchosen > 0 ? `${unchosen} still to be given a plan` : "Invoicing, Sales and Accounting" },
    { name: "Trying Pro", label: "Trying Pro", icon: Hourglass, hue: "orange", note: ending > 0 ? `${ending} ${ending === 1 ? "trial ends" : "trials end"} this week` : "Free for 14 days" },
  ] as const;

  return (
    <OwnerPage title={`${greeting()}, ${me.name.split(/\s+/)[0]}`} actions={<Button className="gap-2" disabled={!companies.data} onClick={() => setDialog({ paid: true })}><Plus className="h-4 w-4" />Record a payment</Button>}>
      {money.data ? <Received money={money.data} /> : <div className={CARD}>{money.isError ? <LoadError subject="the payments" onRetry={() => void money.refetch()} retrying={money.isFetching} /> : <PageLoading />}</div>}
      {!companies.data ? <div className={CARD}>{companies.isError ? <LoadError subject="the companies" onRetry={() => void companies.refetch()} retrying={companies.isFetching} /> : <PageLoading />}</div> : <>
        <div className="grid gap-4 md:grid-cols-3">{tiles.map((tile) => (
          <Link key={tile.name} to={`/companies?show=${encodeURIComponent(tile.name)}`} className={cn(CARD, "flex items-center gap-4 p-4 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
            <IconTile icon={tile.icon} hue={tile.hue} large /><span className="min-w-0 text-sm text-muted-foreground"><span className="block">{tile.label}</span><span className="block text-xl font-bold text-foreground">{companiesWords(count(tile.name))}</span><span className="block">{tile.note}</span></span>
          </Link>
        ))}</div>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <ListCard title="Needs you">
            {phones.length + needs.length === 0 ? <Nothing>Nothing needs you today.</Nothing> : <LineList>
              {phones.map((request) => <Line key={request.id} icon={<IconTile icon={Smartphone} hue="cyan" />} title={`${request.person} lost their phone`} note={request.mine ? "Waiting for another super admin to agree" : `${request.asked_by} asked for a reset`}
                right={!request.mine && <Button size="sm" variant="outline" onClick={() => setAgreeing(request)}>Look at it</Button>} />)}
              {needs.slice(0, 6).map(({ item, words, trial }) => <Line key={item.company.id} icon={<CrmAvatar name={item.company.name} />} title={<Link className={LINK} to={`/companies/${item.company.id}`}>{item.company.name}</Link>} note={words}
                right={<Button size="sm" variant="outline" aria-label={`${trial ? "Move to Pro" : "Record payment"}: ${item.company.name}`} onClick={() => setDialog({ company: item, choice: trial ? "pro" : item.state.plan, paid: true })}>{trial ? "Move to Pro" : "Record payment"}</Button>} />)}
              {needs.length > 6 && <li className="py-3 text-sm"><Link to="/companies" className="font-medium text-primary hover:underline">See all companies</Link></li>}
            </LineList>}
          </ListCard>
          {money.data && <ListCard title="Latest payments">
            {money.data.latest.length === 0 ? <Nothing>No payments recorded yet.</Nothing> : <LineList>{money.data.latest.map((payment) => (
              <Line key={payment.id} icon={<CrmAvatar name={payment.company} />} title={<Link className={LINK} to={`/companies/${payment.company_id}`}>{payment.company}</Link>} note={`${paymentWords(payment)}. ${dateWords(payment.paid_on)}`} right={<b className="tabular-nums">{naira(Number(payment.amount))}</b>} />
            ))}</LineList>}
          </ListCard>}
        </div>
      </>}
      {dialog && <PlanDialog start={dialog} onClose={() => setDialog(null)} />}
      {agreeing && <PhoneResetDialog target={{ request: agreeing }} onClose={() => setAgreeing(null)} />}
    </OwnerPage>
  );
}
