import { useState, type FormEvent } from "react";
import { FileCheck2, Gem, Hourglass, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Problem } from "@/components/accounting/AccountingLook";
import { companyPlan, naira, type OwnerCompany } from "@/components/owner/OwnerLook";
import { ChoiceCards, FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useChangePlan, useOwnerCompanies, useOwnerPrices } from "@/hooks/useOwner";
import type { PlanPricesRow } from "@/integrations/supabase/appSchema";
import { dayWords } from "@/lib/accounting/calendar";
import { daysWords, nextRenewal, planError, planToday, trialDaysLeft, type PaymentTerm } from "@/lib/plan";

type Choice = "basic" | "pro" | "trial";
export interface PlanDialogStart { company?: OwnerCompany; choice?: Choice; paid?: boolean }

const TERMS: Record<"basic" | "pro", { value: PaymentTerm; label: string; months: number; price: (prices: PlanPricesRow) => number }[]> = {
  basic: [
    { value: "first", label: "Set-up and first year", months: 12, price: (prices) => Number(prices.basic_setup) + Number(prices.basic_year) },
    { value: "year", label: "One year", months: 12, price: (prices) => Number(prices.basic_year) },
  ],
  pro: [
    { value: "year", label: "One year", months: 12, price: (prices) => Number(prices.pro_year) },
    { value: "month", label: "One month", months: 1, price: (prices) => Number(prices.pro_month) },
  ],
};

/** Moves a company between plans and writes down what it paid. Without a company it asks for one first. */
export function PlanDialog({ start, onClose }: { start: PlanDialogStart; onClose: () => void }) {
  const companies = useOwnerCompanies();
  const prices = useOwnerPrices();
  const [id, setId] = useState(start.company?.company.id ?? "");
  const picked = start.company ?? companies.data?.filter((company) => company.id === id).map(companyPlan)[0];
  const ready = picked && !prices.isLoading;
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[94svh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{start.company ? start.company.company.name : "Record a payment"}</DialogTitle>
          <DialogDescription>{picked ? planLine(picked) : "Choose the company that paid."}</DialogDescription>
        </DialogHeader>
        {!start.company && (
          <FormField label="Company">{(fieldId) => (
            <Select value={id} onValueChange={setId} disabled={busy || !companies.data}>
              <SelectTrigger id={fieldId}><SelectValue placeholder={companies.isError && !companies.data ? "The companies didn’t load" : "Choose a company"} /></SelectTrigger>
              <SelectContent className="max-h-72">{companies.data?.map((company) => <SelectItem key={company.id} value={company.id}>{company.name}</SelectItem>)}</SelectContent>
            </Select>
          )}</FormField>
        )}
        {ready ? <PlanForm key={picked.company.id} picked={picked} start={start} prices={prices.data} setBusy={setBusy} onClose={onClose} />
          : picked && <p role="status" className="py-6 text-center text-sm text-muted-foreground"><Loader2 aria-hidden className="mr-2 inline h-4 w-4 animate-spin" />One moment…</p>}
      </DialogContent>
    </Dialog>
  );
}

const planLine = ({ state, name, late }: OwnerCompany) => name === "Trying Pro" ? `Trying Pro, ${daysWords(trialDaysLeft(state))} left`
  : !state.renews_on ? `Now on ${name}` : late ? `${name}. Payment was due ${dayWords(state.renews_on)}` : `${name}, paid until ${dayWords(state.renews_on)}`;

