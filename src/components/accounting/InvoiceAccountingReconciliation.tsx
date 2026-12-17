import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, RotateCw } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Link } from "react-router-dom";
import { useInvoiceAccountingPosting } from "@/hooks/useInvoiceAccountingPosting";
import { supabase } from "@/integrations/supabase/client";
import type { AccountingReconciliationStatus, NrsInvoicePaymentStatus } from "@/integrations/supabase/appSchema";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export function InvoiceAccountingReconciliation({
  invoiceId,
  nrsPaymentStatus,
  reconciliationStatus,
  invoiceStatus,
}: {
  invoiceId: string;
  nrsPaymentStatus: NrsInvoicePaymentStatus;
  reconciliationStatus: AccountingReconciliationStatus;
  invoiceStatus: string;
}) {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  const canRetry = Boolean(companyId && (roles.includes("company_admin") || roles.includes("finance_officer")));
  const postingQuery = useInvoiceAccountingPosting(invoiceId);
  const retryMutation = useMutation<"posted" | "queued", Error>({
    mutationFn: async () => {
      if (!companyId || !canRetry) throw new Error("You do not have permission to retry accounting posting.");
      const { data, error } = await supabase.rpc("accounting_retry_invoice_posting", {
        p_company_id: companyId,
        p_invoice_id: invoiceId,
      });
      if (error) throw error;
      if (!data || typeof data !== "object" || Array.isArray(data) || !("ok" in data) || data.ok !== true) {
        throw new Error("Accounting posting retry did not complete.");
      }
      if (!("status" in data) || (data.status !== "queued" && data.status !== "posted")) {
        throw new Error("Accounting posting retry did not return a valid status.");
      }
      return data.status;
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["accounting", "invoice-posting", companyId, invoiceId] }),
        queryClient.invalidateQueries({ queryKey: ["invoice", invoiceId] }),
        queryClient.invalidateQueries({ queryKey: ["invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["accounting-journals", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["accounting-report"] }),
      ]);
    },
  });

  const posting = postingQuery.data?.queue;
  const hasPostedJournal = postingQuery.data?.hasPostedJournal === true;
  const signed = invoiceStatus === "Signed" || invoiceStatus === "Confirmed";
  if (!signed && nrsPaymentStatus !== "PAID") return null;

  return (
    <Card className="p-4 shadow-elegant-sm" aria-live="polite">
      <h2 className="text-base font-semibold">NRS and accounting status</h2>
      <p className="mt-1 text-sm text-muted-foreground">NRS payment status: <strong className="text-foreground">{nrsPaymentStatus}</strong>. Accounting payments and journals are tracked separately.</p>
      {nrsPaymentStatus === "PAID" && reconciliationStatus !== "reconciled" && (
        <p className="mt-3 flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50/50 p-3 text-sm dark:bg-amber-950/20">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>NRS marks this invoice PAID, but confirmed accounting payment allocations with posted journals do not yet cover the invoice total. Reconciliation is required; no accounting payment was created from the NRS status.</span>
        </p>
      )}
      {postingQuery.isLoading && canRetry && <p className="mt-3 flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking accounting posting…</p>}
      {postingQuery.isError && <p role="alert" className="mt-3 text-sm text-destructive">Accounting posting status is unavailable. Refresh to check whether the invoice journal was created.</p>}
      {posting?.status === "queued" && <p className="mt-3 text-sm text-muted-foreground">Accounting posting is queued for the worker.</p>}
      {(posting?.status === "failed" || posting?.status === "dead_letter") && (
        <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <p role="alert" className="font-medium">Accounting posting needs attention. NRS status and signature are unchanged.</p>
          <p className="mt-1 text-muted-foreground">{posting.status === "dead_letter" ? "Automatic retries are exhausted." : `Attempt ${posting.attempts}.`} Resolve the failed posting requirement, then queue a manual retry. NRS signing and the IRN remain unchanged.</p>
          {posting.last_error && <p className="mt-2 rounded-md bg-background/70 p-2 text-xs text-destructive">Reason: {posting.last_error}</p>}
          {posting.last_error?.toLowerCase().includes("insufficient stock") && <Button asChild type="button" size="sm" className="mt-3" variant="outline"><Link to={"/app/accounting/inventory-openings?invoiceId=" + invoiceId}>Review inventory opening</Link></Button>}
          {canRetry && <Button type="button" size="sm" className="mt-3" variant="outline" disabled={retryMutation.isPending} onClick={() => retryMutation.mutate()}>
            {retryMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCw className="mr-2 h-4 w-4" />}Retry accounting posting
          </Button>}
          {retryMutation.isError && <p role="alert" className="mt-2 text-sm text-destructive">Accounting retry failed. The NRS signature remains intact; resolve the accounting issue and try again.</p>}
        </div>
      )}
      {retryMutation.isSuccess && <p role="status" className="mt-3 text-sm text-emerald-700">{retryMutation.data === "posted" ? "The accounting journal was already posted; the queue is reconciled." : "Accounting posting retry queued. The worker will process it."} NRS payment status remains unchanged.</p>}
      {hasPostedJournal && <p className="mt-3 text-sm text-muted-foreground">Invoice posting journal is recorded. Customer payment receipts remain a separate accounting process.</p>}
    </Card>
  );
}
