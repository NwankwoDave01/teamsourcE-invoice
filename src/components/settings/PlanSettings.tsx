import { Calculator, Check, FileCheck2, Gem, Handshake, MessageCircle, ShieldCheck } from "lucide-react";
import { BLUE_PANEL, CARD, HuePill, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { ProTag } from "@/components/plan/ProTag";
import { TryPro } from "@/components/plan/TryPro";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { usePlan, usePlanPrices } from "@/hooks/usePlan";
import { dayWords } from "@/lib/accounting/calendar";
import { BRAND } from "@/lib/brand";
import { formatCurrency } from "@/lib/format";
import { daysWords, onTrial, paymentLate, trialDaysLeft } from "@/lib/plan";
import { cn } from "@/lib/utils";

const HAVE = [
  { icon: FileCheck2, hue: "blue", title: "Invoicing", line: "Send, sign and track invoices with NRS", pro: false },
  { icon: Handshake, hue: "violet", title: "Sales", line: "Leads, contacts, deals and follow-ups", pro: true },
  { icon: Calculator, hue: "green", title: "Accounting", line: "Expenses, profit and loss, balance sheet", pro: true },
] as const;
const MORE = [
  { icon: Handshake, title: "Sales", gives: ["Keep every lead in one place", "Drag deals from stage to stage", "See who to call next"] },
  { icon: Calculator, title: "Accounting", gives: ["Invoices and payments go in for you", "Record what you spend", "See your profit and what you owe"] },
];
const naira = (value: number) => formatCurrency(value, "NGN", 0);

export function PlanSettings() {
  const { state, isError, refetch } = usePlan();
  const prices = usePlanPrices().data;
  if (!state) return <div className={CARD}>{isError ? <LoadError subject="your plan" onRetry={() => void refetch()} /> : <PageLoading />}</div>;
  const trial = onTrial(state);
  const days = trialDaysLeft(state);
  const late = paymentLate(state) && !trial;
  const ends = trial ? { label: "Free trial", value: `${daysWords(days)} left` }
    : state.renews_on ? { label: late ? "Payment was due" : "Renews", value: dayWords(state.renews_on) } : null;
  const contact = (
    <Button asChild variant="outline" className="gap-2"><a href={`mailto:${BRAND.supportEmail}?subject=${encodeURIComponent("Our plan")}`}><MessageCircle className="h-4 w-4" />Contact us</a></Button>
  );
  const cost = prices?.shown_to_customers;

  return (
    <div className="space-y-4">
      <section aria-label="Your plan" className={cn(state.pro ? BLUE_PANEL : cn(CARD, "p-5 sm:p-6"), "flex flex-wrap items-center gap-4")}>
        {state.pro ? <span aria-hidden className="grid h-12 w-12 place-items-center rounded-xl bg-white/15"><Gem className="h-6 w-6" /></span> : <IconTile icon={FileCheck2} hue="blue" large />}
        <div className={cn("min-w-0 flex-1", state.pro ? "text-white/90" : "text-muted-foreground")}>
          <p className="text-sm">{trial ? "You are trying" : "You are on"}</p>
          <p className={cn("text-2xl font-bold", state.pro ? "text-white" : "text-foreground")}>{state.pro ? "Pro" : "Basic"}</p>
          <p className="text-sm">{state.pro ? "Invoicing, Sales and Accounting." : "Everything you need to send invoices that NRS signs."}</p>
        </div>
        {ends && <p className="text-right text-sm">{ends.label}<b className="block text-base">{ends.value}</b></p>}
      </section>

      {!state.pro && (
        <section aria-labelledby="more-pro" className={cn(BLUE_PANEL)}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0"><h2 id="more-pro" className="flex items-center gap-2 text-xl font-bold">Do more with Pro</h2><p className="mt-1 text-white/90">Know who to call, who owes you, and whether you made a profit.</p></div>
            <TryPro />
          </div>
          <div className="mt-5 grid gap-3 md:grid-cols-2">{MORE.map(({ icon: Icon, title, gives }) => (
            <div key={title} className="rounded-xl bg-white/[0.13] p-4">
              <h3 className="flex items-center gap-2 font-semibold"><Icon aria-hidden className="h-4 w-4" />{title}<ProTag /></h3>
              <ul className="mt-3 space-y-2 text-sm">{gives.map((text) => <li key={text} className="flex items-center gap-2"><Check aria-hidden className="h-4 w-4 shrink-0" />{text}</li>)}</ul>
            </div>
          ))}</div>
        </section>
      )}

      {state.pro && (
        <section aria-labelledby="what-you-have" className={cn(CARD, "p-5")}>
          <h2 id="what-you-have" className="font-semibold">What you have</h2>
          <ul className="mt-2 divide-y divide-border">{HAVE.map((item) => (
            <li key={item.title} className="flex items-center gap-3 py-3 text-sm"><IconTile icon={item.icon} hue={item.hue} /><span className="min-w-0 flex-1"><span className="block font-semibold">{item.title}</span><span className="block text-muted-foreground">{item.line}</span></span><HuePill hue={trial && item.pro ? "orange" : "green"} label={trial && item.pro ? "Trial" : "Included"} /></li>
          ))}</ul>
        </section>
      )}

      {cost && prices && (
        <section aria-labelledby="plan-prices" className={cn(CARD, "p-5")}>
          <h2 id="plan-prices" className="font-semibold">Prices</h2>
          <dl className="mt-3 grid gap-3 text-sm md:grid-cols-2">
            <div className="rounded-xl bg-muted/50 p-4"><dt className="text-muted-foreground">Basic</dt><dd className="text-lg font-bold">{naira(prices.basic_year)} a year</dd><dd className="text-muted-foreground">{prices.basic_setup > 0 ? `Plus ${naira(prices.basic_setup)} once to set you up with NRS` : "No set-up fee"}</dd></div>
            <div className="rounded-xl bg-muted/50 p-4"><dt className="text-muted-foreground">Pro, with Basic included</dt><dd className="text-lg font-bold">{naira(prices.pro_month)} a month</dd><dd className="text-muted-foreground">Or {naira(prices.pro_year)} a year</dd></div>
          </dl>
        </section>
      )}

      <section aria-label="Good to know" className={cn(CARD, "flex flex-wrap items-center gap-4 px-5 py-4 text-sm text-muted-foreground")}>
        <ShieldCheck aria-hidden className="h-5 w-5 shrink-0 text-success" />
        <p className="min-w-0 flex-1 basis-64">{!state.pro && late ? "Your payment date has passed. Your invoicing keeps working; contact us to renew."
          : state.pro && !trial ? "If a payment is ever late, your invoicing keeps working and your sales and accounting work is kept safe."
          : trial ? "When the trial ends you go back to Basic. Your invoicing carries on and your work is kept safe."
          : `Nothing changes in your invoicing when you try Pro. If you decide not to keep it, you go back to Basic and your work is kept safe.${cost ? "" : " Contact us for pricing."}`}</p>
        {contact}
      </section>
    </div>
  );
}
