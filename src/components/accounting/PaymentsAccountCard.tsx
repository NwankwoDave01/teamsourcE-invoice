import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Landmark, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingSettings } from "@/hooks/useAccountingOperations";
import { createBankAccount, getActiveAssetAccounts, getActiveBankAccounts, setPaymentsAccount } from "@/lib/accounting/bankAccounts";

const EMPTY = { name: "", bank: "", number: "", ledger: "" };

/** Which bank or cash account customer payments go into, for the accounts only. */
export function PaymentsAccountCard() {
  const { companyId, roles } = useAuth();
  const isAdmin = roles.includes("company_admin");
  const queryClient = useQueryClient();
  const settings = useAccountingSettings();
  const accounts = useQuery({ queryKey: ["accounting", "bank-accounts", companyId], enabled: Boolean(companyId), queryFn: () => getActiveBankAccounts(companyId as string) });
  const ledgers = useQuery({ queryKey: ["accounting", "active-asset-accounts", companyId], enabled: Boolean(companyId) && isAdmin, queryFn: () => getActiveAssetAccounts(companyId as string) });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["accounting"] });

  const choose = useMutation({
    mutationFn: (id: string) => setPaymentsAccount(companyId as string, id),
    onSuccess: () => toast.success("Customer payments will go into this account"),
    onError: () => toast.error("The account could not be saved. Try again."),
    onSettled: refresh,
  });
  const ledger = form.ledger || ledgers.data?.find((row) => row.account_code === "1000")?.id || "";
  const add = useMutation({
    mutationFn: () => createBankAccount({
      companyId: companyId as string, accountName: form.name.trim(), glAccountId: ledger, currency: settings.data?.base_currency ?? "NGN",
      institutionName: form.bank.trim() || null, accountNumberMasked: form.number.trim() ? `•••• ${form.number.trim()}` : null,
    }),
    onSuccess: () => { toast.success("Account added"); setForm(EMPTY); setAdding(false); },
    onError: () => toast.error("The account could not be added. Check the details and try again."),
    onSettled: refresh,
  });

  const rows = accounts.data ?? [];
  const chosen = rows.find((row) => row.id === settings.data?.payments_bank_account_id)?.id ?? (rows.length === 1 ? rows[0].id : "");

  return (
    <section aria-labelledby="payments-account-title">
      <div className="mb-3 flex items-center gap-2"><Landmark className="h-4 w-4 text-muted-foreground" /><h2 id="payments-account-title" className="text-base font-semibold">Customer payments</h2></div>
      <Card className="space-y-4 p-4 md:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-full max-w-sm space-y-2">
            <Label htmlFor="payments-account">Payments from customers go into</Label>
            {accounts.isError ? <p role="alert" className="text-sm text-destructive">Your accounts could not be loaded. Refresh the page.</p>
              : accounts.isSuccess && rows.length === 0 ? <p className="text-sm text-muted-foreground">No bank or cash account yet. Payments you record on invoices wait here until you add one.</p>
              : (
                <Select value={chosen} onValueChange={(id) => choose.mutate(id)} disabled={!isAdmin || choose.isPending || accounts.isLoading}>
                  <SelectTrigger id="payments-account"><SelectValue placeholder="Choose an account" /></SelectTrigger>
                  <SelectContent>{rows.map((row) => <SelectItem key={row.id} value={row.id}>{[row.account_name, row.institution_name, row.account_number_masked].filter(Boolean).join(" · ")}</SelectItem>)}</SelectContent>
                </Select>
              )}
          </div>
          {isAdmin && !adding && <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add account</Button>}
        </div>
        {adding && (
          <form className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); add.mutate(); }}>
            <div className="space-y-2"><Label htmlFor="bank-name">Account name</Label><Input id="bank-name" value={form.name} placeholder="e.g. Main account" onChange={(event) => setForm({ ...form, name: event.target.value })} required /></div>
            <div className="space-y-2"><Label htmlFor="bank-bank">Bank (optional)</Label><Input id="bank-bank" value={form.bank} onChange={(event) => setForm({ ...form, bank: event.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="bank-number">Last 4 digits (optional)</Label><Input id="bank-number" inputMode="numeric" pattern="\d{4}" maxLength={4} title="4 digits" value={form.number} onChange={(event) => setForm({ ...form, number: event.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="bank-ledger">Shown in your accounts under</Label>
              <Select value={ledger} onValueChange={(value) => setForm({ ...form, ledger: value })}>
                <SelectTrigger id="bank-ledger"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{(ledgers.data ?? []).map((row) => <SelectItem key={row.id} value={row.id}>{row.account_code} · {row.account_name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" size="sm" disabled={add.isPending || !ledger}>{add.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add account</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
            </div>
          </form>
        )}
      </Card>
    </section>
  );
}
