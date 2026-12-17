import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, Plus, RotateCcw } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Link } from "react-router-dom";
import { useInvoiceAccountingPosting } from "@/hooks/useInvoiceAccountingPosting";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency, formatDate } from "@/lib/format";
import Decimal from "decimal.js";
import { computeInvoicePaymentSummary, validatePaymentAllocation } from "@/lib/invoicePaymentStatus";
import { getAccountingSettings } from "@/lib/accounting/operations";
import {
  createBankAccount,
  getActiveAssetAccounts,
  getActiveBankAccounts,
  getInvoicePaymentHistory,
  recordInvoicePayment,
  reverseCustomerPayment,
  type CustomerPaymentMethod,
} from "@/lib/accounting/payments";

const METHODS: { value: CustomerPaymentMethod; label: string }[] = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
  { value: "pos", label: "POS" },
  { value: "other", label: "Other" },
];
const PreciseDecimal = Decimal.clone({ precision: 50 });

const today = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  const day = `${now.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const paymentHistoryKey = (companyId: string | null, invoiceId: string) => ["invoice-payment-history", companyId, invoiceId] as const;
const bankAccountsKey = (companyId: string | null) => ["accounting", "bank-accounts", companyId] as const;

export function InvoicePayments({ invoiceId, invoiceStatus, invoiceTotal, currency }: {
  invoiceId: string;
  invoiceStatus: string;
  invoiceTotal: string;
  currency: string;
}) {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  const canPay = Boolean(companyId && (roles.includes("company_admin") || roles.includes("finance_officer")));
  const canSetUpBank = Boolean(companyId && roles.includes("company_admin"));
  const eligible = invoiceStatus === "Signed" || invoiceStatus === "Confirmed";
  const postingQuery = useInvoiceAccountingPosting(invoiceId);
  const ledgerPosted = postingQuery.data?.hasPostedJournal === true;
  const postingQueue = postingQuery.data?.queue;
  const historyQuery = useQuery({
    queryKey: paymentHistoryKey(companyId, invoiceId),
    enabled: Boolean(companyId && canPay),
    queryFn: () => getInvoicePaymentHistory(companyId as string, invoiceId),
  });
  const bankQuery = useQuery({
    queryKey: bankAccountsKey(companyId),
    enabled: Boolean(companyId && canPay),
    queryFn: () => getActiveBankAccounts(companyId as string),
  });
  const settingsQuery = useQuery({
    queryKey: ["accounting", "settings", companyId],
    enabled: Boolean(companyId && canPay),
    queryFn: () => getAccountingSettings(companyId as string),
  });
  const assetAccountsQuery = useQuery({
    queryKey: ["accounting", "active-asset-accounts", companyId],
    enabled: Boolean(companyId && canSetUpBank),
    queryFn: () => getActiveAssetAccounts(companyId as string),
  });
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(today());
  const [method, setMethod] = useState<CustomerPaymentMethod>("bank_transfer");
  const [bankAccountId, setBankAccountId] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [reversalId, setReversalId] = useState("");
  const [reversalDate, setReversalDate] = useState(today());
  const [reversalReason, setReversalReason] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [accountName, setAccountName] = useState("");
  const [institution, setInstitution] = useState("");
  const [maskedNumber, setMaskedNumber] = useState("");
  const [glAccountId, setGlAccountId] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  useEffect(() => {
    if (bankQuery.data?.length === 1 && bankQuery.data[0].id !== bankAccountId) {
      setBankAccountId(bankQuery.data[0].id);
    }
    if (bankQuery.data && !bankQuery.data.some((account) => account.id === bankAccountId)) {
      if (bankQuery.data.length !== 1) setBankAccountId("");
    }
  }, [bankQuery.data, bankAccountId]);

  const summary = useMemo(() => computeInvoicePaymentSummary(invoiceTotal,
    (historyQuery.data ?? []).filter((row) => row.status === "confirmed")
      .reduce((sum, row) => sum.plus(row.allocated_amount), new PreciseDecimal(0)).toFixed()), [historyQuery.data, invoiceTotal]);
  const baseCurrency = settingsQuery.data?.base_currency ?? "";
  const paymentCurrencyReady = Boolean(baseCurrency) && baseCurrency.toUpperCase() === currency.toUpperCase();
  const decimalPlaces = Math.min(4, settingsQuery.data?.decimal_places ?? 2);

  const invalidatePaymentData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["invoice", invoiceId] }),
      queryClient.invalidateQueries({ queryKey: ["invoices"] }),
      queryClient.invalidateQueries({ queryKey: paymentHistoryKey(companyId, invoiceId) }),
      queryClient.invalidateQueries({ queryKey: ["accounting-report", "accounting_receivables_aging", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-journals", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["accounting", "invoice-posting", companyId, invoiceId] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-report"] }),
    ]);
  };

  const paymentMutation = useMutation({
    mutationFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      if (!canPay) throw new Error("You do not have permission to record invoice payments.");
      if (!eligible) throw new Error("Payments can be recorded only for Signed or Confirmed invoices.");
      if (!ledgerPosted) throw new Error("The invoice must have a posted accounting journal before a customer payment can be recorded.");
      if (!settingsQuery.data?.base_currency || settingsQuery.data.base_currency.toUpperCase() !== currency.toUpperCase()) {
        throw new Error("Invoice payments must use the company’s configured base currency.");
      }
      if (!bankAccountId || !(bankQuery.data ?? []).some((account) => account.id === bankAccountId)) {
        throw new Error("Select an active bank or cash account for this company.");
      }
      const validation = validatePaymentAllocation({ invoiceTotal, alreadyPaid: summary.amountPaid, allocationAmount: amount, decimalPlaces });
      if (validation.valid === false) throw new Error(validation.error);
      if (!paymentDate) throw new Error("Payment date is required.");
      return recordInvoicePayment({
        companyId, invoiceId, amount: amount.trim(), paymentDate, paymentMethod: method, bankAccountId,
        reference: reference.trim() || null, notes: notes.trim() || null,
      });
    },
    onSuccess: async () => {
      setErrorMessage(null);
      setAmount(""); setReference(""); setNotes("");
      await invalidatePaymentData();
    },
    onError: (error) => setErrorMessage(error instanceof Error ? error.message : "Payment could not be recorded."),
  });

  const reversalMutation = useMutation({
    mutationFn: async () => {
      if (!companyId || !canPay) throw new Error("You do not have permission to reverse payments.");
      if (!reversalDate || reversalReason.trim().length < 3) throw new Error("Enter a reversal date and a reason of at least 3 characters.");
      const payment = historyQuery.data?.find((row) => row.id === reversalId && row.status === "confirmed");
      if (!payment) throw new Error("Only confirmed payments can be reversed.");
      return reverseCustomerPayment({ companyId, paymentId: reversalId, reversalDate, reason: reversalReason.trim() });
    },
    onSuccess: async () => {
      setReversalId(""); setReversalReason(""); setErrorMessage(null);
      await invalidatePaymentData();
    },
    onError: (error) => setErrorMessage(error instanceof Error ? error.message : "Payment reversal could not be completed."),
  });

  const bankSetupMutation = useMutation({
    mutationFn: async () => {
      if (!companyId || !canSetUpBank) throw new Error("A company administrator must configure bank or cash accounts.");
      if (!accountName.trim() || !glAccountId) throw new Error("Enter an account name and select an active asset ledger account.");
      return createBankAccount({
        companyId, accountName: accountName.trim(), glAccountId, currency: (settingsQuery.data?.base_currency ?? "").toUpperCase(),
        institutionName: institution.trim() || null, accountNumberMasked: maskedNumber.trim() || null,
      });
    },
    onSuccess: async () => {
      setAccountName(""); setInstitution(""); setMaskedNumber(""); setGlAccountId(""); setSetupOpen(false);
      await queryClient.invalidateQueries({ queryKey: bankAccountsKey(companyId) });
    },
    onError: (error) => setErrorMessage(error instanceof Error ? error.message : "Bank account could not be configured."),
  });

  if (!canPay) return null;
  const activeAccounts = bankQuery.data ?? [];

  return (
    <Card className="p-4 shadow-elegant-sm md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Payments</h2>
          <p className="mt-1 text-sm text-muted-foreground">Confirmed allocations determine this invoice’s paid amount.</p>
        </div>
        <div className="text-right text-sm">
          {historyQuery.isLoading || historyQuery.isError ? <p className="text-muted-foreground">Balance {historyQuery.isLoading ? "loading…" : "unavailable"}</p> : <>
            <p>Paid <strong>{formatCurrency(summary.amountPaid, currency, decimalPlaces)}</strong></p>
            <p className="text-muted-foreground">Outstanding <strong className="text-foreground">{formatCurrency(summary.outstandingBalance, currency, decimalPlaces)}</strong></p>
          </>}
        </div>
      </div>

      {historyQuery.isLoading ? (
        <div className="flex min-h-20 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading payment history…</div>
      ) : historyQuery.isError ? (
        <p role="alert" className="mt-4 text-sm text-destructive">Payment history could not be loaded. Refresh before recording or reversing a payment.</p>
      ) : historyQuery.data?.length ? (
            <div className="mt-4 overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
                  <th className="px-3 py-2">Payment</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Allocated</th><th className="px-3 py-2">Method / reference</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Action</th>
                </tr></thead>
                <tbody className="divide-y divide-border">{historyQuery.data.map((payment) => (
                  <tr key={payment.id}>
                    <td className="px-3 py-3 font-medium">{payment.payment_number}</td>
                    <td className="px-3 py-3">{formatDate(payment.payment_date)}</td>
                    <td className="px-3 py-3">{formatCurrency(payment.allocated_amount, currency, decimalPlaces)}</td>
                    <td className="px-3 py-3">{METHODS.find((item) => item.value === payment.payment_method)?.label ?? payment.payment_method}{payment.reference && <span className="block text-xs text-muted-foreground">{payment.reference}</span>}</td>
                    <td className="px-3 py-3 capitalize">{payment.status}</td>
                    <td className="px-3 py-3">{payment.status === "confirmed" && <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => { setReversalId(payment.id); setErrorMessage(null); }}><RotateCcw className="h-3.5 w-3.5" />Reverse</Button>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="mt-4 rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">No payments have been allocated to this invoice.</p>}

          {bankQuery.isLoading && <p className="mt-4 flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading active bank accounts…</p>}
          {bankQuery.isError && <p role="alert" className="mt-4 text-sm text-destructive">Bank accounts could not be loaded. Payment entry is unavailable until refreshed.</p>}
          {settingsQuery.isLoading && <p className="mt-2 flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading company payment settings…</p>}
          {settingsQuery.isError && <p role="alert" className="mt-4 text-sm text-destructive">Company payment settings could not be loaded. Payment entry is unavailable until refreshed.</p>}

          {!eligible && <p className="mt-4 text-sm text-muted-foreground">Payment entry is available after the invoice is Signed or Confirmed and posted to accounting.</p>}
          {eligible && postingQuery.isLoading && <p className="mt-4 flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Verifying the posted invoice journal…</p>}
          {eligible && postingQuery.isError && <p role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">The accounting ledger status cannot be verified. Payment entry is locked until the status can be confirmed. Refresh this invoice before recording a receipt.</p>}
          {eligible && !postingQuery.isLoading && !postingQuery.isError && !ledgerPosted && <div role="alert" className="mt-4 rounded-md border border-amber-300/60 bg-amber-50/50 p-3 text-sm dark:bg-amber-950/20">
            <p className="font-medium">Payment entry is locked until the invoice journal is posted.</p>
            {postingQueue?.last_error && <p className="mt-1 text-muted-foreground">Posting error: {postingQueue.last_error}</p>}
            {postingQueue?.status === "queued" || postingQueue?.status === "processing"
              ? <p className="mt-1 text-muted-foreground">Accounting posting is still in progress. Return when the journal is posted.</p>
              : <p className="mt-1 text-muted-foreground">Resolve the accounting posting issue in the status panel before recording a customer receipt.</p>}
            {postingQueue?.last_error?.toLowerCase().includes("insufficient stock") && <Button asChild size="sm" variant="outline" className="mt-3"><Link to={"/app/accounting/inventory-openings?invoiceId=" + invoiceId}>Review inventory opening</Link></Button>}
          </div>}
          {eligible && settingsQuery.data && baseCurrency && !paymentCurrencyReady && <p role="alert" className="mt-4 text-sm text-muted-foreground">Payments are currently supported in the company base currency ({baseCurrency}); this invoice uses {currency}.</p>}
          {eligible && !bankQuery.isLoading && !bankQuery.isError && paymentCurrencyReady && activeAccounts.length === 0 && <div className="mt-4 flex flex-col items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50/50 p-3 text-sm dark:bg-amber-950/20">
            <p className="font-medium">No active bank or cash account is configured.</p>
            <p className="text-muted-foreground">Configure a company account and its active asset ledger mapping before recording a payment.</p>
            {canSetUpBank ? <Button type="button" size="sm" variant="outline" onClick={() => setSetupOpen((open) => !open)}><Plus className="mr-1.5 h-4 w-4" />Configure account</Button> : <p className="text-xs">Ask a company administrator to configure an account.</p>}
          </div>}

          {setupOpen && canSetUpBank && !assetAccountsQuery.isLoading && <form className="mt-4 grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); bankSetupMutation.mutate(); }}>
            <div className="space-y-1.5"><Label htmlFor="payment-bank-name">Account name</Label><Input id="payment-bank-name" value={accountName} onChange={(event) => setAccountName(event.target.value)} required /></div>
            <div className="space-y-1.5"><Label htmlFor="payment-bank-ledger">Asset ledger account</Label><Select value={glAccountId} onValueChange={setGlAccountId}><SelectTrigger id="payment-bank-ledger"><SelectValue placeholder="Select active asset" /></SelectTrigger><SelectContent>{(assetAccountsQuery.data ?? []).map((account) => <SelectItem key={account.id} value={account.id}>{account.account_code} · {account.account_name}</SelectItem>)}</SelectContent></Select>{assetAccountsQuery.isError && <p className="text-xs text-destructive">Ledger accounts could not be loaded.</p>}</div>
            <div className="space-y-1.5"><Label htmlFor="payment-bank-institution">Institution (optional)</Label><Input id="payment-bank-institution" value={institution} onChange={(event) => setInstitution(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="payment-bank-mask">Masked account number (optional)</Label><Input id="payment-bank-mask" value={maskedNumber} onChange={(event) => setMaskedNumber(event.target.value)} placeholder="e.g. •••• 1234" /></div>
            <p className="text-xs text-muted-foreground sm:col-span-2">Currency: {baseCurrency || currency}. Account records are created through the authorized accounting RPC.</p>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit" size="sm" disabled={bankSetupMutation.isPending}>{bankSetupMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save account</Button><Button type="button" size="sm" variant="outline" onClick={() => setSetupOpen(false)}>Cancel</Button></div>
          </form>}

          {eligible && ledgerPosted && !historyQuery.isError && !postingQuery.isError && !bankQuery.isLoading && !bankQuery.isError && !settingsQuery.isLoading && !settingsQuery.isError && paymentCurrencyReady && activeAccounts.length > 0 && new PreciseDecimal(summary.outstandingBalance).gt(0) && <form className="mt-5 grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); setErrorMessage(null); paymentMutation.mutate(); }}>
            <h3 className="text-sm font-semibold sm:col-span-2">Record a payment</h3>
            <div className="space-y-1.5"><Label htmlFor="payment-amount">Amount</Label><Input id="payment-amount" type="text" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required aria-describedby="payment-balance-hint"/><p id="payment-balance-hint" className="text-xs text-muted-foreground">Outstanding: {formatCurrency(summary.outstandingBalance, currency, decimalPlaces)} · Up to {decimalPlaces} decimal places</p></div>
            <div className="space-y-1.5"><Label htmlFor="payment-date">Payment date</Label><Input id="payment-date" type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} required /></div>
            <div className="space-y-1.5"><Label>Payment method</Label><Select value={method} onValueChange={(value) => setMethod(value as CustomerPaymentMethod)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{METHODS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Bank / cash account</Label><Select value={bankAccountId} onValueChange={setBankAccountId}><SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger><SelectContent>{activeAccounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.account_name}{account.institution_name ? ` · ${account.institution_name}` : ""}{account.account_number_masked ? ` · ${account.account_number_masked}` : ""}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="payment-reference">Reference (optional)</Label><Input id="payment-reference" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} /></div>
            <div className="space-y-1.5"><Label htmlFor="payment-notes">Notes (optional)</Label><Textarea id="payment-notes" value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} maxLength={500} /></div>
            <div className="sm:col-span-2"><Button type="submit" disabled={paymentMutation.isPending || bankQuery.isFetching}>{paymentMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record payment</Button></div>
          </form>}

      {!historyQuery.isError && reversalId && <form className="mt-4 grid gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); setErrorMessage(null); reversalMutation.mutate(); }}>
        <div className="sm:col-span-2"><h3 className="text-sm font-semibold">Reverse payment {historyQuery.data?.find((row) => row.id === reversalId)?.payment_number}</h3><p className="mt-1 text-xs text-muted-foreground">This creates an accounting journal reversal and retains the payment record.</p></div>
        <div className="space-y-1.5"><Label htmlFor="payment-reversal-date">Reversal date</Label><Input id="payment-reversal-date" type="date" value={reversalDate} onChange={(event) => setReversalDate(event.target.value)} required /></div>
        <div className="space-y-1.5"><Label htmlFor="payment-reversal-reason">Reason</Label><Textarea id="payment-reversal-reason" value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} minLength={3} maxLength={500} required rows={2} /></div>
        <div className="flex gap-2 sm:col-span-2"><Button type="submit" variant="destructive" disabled={reversalMutation.isPending}>{reversalMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm reversal</Button><Button type="button" variant="outline" onClick={() => setReversalId("")}>Cancel</Button></div>
      </form>}

      {errorMessage && <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{errorMessage}</p>}
      {paymentMutation.isSuccess && <p role="status" className="mt-3 text-sm text-emerald-700">Payment recorded and accounting journal posted.</p>}
      {reversalMutation.isSuccess && <p role="status" className="mt-3 text-sm text-emerald-700">Payment reversed and accounting journal reversal posted.</p>}
    </Card>
  );
}
