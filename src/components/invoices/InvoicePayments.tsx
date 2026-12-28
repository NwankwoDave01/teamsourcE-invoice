import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, Plus, RotateCcw } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { InvoicePaymentRow } from "@/integrations/supabase/appSchema";
import { formatCurrency, formatDate } from "@/lib/format";
import { computeInvoicePaymentSummary, validatePaymentAllocation } from "@/lib/invoicePaymentStatus";
import { getInvoicePayments, PAYMENT_METHODS, recordPayment, reversePayment } from "@/lib/invoicePayments";
import { cn } from "@/lib/utils";

const today = () => {
  const now = new Date();
  return [now.getFullYear(), `${now.getMonth() + 1}`.padStart(2, "0"), `${now.getDate()}`.padStart(2, "0")].join("-");
};
const cents = (value: string | number) => Math.round(Number(value) * 100);
type PaymentForm = { requestId: string; amount: string; date: string; method: InvoicePaymentRow["method"]; reference: string; notes: string };

export interface InvoicePaymentsHandle { record: () => void }
interface InvoicePaymentsProps {
  invoiceId: string;
  invoiceStatus: string;
  invoiceType: string | null;
  invoiceTotal: string;
  currency: string;
  /** The invoice was sent to NRS as already paid. */
  markedPaid: boolean;
}

