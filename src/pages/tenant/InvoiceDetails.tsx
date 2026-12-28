import { useParams, Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Download,
  Loader2,
  Pencil,
  Printer,
  Send,
  XCircle,
  FileJson,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { PaymentStatusBadge } from "@/components/shared/PaymentStatusBadge";
import { InvoicePayments } from "@/components/accounting/InvoicePayments";
import { InvoiceAccountingReconciliation } from "@/components/accounting/InvoiceAccountingReconciliation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  useInvoice,
  useReopenRejectedInvoice,
  useUpdateInvoiceStatus,
  useCustomer,
  useCurrentCompany,
  INVOICE_STATUSES,
  type DBInvoiceStatus,
} from "@/hooks/useCompanyData";
import { formatCurrency, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { NrsPayloadPreviewDialog } from "@/components/nrs/NrsPayloadPreviewDialog";
import { NrsRecordCard } from "@/components/nrs/NrsRecordCard";
import { InvoiceRejectionNotice } from "@/components/nrs/InvoiceRejectionNotice";
import { canReopenRejected } from "@/lib/nrs/invoiceProtection";
import { currentNrsPayment, isResultUnknown, isSignedByNrs, NRS_PAYMENT_LABELS } from "@/lib/nrs/invoiceRecord";
import { useNrsRecord } from "@/hooks/useNrsRecord";
import { useNrsCheck } from "@/hooks/useNrsCheck";
import { useNrsSubmit } from "@/hooks/useNrsSubmit";
import { useAuth } from "@/contexts/AuthContext";
import { useNrsSubmissionHistory } from "@/hooks/useNrsSubmissionHistory";
import { hasDeviceAttempt, submissionBlockReason } from "@/lib/nrs/submissionSafety";
import { resolveQrImageSource } from "@/lib/nrs/qrDisplay";
import type { SubmitResult } from "@/lib/nrs/submitContract";
import { SubmissionBadge, submissionLabel } from "@/components/shared/SubmissionBadge";
import { submissionRepeatsStatus } from "@/lib/invoiceBadges";
import { downloadInvoicePdf } from "@/lib/pdfExport";
import { PrintableInvoice, type PrintableInvoiceData } from "@/components/shared/PrintableInvoice";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const NEXT_STATUS: Partial<Record<DBInvoiceStatus, DBInvoiceStatus>> = {
  Draft: "Ready",
  "In Review": "Ready",
  Approved: "Ready",
};

const NEXT_LABEL: Partial<Record<DBInvoiceStatus, string>> = {
  Draft: "Mark as ready",
  "In Review": "Mark as ready",
  Approved: "Mark as ready",
  Ready: "Validate & sign (NRS sandbox)",
};

const MANUAL_REJECTION_STATUSES: readonly DBInvoiceStatus[] = [
  "Draft",
  "In Review",
  "Approved",
  "Ready",
];

export default function InvoiceDetails() {
  const { id } = useParams();
  const { data: invoice, isLoading, isError, isFetching, refetch: refetchInvoice } = useInvoice(id);
  const { data: nrsIssues } = useNrsCheck(invoice);
  const { data: original } = useInvoice(invoice?.original_invoice_id ?? undefined);
  const { data: customer } = useCustomer(invoice?.customer_id ?? undefined);
  const { data: company } = useCurrentCompany();
  const updateStatus = useUpdateInvoiceStatus();
  const reopenRejected = useReopenRejectedInvoice();
  const navigate = useNavigate();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<SubmitResult | null>(null);
  const submitToNrs = useNrsSubmit();
  let user: ReturnType<typeof useAuth>["user"] = null;
  let companyId: string | null = null;
  let roles: string[] = [];
  let isSuperAdmin = false;
  try {
    const auth = useAuth();
    user = auth.user;
    companyId = auth.companyId;
    roles = (auth.roles as string[]) ?? [];
    isSuperAdmin = auth.isSuperAdmin ?? false;
  } catch {
    // Graceful fallback when rendered without AuthProvider
  }
  const isStaff = roles.includes("staff_user") && !roles.includes("company_admin") && !roles.includes("finance_officer") && !isSuperAdmin;
  const canManage = isSuperAdmin || roles.includes("company_admin") || roles.includes("finance_officer") || (!isStaff && roles.length === 0);
  const history = useNrsSubmissionHistory();
  const nrsRecord = useNrsRecord(companyId, invoice?.id, Boolean(invoice && (isSignedByNrs(invoice) || isResultUnknown(invoice))));
  const nrsChecks = nrsRecord.data?.checks ?? [];
  const nrsUpdates = nrsRecord.data?.updates ?? [];
  const [confirmReject, setConfirmReject] = useState(false);
  const printableInvoice: PrintableInvoiceData | null = invoice
    ? {
        ...invoice,
        customer_tin: customer?.tin ?? null,
        customer_address: customer?.address_line1 ?? null,
      }
    : null;

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!invoice && isError) {
    return <LoadError subject="this invoice" onRetry={() => void refetchInvoice()} retrying={isFetching} className="min-h-64" />;
  }

  if (!invoice) {
    return (
      <div className="p-12 text-center">
        <p className="text-base font-semibold">Invoice not found</p>
        <p className="mt-1 text-sm text-muted-foreground">It may have been deleted or you don't have access.</p>
        <Button asChild variant="outline" size="sm" className="mt-4">
          <Link to="/app/invoices">
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back to invoices
          </Link>
        </Button>
      </div>
    );
  }

  const nrsPayment = currentNrsPayment(invoice, nrsChecks, nrsUpdates);
  const workflow = INVOICE_STATUSES.filter((s) => ["Draft", "Ready"].includes(s));
  const currentIdx = ["Draft", "In Review", "Approved"].includes(invoice.status)
    ? 0
    : ["Ready", "Submitted", "Validated", "Signed", "Confirmed"].includes(invoice.status)
      ? workflow.indexOf("Ready")
      : -1;
  const nextStatus = NEXT_STATUS[invoice.status];
  const nextLabel = NEXT_LABEL[invoice.status];
  const blocked = submissionBlockReason(invoice, companyId, history.isSuccess && !history.isFetching ? history.data : undefined, hasDeviceAttempt(user?.id, companyId, invoice.id, invoice.nrs_reopen_count ?? 0));

  const problems = (nrsIssues ?? []).filter((issue) => issue.severity === "error");
  const warnings = (nrsIssues ?? []).filter((issue) => issue.severity === "warning");

  const advance = async () => {
    if (!canManage) {
      toast.error("Staff users cannot submit invoices or elevate invoice status.");
      return;
    }
    if (invoice.status === "Ready") {
      if (blocked) { toast.error(blocked); return; }
      setSubmitting(true);
      try {
        const res = await submitToNrs(invoice.id);
        setLastResult(res);
        await refetchInvoice();
        if (res.kind === "success") toast.success(res.message);
        else if (res.kind === "rejected" || res.kind === "failed") toast.error(res.message, { description: res.details ?? undefined });
        else toast.warning(res.message, { description: res.details ?? undefined });
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (!nextStatus) return;
    try {
      await updateStatus.mutateAsync({ id: invoice.id, status: nextStatus });
      toast.success(`Invoice marked as ${nextStatus}`);
    } catch (e: unknown) {
      toast.error("Failed to update status", { description: (e as Error).message });
    }
  };

  const fixAndResend = async () => {
    try {
      await reopenRejected.mutateAsync(invoice.id);
      toast.success(`${invoice.number} is a draft again. Correct it, mark it as ready, then send it.`);
      navigate(`/app/invoices/${invoice.id}/edit`);
    } catch (e: unknown) {
      toast.error("This invoice could not be reopened", { description: (e as Error).message });
    }
  };

  const performReject = async () => {
    if (!canManage || !MANUAL_REJECTION_STATUSES.includes(invoice.status)) {
      toast.error("Only managers can reject invoices before NRS submission.");
      return;
    }
    try {
      await updateStatus.mutateAsync({ id: invoice.id, status: "Rejected" });
      toast.success("Invoice rejected");
    } catch (e: unknown) {
      toast.error("Failed to update status", { description: (e as Error).message });
    } finally {
      setConfirmReject(false);
    }
  };

  const lines = invoice.lines ?? [];
  const persistedInvoice = invoice as typeof invoice & {
    qr_code?: string | null;
    qr_code_data?: string | null;
    csid?: string | null;
  };
  const qrImageSource = resolveQrImageSource(persistedInvoice.qr_code, persistedInvoice.qr_code_data);
  const hasPersistedQrField = Boolean(persistedInvoice.qr_code ?? persistedInvoice.qr_code_data);
  const csid = typeof persistedInvoice.csid === "string" && persistedInvoice.csid.trim() ? persistedInvoice.csid.trim() : null;

  return (
    <div>
      <div className="print-only">
        {printableInvoice && <PrintableInvoice invoices={[printableInvoice]} company={company} />}
      </div>
      <div className="screen-only">
        <PageHeader
          title={invoice.number}
        description={`Issued to ${invoice.customer_name}`}
        breadcrumbs={[{ label: "Invoices" }, { label: invoice.number }]}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/app/invoices">
                <ArrowLeft className="mr-1.5 h-4 w-4" />
                Back
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.print();
                }
              }}
            >
              <Printer className="h-4 w-4" />
              Print
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                downloadInvoicePdf(invoice, company);
                toast.success(`Downloaded PDF for ${invoice.number}`);
              }}
            >
              <Download className="h-4 w-4" />
              PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPreviewOpen(true)}
              className="gap-1.5"
            >
              <FileJson className="h-4 w-4" />
              Preview what NRS receives
            </Button>
            {canManage && invoice.status !== "Confirmed" && invoice.status !== "Rejected" && (nextStatus || invoice.status === "Ready") && (
              <Button size="sm" onClick={advance} disabled={updateStatus.isPending || submitting || (invoice.status === "Ready" && (Boolean(blocked) || problems.length > 0))} className="gap-1.5">
                <Send className="h-4 w-4" />
                {nextLabel}
              </Button>
            )}
            {canManage && canReopenRejected(invoice) && (
              <Button size="sm" onClick={fixAndResend} disabled={reopenRejected.isPending} className="gap-1.5">
                {reopenRejected.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                Fix and resend
              </Button>
            )}
          </>
        }
      />

      {isError && <RefreshFailedNotice subject="this invoice" onRetry={() => void refetchInvoice()} retrying={isFetching} className="mx-4 mt-4 md:mx-8" />}
      <div className="grid grid-cols-1 gap-6 p-4 md:px-8 md:py-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card className="p-4 shadow-elegant-sm sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Invoice</p>
                <h2 className="text-xl font-semibold">{invoice.number}</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  <StatusBadge status={invoice.status} />
                  <PaymentStatusBadge status={(invoice as { payment_status?: string | null }).payment_status} />
                  <span className="rounded-full border px-2.5 py-0.5 text-xs">Payment at NRS: {NRS_PAYMENT_LABELS[nrsPayment]}</span>
                  {!submissionRepeatsStatus(invoice.status, (invoice as { submission_status?: string | null }).submission_status) && (
                    <SubmissionBadge status={(invoice as { submission_status?: string | null }).submission_status} showUnknown />
                  )}
                </div>
              </div>
              <div className="min-w-0 text-sm sm:max-w-[45%] sm:text-right">
                <p className="text-muted-foreground">IRN</p>
                <p className="break-all font-mono text-xs">{invoice.irn ?? "Not yet assigned"}</p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-6">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Bill from</p>
                <p className="mt-1 font-medium">{company?.name ?? "—"}</p>
                <p className="text-sm text-muted-foreground">TIN: {company?.tin ?? "—"}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Bill to</p>
                <p className="mt-1 font-medium">{invoice.customer_name}</p>
                {customer?.city && <p className="text-sm text-muted-foreground">{customer.city}</p>}
                {customer?.tin && <p className="text-sm text-muted-foreground">TIN: {customer.tin}</p>}
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Issued</p>
                <p className="mt-1">{formatDate(invoice.issue_date)}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Due</p>
                <p className="mt-1">{formatDate(invoice.due_date)}</p>
              </div>
            </div>

            <InvoiceRejectionNotice invoice={invoice} customerId={invoice.customer_id} className="mt-6" />
            {nrsIssues && nrsIssues.length > 0 && (
              <section aria-label="Before you send" className="mt-6 rounded-md border border-warning/30 bg-warning/5 p-4 text-sm">
                <h3 className="font-semibold">{problems.length ? "Correct these before sending to NRS" : "Check before sending to NRS"}</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {[...problems, ...warnings].map((issue) => <li key={`${issue.field}-${issue.code}-${issue.message}`} className="break-words">{issue.message}</li>)}
                </ul>
                <p className="mt-3 text-muted-foreground">
                  {invoice.customer_id && <><Link className="font-medium text-foreground underline underline-offset-4" to={`/app/customers/${invoice.customer_id}/edit`}>Customer record</Link> · </>}
                  <Link className="font-medium text-foreground underline underline-offset-4" to={`/app/invoices/${invoice.id}/edit`}>Edit invoice</Link>{" · "}
                  <Link className="font-medium text-foreground underline underline-offset-4" to="/app/settings">Company settings</Link>
                </p>
              </section>
            )}
            {invoice.status === "Ready" && blocked && <p role="alert" className="mt-4 text-sm text-warning">{blocked}</p>}
            {lastResult && lastResult.kind !== "success" && (
              <div role="alert" className={cn("mt-6 rounded-md border p-4 text-sm", lastResult.kind === "unconfirmed" ? "border-warning/30 bg-warning/5" : "border-destructive/30 bg-destructive/5")}>
                <p className="font-medium">{lastResult.kind === "rejected" ? "Rejected" : lastResult.kind === "failed" ? "Submission failed" : "Result unconfirmed"}</p>
                <p className="mt-1 text-muted-foreground">{lastResult.message}</p>
                {lastResult.details && <p className="mt-1 break-words text-xs text-muted-foreground">{lastResult.details}</p>}
                <p className="mt-2 text-xs text-muted-foreground">Next step: {invoice.status === "Rejected" ? "use Fix and resend to correct this invoice and send it again." : lastResult.retrySafe ? "nothing was signed. Correct the problem above, then try again." : "use Check with NRS on this page before trying again."}</p>
              </div>
            )}

            {(hasPersistedQrField || invoice.status === "Signed" || invoice.status === "Validated") && (
              <div className="mt-6 rounded-md border border-border bg-muted/20 p-4">
                <h3 className="text-sm font-semibold">Submission status</h3>
                <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <Row label="IRN" value={invoice.irn ?? "Not available"} />
                  <Row label="NRS result" value={submissionLabel((invoice as { submission_status?: string | null }).submission_status)} />
                  {invoice.status === "Signed" && <Row label="NRS signature ID (CSID)" value={csid ?? "Not provided by NRS"} />}
                </div>
                {(invoice.status === "Validated" || invoice.status === "Signed") && <p className="mt-3 text-xs text-muted-foreground">{invoice.status === "Signed" ? "Signed by NRS. Send the invoice to your customer yourself: signing does not deliver it." : isResultUnknown(invoice) ? "NRS didn't confirm whether it signed this invoice. Use Check with NRS below." : "Checked by NRS, but not signed yet."}</p>}
                {qrImageSource ? (
                  <div className="mt-4 flex flex-col items-start gap-2">
                    <p className="text-xs font-medium text-muted-foreground">QR code</p>
                    <img src={qrImageSource} alt="NRS invoice QR code" className="h-40 w-40 rounded-md border border-border bg-background p-2" />
                  </div>
                ) : (
                  hasPersistedQrField && (
                    <p className="mt-4 text-xs text-muted-foreground">QR code unavailable — the saved value is not a displayable image.</p>
                  )
                )}
              </div>
            )}

            {(() => {
              const inv = invoice;
              const hasNrs =
                inv.invoice_type ||
                inv.transaction_type ||
                inv.supply_date ||
                inv.payment_terms ||
                inv.payment_means_code;
              if (!hasNrs) return null;
              return (
                <div className="mt-6 grid grid-cols-2 gap-4 rounded-md border border-border bg-muted/20 p-4 md:grid-cols-3">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Invoice type</p>
                    <p className="mt-1 text-sm">{inv.invoice_type ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Transaction</p>
                    <p className="mt-1 text-sm">{inv.transaction_type ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Supply date</p>
                    <p className="mt-1 text-sm">{inv.supply_date ? formatDate(inv.supply_date) : "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Payment terms</p>
                    <p className="mt-1 text-sm">{inv.payment_terms ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Payment means</p>
                    <p className="mt-1 text-sm">{inv.payment_means_code ?? "—"}</p>
                  </div>
                  {inv.original_invoice_id && (
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">Original invoice</p>
                      <Link className="mt-1 inline-block text-sm font-medium underline underline-offset-4" to={`/app/invoices/${inv.original_invoice_id}`}>
                        {original?.number ?? "Open original"}
                      </Link>
                    </div>
                  )}
                  {inv.exchange_rate != null && (
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">Exchange rate</p>
                      <p className="mt-1 text-sm tabular-nums">{inv.exchange_rate}</p>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="mt-6 overflow-hidden rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">Description</th>
                    <th className="hidden w-20 px-4 sm:table-cell py-2.5 text-right font-medium">Qty</th>
                    <th className="hidden w-32 px-4 py-2.5 text-right font-medium sm:table-cell">Unit price</th>
                    <th className="w-32 px-4 py-2.5 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="break-words px-4 py-3">
                        {line.description}
                        <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground sm:hidden">
                          {line.qty} × {formatCurrency((line as typeof line & { unit_price_text: string }).unit_price_text, invoice.currency ?? "NGN")}
                        </span>
                      </td>
                      <td className="hidden px-4 py-3 text-right tabular-nums sm:table-cell">{line.qty}</td>
                      <td className="hidden px-4 py-3 text-right tabular-nums sm:table-cell">{formatCurrency((line as typeof line & { unit_price_text: string }).unit_price_text, invoice.currency ?? "NGN")}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums font-medium">
                        {formatCurrency((line as typeof line & { line_total_text: string }).line_total_text, invoice.currency ?? "NGN")}
                      </td>
                    </tr>
                  ))}
                  {lines.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-sm text-muted-foreground">
                        No line items
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="ml-auto mt-4 w-full space-y-1.5 sm:max-w-xs text-sm">
              <Row label="Subtotal" value={formatCurrency(invoice.subtotal_text, invoice.currency ?? "NGN")} />
              <Row label="VAT" value={formatCurrency(invoice.tax_text, invoice.currency ?? "NGN")} />
              <div className="my-2 border-t border-border" />
              <Row label="Total" value={formatCurrency(invoice.total_text, invoice.currency ?? "NGN")} bold />
            </div>
          </Card>
          <NrsRecordCard key={invoice.id} invoice={invoice} checks={nrsChecks} updates={nrsUpdates} loadFailed={nrsRecord.isError} canManage={canManage} />
          <InvoicePayments
            invoiceId={invoice.id}
            invoiceStatus={invoice.status}
            invoiceTotal={invoice.total_text}
            currency={invoice.currency ?? "NGN"}
          />
          <InvoiceAccountingReconciliation
            invoiceId={invoice.id}
            invoiceStatus={invoice.status}
            nrsPaymentStatus={nrsPayment}
            reconciliationStatus={(invoice as { accounting_reconciliation_status?: "not_required" | "required" | "reconciled" }).accounting_reconciliation_status ?? "not_required"}
          />
        </div>

        <div className="space-y-6">
          <Card className="p-5 shadow-elegant-sm">
            <h3 className="text-base font-semibold">Invoice progress</h3>
            <p className="mb-4 text-xs text-muted-foreground">Draft → Ready → Signed by NRS</p>
            <ol className="space-y-3">
              {workflow.map((s, i) => {
                const done = i <= currentIdx;
                const current = i === currentIdx;
                return (
                  <li key={s} className="flex items-start gap-3">
                    {done ? (
                      <CheckCircle2 className={cn("mt-0.5 h-4 w-4 shrink-0", current ? "text-primary" : "text-success")} />
                    ) : (
                      <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/40" />
                    )}
                    <div>
                      <p className={cn("text-sm", done ? "font-medium text-foreground" : "text-muted-foreground")}>{s}</p>
                      {current && <p className="text-xs text-muted-foreground">Current stage</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
            {invoice.status !== "Draft" && invoice.status !== "In Review" && (
              <div className="mt-6 border-t border-border pt-4">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">NRS result</p>
                <SubmissionBadge status={(invoice as { submission_status?: string | null }).submission_status} showUnknown />
              </div>
            )}
            {canManage && MANUAL_REJECTION_STATUSES.includes(invoice.status) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmReject(true)}
                disabled={updateStatus.isPending}
                className="mt-5 w-full gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <XCircle className="h-3.5 w-3.5" />
                Mark as rejected
              </Button>
            )}
          </Card>

          {invoice.notes && (
            <Card className="p-5 shadow-elegant-sm">
              <h3 className="text-base font-semibold">Notes</h3>
              <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{invoice.notes}</p>
            </Card>
          )}
        </div>
      </div>

      <NrsPayloadPreviewDialog
        invoiceId={invoice.id}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
      />

      <AlertDialog open={confirmReject} onOpenChange={setConfirmReject}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject invoice {invoice.number}?</AlertDialogTitle>
            <AlertDialogDescription>
              This marks the invoice as Rejected and removes it from the active compliance workflow. You can bring it back later with Fix and resend.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={performReject}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Reject invoice
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className={cn("shrink-0", bold ? "font-semibold" : "text-muted-foreground")}>{label}</span>
      <span className={`min-w-0 break-words text-right tabular-nums ${bold ? "text-base font-semibold" : ""}`}>{value}</span>
    </div>
  );
}