function PlanForm({ picked: { company, state, name }, start, prices, setBusy, onClose }: { picked: OwnerCompany; start: PlanDialogStart; prices?: PlanPricesRow; setBusy: (busy: boolean) => void; onClose: () => void }) {
  const change = useChangePlan();
  const now = name === "Basic" ? "basic" : "pro";
  const firstTerm = (plan: "basic" | "pro") => plan === "basic" && state.renews_on ? "year" : TERMS[plan][0].value;
  // Time already paid for only carries over within the same plan.
  const until = (plan: "basic" | "pro", term: PaymentTerm) => nextRenewal(plan === state.plan ? state.renews_on : null, TERMS[plan].find((item) => item.value === term)!.months);
  const cost = (plan: "basic" | "pro", term: PaymentTerm) => prices ? TERMS[plan].find((item) => item.value === term)!.price(prices).toLocaleString("en-NG") : "";
  const opening = start.choice ?? now;
  const openingPlan = opening === "trial" ? "pro" : opening;

  const [choice, setChoice] = useState<Choice>(opening);
  const [paid, setPaid] = useState(start.paid ?? !start.company);
  const [term, setTerm] = useState<PaymentTerm | "other">(firstTerm(openingPlan));
  const [amount, setAmount] = useState(() => cost(openingPlan, firstTerm(openingPlan)));
  const [paidOn, setPaidOn] = useState(planToday());
  const [covers, setCovers] = useState(() => until(openingPlan, firstTerm(openingPlan)));
  const [renews, setRenews] = useState(state.renews_on && state.renews_on >= planToday() ? state.renews_on : "");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // One number for this payment, so pressing Save twice never records it twice.
  const [paymentId] = useState(() => crypto.randomUUID());
  const plan = choice === "basic" ? "basic" : "pro";
  const paying = paid && choice !== "trial";
  const moves = choice === "trial" || name === "Trying Pro" || choice !== now;

  const chooseTerm = (to: "basic" | "pro", next: PaymentTerm) => { setTerm(next); setAmount(cost(to, next)); setCovers(until(to, next)); };
  const choosePlan = (next: Choice) => { setChoice(next); setProblem(null); if (next !== "trial") chooseTerm(next, firstTerm(next)); };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const value = Number(amount.replace(/[₦,\s]/g, ""));
    if (paying && (!Number.isFinite(value) || value <= 0)) return setProblem("Enter how much they paid.");
    if (paying && (!paidOn || !covers)) return setProblem("Choose both dates.");
    if (paying && covers < paidOn) return setProblem("The payment should cover a date after the day it was paid.");
    setBusy(true);
    try {
      await change.mutateAsync(paying
        ? { kind: "payment", id: paymentId, companyId: company.id, plan, amount: value, paidOn, coversUntil: covers, note: note.trim(), term: term === "other" ? null : term }
        : { kind: "set", companyId: company.id, plan: choice, renewsOn: choice === "trial" ? null : renews || null });
      toast.success(paying ? `${naira(value)} recorded for ${company.name}` : choice === "trial" ? `${company.name} is trying Pro` : `${company.name} is on ${plan === "pro" ? "Pro" : "Basic"}`);
      onClose();
    } catch (error) { setProblem(planError(error)); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={save} className="space-y-5">
      <ChoiceCards<Choice> label="Plan" value={choice} onChange={choosePlan} className={state.pro ? undefined : "sm:grid-cols-3"} choices={[
        { value: "basic", title: "Basic", text: "Invoicing", icon: FileCheck2 },
        { value: "pro", title: "Pro", text: "Invoicing, Sales and Accounting", icon: Gem },
        ...(!state.pro ? [{ value: "trial" as const, title: "Pro trial", text: state.trial_used ? "14 more days" : "Free for 14 days", icon: Hourglass }] : []),
      ]} />
      {choice === "basic" && state.pro && <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm">Sales and Accounting close for this company straight away. Their work is kept, and invoicing carries on.</p>}
      {choice !== "trial" && <>
        <div className="flex items-center justify-between gap-4"><Label htmlFor="they-paid" className="font-semibold">They have paid</Label><Switch id="they-paid" checked={paid} onCheckedChange={setPaid} /></div>
        {paying ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="For">{(id) => (
              <Select value={term} onValueChange={(next) => next === "other" ? setTerm("other") : chooseTerm(plan, next as PaymentTerm)}>
                <SelectTrigger id={id}><SelectValue /></SelectTrigger>
                <SelectContent>{TERMS[plan].map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}<SelectItem value="other">Something else</SelectItem></SelectContent>
              </Select>
            )}</FormField>
            <FormField label="Amount paid (₦)">{(id) => <Input id={id} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />}</FormField>
            <FormField label="Paid on">{(id) => <Input id={id} type="date" max={planToday()} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />}</FormField>
            <FormField label="Covers until">{(id) => <Input id={id} type="date" min={planToday()} value={covers} onChange={(event) => { setCovers(event.target.value); setTerm("other"); }} />}</FormField>
            <FormField label="Bank reference" optional className="sm:col-span-2">{(id) => <Input id={id} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />}</FormField>
          </div>
        ) : (
          <FormField label="Paid until" optional hint={choice === "pro" ? "After this day the company goes back to Basic. Leave it empty for no end date." : "Only a reminder for you. Invoicing never stops."}>{(id) => <Input id={id} type="date" min={planToday()} value={renews} onChange={(event) => setRenews(event.target.value)} />}</FormField>
        )}
      </>}
      <Problem text={problem} />
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" disabled={change.isPending} onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={change.isPending}>{change.isPending && <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />}{choice === "trial" ? "Start the trial" : moves ? `Save and move to ${plan === "pro" ? "Pro" : "Basic"}` : paying ? "Save payment" : "Save"}</Button>
      </DialogFooter>
    </form>
  );
}