/** Payments received for this invoice. They belong to the invoice and need no accounting. */
export const InvoicePayments = forwardRef<InvoicePaymentsHandle, InvoicePaymentsProps>(function InvoicePayments({ invoiceId, invoiceStatus, invoiceType, invoiceTotal, currency, markedPaid }, ref) {
  const card = useRef<HTMLDivElement>(null);
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  const canPay = Boolean(companyId && (roles.includes("company_admin") || roles.includes("finance_officer")));
  const signed = invoiceStatus === "Signed" || invoiceStatus === "Confirmed";
  const queryKey = ["invoice-payment-history", companyId, invoiceId];
  const payments = useQuery({
    queryKey,
    enabled: canPay,
    queryFn: () => getInvoicePayments(companyId as string, invoiceId),
  });
  const [form, setForm] = useState<PaymentForm | null>(null);
  const [reversing, setReversing] = useState<InvoicePaymentRow | null>(null);
  const [reversalDate, setReversalDate] = useState(today());
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const rows = payments.data ?? [];
  const paid = (rows.filter((row) => row.status === "recorded").reduce((sum, row) => sum + cents(row.amount), 0) / 100).toFixed(2);
  const total = Number(invoiceTotal).toFixed(2);
  const summary = computeInvoicePaymentSummary(total, paid);
  const owed = cents(summary.outstandingBalance) / 100;
  const share = cents(total) > 0 ? Math.min(100, (cents(paid) / cents(total)) * 100) : 0;
  const money = (value: string | number) => formatCurrency(value, currency);

  const refresh = () => Promise.all([
    queryKey, ["invoice", invoiceId], ["invoices"], ["accounting"], ["accounting-journals"], ["accounting-report"],
  ].map((key) => queryClient.invalidateQueries({ queryKey: key })));

  const record = useMutation({
    mutationFn: async (values: PaymentForm) => {
      const check = validatePaymentAllocation({ invoiceTotal: total, alreadyPaid: paid, allocationAmount: values.amount, decimalPlaces: 2 });
      if (check.valid === false) {
        throw new Error(cents(values.amount) > cents(owed) ? `That is more than the ${money(owed)} still owed.` : check.error);
      }
      await recordPayment({ companyId: companyId as string, invoiceId, requestId: values.requestId, amount: values.amount.trim(), paymentDate: values.date, method: values.method, reference: values.reference, notes: values.notes });
    },
    onSuccess: async (_, values) => {
      setForm(null);
      setDone(`${money(values.amount)} recorded.`);
      await refresh();
    },
    onError: (e) => setError((e as Error).message),
  });
  const reverse = useMutation({
    mutationFn: async (row: InvoicePaymentRow) => {
      if (reason.trim().length < 3) throw new Error("Give a short reason, for example: cheque bounced.");
      await reversePayment({ companyId: companyId as string, paymentId: row.id, reversalDate, reason });
    },
    onSuccess: async (_, row) => {
      setReversing(null);
      setDone(`${money(row.amount)} reversed.`);
      await refresh();
    },
    onError: (e) => setError((e as Error).message),
  });

  const openForm = () => {
    setError(null); setDone(null);
    setForm({ requestId: crypto.randomUUID(), amount: owed.toFixed(2), date: today(), method: "bank_transfer", reference: "", notes: "" });
  };
  const canRecord = signed && payments.isSuccess && owed > 0;
  // The button in the panel at the top of the page. Until the payments have loaded, it shows this card instead.
  useImperativeHandle(ref, () => ({ record: () => canRecord ? openForm() : card.current?.scrollIntoView({ block: "center" }) }));

  if (!canPay || invoiceType === "380" || (!signed && rows.length === 0)) return null;

  const openReversal = (row: InvoicePaymentRow) => {
    setError(null); setDone(null); setReason(""); setReversalDate(today()); setReversing(row);
  };
  const change = (values: Partial<PaymentForm>) => setForm((current) => current && { ...current, ...values });
  const problem = error && <p role="alert" className="flex items-start gap-2 text-sm text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>;

  return (
    <Card ref={card} className="p-5 shadow-elegant-sm sm:p-6" role="region" aria-label="Payments">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold">Payments</h2>
        {canRecord && <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1.5" aria-label="Record payment" onClick={openForm}><Plus className="h-4 w-4" />Record</Button>}
      </div>

      {payments.isLoading ? (
        <p className="mt-4 flex min-h-16 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading payments…</p>
      ) : payments.isError ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-destructive">
          The payments could not be loaded.
          <Button type="button" size="sm" variant="outline" onClick={() => void payments.refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          <dl className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div><dt className="text-sm text-muted-foreground">Received</dt><dd className="text-lg font-semibold tabular-nums">{money(paid)}</dd></div>
            <div className="text-right"><dt className="text-sm text-muted-foreground">Still owed</dt><dd className="text-lg font-semibold tabular-nums">{money(owed)}</dd></div>
          </dl>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className={cn("h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none", owed > 0 ? "bg-primary" : "bg-success")} style={{ width: `${share}%` }} />
          </div>

          {done && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-success"><CheckCircle2 className="h-4 w-4 shrink-0" />{done}</p>}
          {markedPaid && owed > 0 && <p className="mt-4 rounded-md border border-warning/30 bg-warning/5 p-3 text-sm">This invoice was marked as paid when it was sent to NRS. Record the payment here so your own figures match.</p>}

          {rows.length > 0 ? (
            <ul className="mt-4 divide-y divide-border border-t border-border" aria-label="Recorded payments">
              {rows.map((row) => {
                const gone = row.status === "reversed";
                return (
                  <li key={row.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0">
                      <p className={cn("font-medium tabular-nums", gone && "text-muted-foreground line-through")}>{money(row.amount)}</p>
                      <p className="break-words text-xs text-muted-foreground">
                        {[formatDate(row.payment_date), PAYMENT_METHODS.find((item) => item.value === row.method)?.label, row.reference, row.payment_number].filter(Boolean).join(" · ")}
                      </p>
                      {row.notes && <p className="mt-0.5 break-words text-xs text-muted-foreground">{row.notes}</p>}
                      {gone && <p className="mt-0.5 break-words text-xs text-muted-foreground">Reversed {formatDate(row.reversal_date as string)}: {row.reversal_reason}</p>}
                    </div>
                    {!gone && <Button type="button" size="sm" variant="ghost" className="-mr-3 shrink-0 gap-1.5" aria-label={`Reverse ${row.payment_number}`} onClick={() => openReversal(row)}><RotateCcw className="h-3.5 w-3.5" />Reverse</Button>}
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-4 text-sm text-muted-foreground">No payments recorded yet.</p>}
        </>
      )}

      <Dialog open={Boolean(form)} onOpenChange={(open) => !open && !record.isPending && setForm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record payment</DialogTitle>
            <DialogDescription>{money(owed)} is still owed. This doesn't tell NRS. You can do that from the NRS record afterwards.</DialogDescription>
          </DialogHeader>
          {form && (
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); setError(null); record.mutate(form); }}>
              <div className="space-y-1.5"><Label htmlFor="payment-amount">Amount</Label><Input id="payment-amount" inputMode="decimal" value={form.amount} onChange={(event) => change({ amount: event.target.value })} required /></div>
              <div className="space-y-1.5"><Label htmlFor="payment-date">Date received</Label><Input id="payment-date" type="date" max={today()} value={form.date} onChange={(event) => change({ date: event.target.value })} required /></div>
              <div className="space-y-1.5"><Label htmlFor="payment-method">Paid by</Label>
                <Select value={form.method} onValueChange={(value) => change({ method: value as PaymentForm["method"] })}>
                  <SelectTrigger id="payment-method"><SelectValue /></SelectTrigger>
                  <SelectContent>{PAYMENT_METHODS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="payment-reference">Reference (optional)</Label><Input id="payment-reference" value={form.reference} onChange={(event) => change({ reference: event.target.value })} maxLength={120} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="payment-notes">Notes (optional)</Label><Textarea id="payment-notes" rows={2} value={form.notes} onChange={(event) => change({ notes: event.target.value })} maxLength={500} /></div>
              {problem && <div className="sm:col-span-2">{problem}</div>}
              <DialogFooter className="sm:col-span-2">
                <Button type="button" variant="outline" disabled={record.isPending} onClick={() => setForm(null)}>Cancel</Button>
                <Button type="submit" disabled={record.isPending}>{record.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record payment</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(reversing)} onOpenChange={(open) => !open && !reverse.isPending && setReversing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reverse {reversing && money(reversing.amount)}?</DialogTitle>
            <DialogDescription>Use this when a payment bounced, was refunded or was recorded by mistake. It stays in the list, marked as reversed.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); setError(null); if (reversing) reverse.mutate(reversing); }}>
            <div className="space-y-1.5"><Label htmlFor="reversal-date">Date</Label><Input id="reversal-date" type="date" min={reversing?.payment_date} max={today()} value={reversalDate} onChange={(event) => setReversalDate(event.target.value)} required /></div>
            <div className="space-y-1.5"><Label htmlFor="reversal-reason">Reason</Label><Textarea id="reversal-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required /></div>
            {problem}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={reverse.isPending} onClick={() => setReversing(null)}>Keep it</Button>
              <Button type="submit" variant="destructive" disabled={reverse.isPending}>{reverse.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Reverse payment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
});
