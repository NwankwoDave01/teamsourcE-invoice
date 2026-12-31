import { useState, type FormEvent } from "react";
import { FileCheck2, Gem, Hourglass, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Problem } from "@/components/accounting/AccountingLook";
import { ChoiceCards, FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useChangePlan, useCompanyPlanPayments, usePlanPrices } from "@/hooks/usePlan";
import { dayWords } from "@/lib/accounting/calendar";
import { formatCurrency } from "@/lib/format";
import { daysWords, nextRenewal, onTrial, planError, planName, planToday, trialDaysLeft, type PlanState } from "@/lib/plan";
import { cn } from "@/lib/utils";

type Choice = "basic" | "pro" | "trial";
const naira = (value: number) => formatCurrency(value, "NGN", 0);

/** Where the software owner moves a company between plans and writes down what it paid. */
export function ChangePlanDialog({ company, state, start, onClose }: { company: { id: string; name: string }; state: PlanState; start: Choice; onClose: () => void }) {
  const [choice, setChoice] = useState<Choice>(start);
  const [paid, setPaid] = useState(false);
  const [renews, setRenews] = useState(state.renews_on && state.renews_on >= planToday() ? state.renews_on : "");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(planToday());
  const [covers, setCovers] = useState(() => nextRenewal(state.renews_on, 12));
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // One number for this payment, so pressing Save twice never records it twice.
  const [paymentId] = useState(() => crypto.randomUUID());
  const change = useChangePlan();
  const payments = useCompanyPlanPayments(company.id);
  const prices = usePlanPrices().data;
  const paying = paid && choice !== "trial";
  const hint = !prices ? null : choice === "pro" ? `Pro is ${naira(prices.pro_month)} a month or ${naira(prices.pro_year)} a year.` : `Basic is ${naira(prices.basic_year)} a year, plus ${naira(prices.basic_setup)} once to set up.`;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const value = Number(amount.replace(/[₦,\s]/g, ""));
    if (paying && (!Number.isFinite(value) || value <= 0)) return setProblem("Enter how much they paid.");
    if (paying && (!paidOn || !covers)) return setProblem("Choose both dates.");
    if (paying && covers < paidOn) return setProblem("The payment should cover a date after the day it was paid.");
    try {
      await change.mutateAsync(paying
        ? { kind: "payment", id: paymentId, companyId: company.id, plan: choice === "pro" ? "pro" : "basic", amount: value, paidOn, coversUntil: covers, note: note.trim() }
        : { kind: "set", companyId: company.id, plan: choice, renewsOn: choice === "trial" ? null : renews || null });
      toast.success(choice === "trial" ? `${company.name} is trying Pro` : `${company.name} is on ${choice === "pro" ? "Pro" : "Basic"}`);
      onClose();
    } catch (error) { setProblem(planError(error)); }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !change.isPending) onClose(); }}>
      <DialogContent className="max-h-[92svh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{company.name}</DialogTitle>
          <DialogDescription>Now on {planName(state)}{onTrial(state) ? `, ${daysWords(trialDaysLeft(state))} left` : state.renews_on ? `, paid until ${dayWords(state.renews_on)}` : ""}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-5">
          <ChoiceCards<Choice> label="Plan" value={choice} onChange={(next) => { setChoice(next); setProblem(null); }} className="sm:grid-cols-3" choices={[
            { value: "basic", title: "Basic", text: "Invoicing", icon: FileCheck2 },
            { value: "pro", title: "Pro", text: "Everything", icon: Gem },
            ...(!state.trial_used && !state.pro ? [{ value: "trial" as const, title: "Trial", text: "Pro, 14 days", icon: Hourglass }] : []),
          ]} />
          {choice === "basic" && state.pro && <p className="rounded-lg bg-muted px-4 py-3 text-sm">Sales and Accounting close for this company straight away. Their work is kept, and invoicing carries on.</p>}
          {choice !== "trial" && <>
            <label className="flex items-center gap-2.5 text-sm font-medium"><input type="checkbox" checked={paid} onChange={(event) => setPaid(event.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />They have paid. Record the payment</label>
            {paying ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Amount paid (₦)" hint={hint} className="sm:col-span-2">{(id) => <Input id={id} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />}</FormField>
                <FormField label="Paid on">{(id) => <Input id={id} type="date" max={planToday()} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />}</FormField>
                <FormField label="Covers until" hint={<span className="flex gap-3">{([["One month", 1], ["One year", 12]] as const).map(([label, months]) => <button key={label} type="button" className="font-medium text-primary hover:underline" onClick={() => setCovers(nextRenewal(state.renews_on, months))}>{label}</button>)}</span>}>{(id) => <Input id={id} type="date" value={covers} onChange={(event) => setCovers(event.target.value)} />}</FormField>
                <FormField label="Note" optional className="sm:col-span-2">{(id) => <Input id={id} value={note} maxLength={500} placeholder="Such as the bank reference" onChange={(event) => setNote(event.target.value)} />}</FormField>
              </div>
            ) : (
              <FormField label="Renews on" optional hint={choice === "pro" ? "After this day the company goes back to Basic. Leave it empty for no end date." : "Only a reminder. Invoicing never stops."}>{(id) => <Input id={id} type="date" min={planToday()} value={renews} onChange={(event) => setRenews(event.target.value)} />}</FormField>
            )}
          </>}
          {(payments.data?.length ?? 0) > 0 && (
            <div><p className="mb-1 text-sm font-medium">Last payments</p><ul className="divide-y divide-border text-sm">{payments.data!.map((row) => <li key={row.id} className="flex justify-between gap-3 py-1.5"><span className="text-muted-foreground">{dayWords(row.paid_on)}, until {dayWords(row.covers_until)}</span><b className="tabular-nums">{naira(Number(row.amount))}</b></li>)}</ul></div>
          )}
          <Problem text={problem} />
          <DialogFooter className={cn("gap-2")}>
            <Button type="button" variant="outline" disabled={change.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={change.isPending}>{change.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{paying ? "Record and save" : choice === "trial" ? "Start the trial" : "Save plan"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
