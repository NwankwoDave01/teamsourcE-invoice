import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Landmark, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { CARD, HuePill, IconTile, Problem } from "@/components/accounting/AccountingLook";
import { FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { chartOfAccountsQueryKey } from "@/hooks/useAccountingChartOfAccounts";
import { journalListKey, useAccountingPeriods, useAccountingSettings } from "@/hooks/useAccountingOperations";
import { useBankAccounts } from "@/hooks/useLedger";
import { addBankAccount, BankNameTaken, setPaymentsAccount } from "@/lib/accounting/bankAccounts";
import { isoDay, openPeriodFor } from "@/lib/accounting/calendar";
import { accountingProblem } from "@/lib/accounting/words";
import { cn } from "@/lib/utils";

/** The bank and cash accounts money moves through, and which one customer payments go into. */
export function BankAccountsCard() {
  const { companyId, roles } = useAuth();
  const isAdmin = roles.includes("company_admin");
  const queryClient = useQueryClient();
  const settings = useAccountingSettings();
  const banks = useBankAccounts();
  const [adding, setAdding] = useState(false);
  const choose = useMutation({
    mutationFn: (id: string) => setPaymentsAccount(companyId as string, id),
    onSuccess: () => toast.success("Customer payments will go into this account"),
    onError: (error) => toast.error(accountingProblem(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["accounting"] }),
  });
  const rows = banks.data ?? [];
  // With only one account, payments go there without anyone choosing.
  const main = rows.find((row) => row.id === settings.data?.payments_bank_account_id)?.id ?? (rows.length === 1 ? rows[0].id : null);

  return (
    <section aria-labelledby="bank-accounts" className={cn(CARD, "p-5")}>
      <div className="flex items-center gap-3">
        <IconTile icon={Landmark} hue="green" /><h2 id="bank-accounts" className="flex-1 font-semibold">Bank and cash accounts</h2>
        {isAdmin && banks.isSuccess && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add</Button>}
      </div>
      {banks.isError ? <p role="alert" className="mt-3 text-sm text-destructive">Your accounts could not be loaded. Refresh the page.</p>
        : banks.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
        : rows.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">None yet. Payments you record on invoices wait outside your accounts until you add one, and expenses need one to be paid from.</p>
        : <>
          <ul className="mt-3 divide-y divide-border border-t border-border">{rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 py-3 text-sm last:pb-0">
              <div className="min-w-0 flex-1"><p className="font-semibold">{row.account_name}</p><p className="text-muted-foreground">{[row.institution_name, row.account_number_masked].filter(Boolean).join(" ") || (row.id === main ? "Customer payments go here" : "Cash or bank")}</p></div>
              {row.id === main ? <HuePill label="Customer payments go here" hue="green" />
                : isAdmin && <Button size="sm" variant="outline" disabled={choose.isPending} aria-label={`Use ${row.account_name} for customer payments`} onClick={() => choose.mutate(row.id)}>Use for payments</Button>}
            </li>
          ))}</ul>
          {!main && <p className="mt-3 text-sm text-muted-foreground">Choose which account customer payments go into. Until then they wait.</p>}
        </>}
      {adding && companyId && <AddBank companyId={companyId} currency={settings.data?.base_currency ?? "NGN"} onClose={() => setAdding(false)} />}
    </section>
  );
}

function AddBank({ companyId, currency, onClose }: { companyId: string; currency: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const periods = useAccountingPeriods();
  const [form, setForm] = useState({ name: "", bank: "", lastFour: "", inIt: "", since: isoDay(new Date()) });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => { setProblem(null); setForm({ ...form, [key]: event.target.value }); };
  const inIt = Number(form.inIt.replace(/,/g, "") || 0);
  const month = openPeriodFor(periods.data ?? [], form.since);
  const add = useMutation({
    mutationFn: () => addBankAccount(companyId, { ...form, name: form.name.trim(), currency, inIt }),
    onSuccess: () => { toast.success(`${form.name.trim()} added`); onClose(); },
    onError: (error) => setProblem(error instanceof BankNameTaken ? error.message : accountingProblem(error)),
    onSettled: () => Promise.all([["accounting"], ["accounting-report"], chartOfAccountsQueryKey(companyId), journalListKey(companyId)].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !add.isPending) onClose(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-lg">
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (add.isPending) return;
          if (!form.name.trim()) { setProblem("Give the account a name."); return; }
          if (!(inIt >= 0) || Math.round(inIt * 100) !== Number((inIt * 100).toFixed(4))) { setProblem("Enter the money in it as a number, such as 250000."); return; }
          if (inIt > 0 && !month.period) { setProblem(month.problem); return; }
          add.mutate();
        }}>
          <DialogHeader><DialogTitle>Add a bank or cash account</DialogTitle><DialogDescription>For your own records. We never connect to your bank.</DialogDescription></DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Name" className="sm:col-span-2">{(id) => <Input id={id} required maxLength={80} value={form.name} placeholder="Such as: GTBank, or Petty cash" onChange={set("name")} />}</FormField>
            <FormField label="Bank" optional>{(id) => <Input id={id} maxLength={80} value={form.bank} onChange={set("bank")} />}</FormField>
            <FormField label="Last 4 digits" optional>{(id) => <Input id={id} inputMode="numeric" pattern="\d{4}" maxLength={4} title="4 digits" value={form.lastFour} onChange={set("lastFour")} />}</FormField>
            <FormField label="Money already in it" optional>{(id) => <Input id={id} inputMode="decimal" value={form.inIt} onChange={set("inIt")} />}</FormField>
            <FormField label="On which date?">{(id) => <Input id={id} type="date" required value={form.since} onChange={set("since")} />}</FormField>
          </div>
          {inIt > 0 && <p className="text-sm text-muted-foreground">Leave out customer payments you have recorded on invoices. They are added by themselves.</p>}
          <Problem text={problem} />
          <DialogFooter><Button type="button" variant="outline" disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" disabled={add.isPending}>{add.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add account</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
