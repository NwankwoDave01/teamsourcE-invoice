import { useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Download, Eye, FileText, Loader2, MoreHorizontal, Pencil, Plus, Printer, SearchCheck, Send, XCircle } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { InvoiceInAccounting } from "@/components/accounting/InvoiceInAccounting";
import { InvoicePanel, PANEL_BUTTON, PANEL_LINK } from "@/components/invoices/InvoicePanel";
import { InvoicePaper } from "@/components/invoices/InvoicePaper";
import { InvoicePreview } from "@/components/invoices/InvoicePreview";
import { InvoicePayments, type InvoicePaymentsHandle } from "@/components/invoices/InvoicePayments";
import { InvoiceRejectionNotice } from "@/components/nrs/InvoiceRejectionNotice";
import { NrsBeforeSending } from "@/components/nrs/NrsBeforeSending";
import { NrsPayloadPreviewDialog } from "@/components/nrs/NrsPayloadPreviewDialog";
import { NrsProof, NrsRecordCard } from "@/components/nrs/NrsRecordCard";
import { NrsLogo } from "@/components/nrs/Readiness";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { PrintableInvoice } from "@/components/shared/PrintableInvoice";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import {
  useCurrentCompany, useCustomer, useInvoice, useReopenRejectedInvoice, useUpdateInvoiceStatus, type DBInvoiceStatus,
} from "@/hooks/useCompanyData";
import { useNrsAsk } from "@/hooks/useNrsAsk";
import { useNrsCheck } from "@/hooks/useNrsCheck";
import { useNrsMasterData } from "@/hooks/useNrsMasterData";
import { useNrsRecord } from "@/hooks/useNrsRecord";
import { useNrsSubmissionHistory } from "@/hooks/useNrsSubmissionHistory";
import { useNrsSubmit } from "@/hooks/useNrsSubmit";
import type { NrsCompanyExtra } from "@/integrations/supabase/nrsTypes";
import { formatDate } from "@/lib/format";
import { stillToPay } from "@/lib/homeFigures";
import { invoiceSteps, moneyLine } from "@/lib/invoiceProgress";
import { invoicePayment, invoiceStage } from "@/lib/invoiceState";
import { invoiceDocument } from "@/lib/invoiceDocument";
import { UNIT_CODE_OPTIONS, unitsForPicking } from "@/lib/nrs/codes";
import { documentText } from "@/lib/nrs/displayLabels";
import { invoiceMode, NRS_MODE_TEXT } from "@/lib/nrs/invoiceMode";
import { canReopenRejected, rejectionReasons } from "@/lib/nrs/invoiceProtection";
import { isResultUnknown, isSignedByNrs } from "@/lib/nrs/invoiceRecord";
import { needsOriginalInvoice } from "@/lib/nrs/invoiceTypeCode";
import { whereToFix } from "@/lib/nrs/readiness";
import { hasDeviceAttempt, submissionBlockReason } from "@/lib/nrs/submissionSafety";
import type { SubmitResult } from "@/lib/nrs/submitContract";
import { downloadInvoicePdf } from "@/lib/pdfExport";
import { cn } from "@/lib/utils";

const NEXT_STATUS: Partial<Record<DBInvoiceStatus, DBInvoiceStatus>> = {
  Draft: "Ready",
  "In Review": "Ready",
  Approved: "Ready",
};

const MANUAL_REJECTION_STATUSES: readonly DBInvoiceStatus[] = [
  "Draft",
  "In Review",
  "Approved",
  "Ready",
];

/** Keyed by invoice, so an answer or message about one invoice never shows on the next. */
export default function InvoiceDetails() {
  const { id } = useParams();
  return <InvoiceView key={id} id={id} />;
}

function InvoiceView({ id }: { id: string | undefined }) {
  const { data: invoice, isLoading, isError, isFetching, refetch: refetchInvoice } = useInvoice(id);
  const nrsCheck = useNrsCheck(invoice);
  const nrsIssues = nrsCheck.data;
  const { data: invoiceTypes } = useNrsMasterData("invoice-types");
  const { data: paymentMeans } = useNrsMasterData("payment-means");
  const { data: unitCodes } = useNrsMasterData("unit-codes");
  const ask = useNrsAsk(id ?? "");
  const payments = useRef<InvoicePaymentsHandle>(null);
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
  const [showPreview, setShowPreview] = useState(false);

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

  const nextStatus = NEXT_STATUS[invoice.status];
  const blocked = submissionBlockReason(invoice, companyId, history.isSuccess && !history.isFetching ? history.data : undefined, hasDeviceAttempt(user?.id, companyId, invoice.id, invoice.nrs_reopen_count ?? 0));

  const problems = (nrsIssues ?? []).filter((issue) => issue.severity === "error");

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
        if (res.kind === "success") toast.success(`NRS signed ${invoice.number}.`, { description: mode ? NRS_MODE_TEXT[mode].note : undefined });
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
      toast.success("The invoice is ready to send.");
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

  const today = new Date();
  const stage = invoiceStage(invoice);
  const signed = isSignedByNrs(invoice);
  const unknown = isResultUnknown(invoice);
  const isNote = needsOriginalInvoice(invoice.invoice_type);
  const mode = invoiceMode(signed || unknown, (company as Partial<NrsCompanyExtra> | null | undefined)?.nrs_environment, nrsChecks, nrsUpdates);
  const payment = invoicePayment(invoice, today);
  const canEdit = ["Draft", "In Review", "Approved", "Ready"].includes(invoice.status) && (canManage || invoice.status === "Draft");
  const canPay = roles.includes("company_admin") || roles.includes("finance_officer");
  const refused = rejectionReasons(invoice).length > 0;
  // The panel and the NRS card already say these in full.
  const showResult = lastResult && lastResult.kind !== "success" && !unknown && !signed && !(invoice.status === "Rejected" && refused);
  const checkingHistory = history.isPending || history.isFetching;

  const paper = invoiceDocument({ invoice, company, customer, mode, original, invoiceTypes, paymentMeans, units: unitsForPicking(unitCodes?.length ? unitCodes : UNIT_CODE_OPTIONS) });
  const downloadPdf = async () => {
    try {
      await downloadInvoicePdf(paper);
      toast.success(`Downloaded PDF for ${invoice.number}`);
    } catch {
      toast.error("The PDF couldn't be made", { description: "Refresh the page and try again." });
    }
  };

  const editLink = (main: boolean) => canEdit && (
    <Button asChild variant={main ? "default" : "ghost"} className={main ? PANEL_BUTTON : PANEL_LINK}>
      <Link to={`/app/invoices/${invoice.id}/edit`}>{main && <Pencil className="h-4 w-4" />}{main ? "Edit invoice" : "Edit"}</Link>
    </Button>
  );
  const left = `${problems.length} ${problems.length === 1 ? "thing" : "things"} to correct before you can send it`;

  /** The one thing to do next, and the button for it. */
  const next = ((): { title: string; text?: ReactNode; actions?: ReactNode } => {
    switch (stage.group) {
      case "draft":
      case "send": {
        if (problems.length) {
          const fix = whereToFix(problems[0].field, invoice, canEdit);
          return { title: left, text: "See the NRS card on this page.", actions: fix && <Button asChild className={PANEL_BUTTON}><Link to={fix.to}><Pencil className="h-4 w-4" />{fix.label}</Link></Button> };
        }
        if (!canManage) return { title: invoice.status === "Draft" ? "This is still a draft" : "Waiting to be sent", text: "A finance officer or an admin sends it to NRS.", actions: editLink(true) };
        if (nextStatus) {
          return {
            title: nrsIssues ? "Everything is filled in" : "Finish it, then mark it as ready", text: "Mark it as ready when you are happy with it. This sends nothing yet.",
            actions: <>
              <Button className={PANEL_BUTTON} onClick={advance} disabled={updateStatus.isPending}>{updateStatus.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Mark as ready</Button>
              {editLink(false)}
            </>,
          };
        }
        if (blocked && !checkingHistory) {
          return { title: "This can't be sent again yet", text: history.isError ? "We couldn't check whether it was sent before. Refresh the page and try again." : blocked };
        }
        return {
          title: "Send it to NRS to be signed", text: "Once NRS signs it, it can't be changed.",
          actions: <>
            <Button className={PANEL_BUTTON} onClick={advance} disabled={submitting || Boolean(blocked)}>
              {submitting || checkingHistory ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{submitting ? "Sending to NRS…" : "Send to NRS"}
            </Button>
            {!submitting && editLink(false)}
            {mode && <p className="w-full text-sm"><strong>{NRS_MODE_TEXT[mode].label}</strong>{NRS_MODE_TEXT[mode].note.slice(4)}</p>}
          </>,
        };
      }
      case "check":
        return {
          title: "NRS didn't give a clear answer",
          text: unknown ? "Check with NRS before anything else, so it is never sent twice." : "Don't send it again. Refresh this page in a few minutes to see the result.",
          actions: unknown && canManage && (
            <Button className={PANEL_BUTTON} disabled={Boolean(ask.busy)} onClick={() => void ask.run("check")}>
              {ask.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <SearchCheck className="h-4 w-4" />}{ask.busy ? "Asking NRS…" : "Check with NRS"}
            </Button>
          ),
        };
      case "refused": {
        const byNrs = stage.label === "Refused by NRS";
        if (!canReopenRejected(invoice)) return { title: "This invoice can't be sent again", text: "NRS may already have signed it. Make a new invoice if you still need one." };
        return {
          title: byNrs ? "NRS refused it. Correct it and send it again" : "This invoice was rejected before it was sent",
          text: !canManage ? "Ask a finance officer or an admin to correct it." : byNrs ? "The reason is on this page. Nothing was signed." : "You can still correct it and send it.",
          actions: canManage && (
            <Button className={PANEL_BUTTON} onClick={fixAndResend} disabled={reopenRejected.isPending}>
              {reopenRejected.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}Fix and resend
            </Button>
          ),
        };
      }
      default: {
        const paid = payment?.label === "Paid";
        const late = payment?.tone === "bad" ? payment.hint : null;
        return {
          title: signed ? paid ? "Signed and paid" : late ? `Payment is ${late}` : "Signed. Now send it to your customer" : "NRS has no record of this invoice",
          text: !signed ? "It was marked as signed here, but it has no real NRS signature."
            : paid ? "There is nothing left to do." : late ? "Record it here when your customer pays."
            : "Download it and send it yourself. NRS doesn't deliver it for you.",
          actions: <>
            <Button className={PANEL_BUTTON} onClick={() => void downloadPdf()}><Download className="h-4 w-4" />Download PDF</Button>
            <Button variant="ghost" className={PANEL_LINK} onClick={() => setShowPreview(true)}><Eye className="h-4 w-4" />Preview</Button>
            {canPay && !isNote && stillToPay(invoice) > 0 && <Button variant="ghost" className={PANEL_LINK} onClick={() => payments.current?.record()}><Plus className="h-4 w-4" />Record payment</Button>}
          </>,
        };
      }
    }
  })();

  const issuedGroup = stage.group === "signed" || stage.group === "unlinked";
  const rejection = <InvoiceRejectionNotice invoice={invoice} customerId={invoice.customer_id} />;

  return (
    <div>
      <div className="print-only">
        <PrintableInvoice documents={[paper]} />
      </div>
      <div className="screen-only">
        <PageHeader
          title={invoice.number}
          breadcrumbs={[{ label: "Invoices", href: "/app/invoices" }, { label: invoice.number }]}
          actions={
            <>
              {!issuedGroup && <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setShowPreview(true)}><Eye className="h-4 w-4" />Preview</Button>}
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button>
              {!issuedGroup && <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void downloadPdf()}><Download className="h-4 w-4" />PDF</Button>}
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" size="icon" className="h-9 w-9" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setPreviewOpen(true)}><FileText className="mr-2 h-4 w-4" />What NRS receives</DropdownMenuItem>
                  {canManage && nextStatus && problems.length > 0 && <DropdownMenuItem disabled={updateStatus.isPending} onSelect={() => void advance()}><Send className="mr-2 h-4 w-4" />Mark as ready</DropdownMenuItem>}
                  {canManage && MANUAL_REJECTION_STATUSES.includes(invoice.status) && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={updateStatus.isPending} onSelect={() => setConfirmReject(true)} className="text-destructive focus:text-destructive"><XCircle className="mr-2 h-4 w-4" />Mark as rejected</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />

        {isError && <RefreshFailedNotice subject="this invoice" onRetry={() => void refetchInvoice()} retrying={isFetching} className="mx-4 mt-4 md:mx-8" />}
        <div className="space-y-5 p-4 pt-2 md:px-8 md:pb-8">
          <InvoicePanel
            stage={stage} mode={mode} subject={`${documentText(invoice.invoice_type, invoiceTypes)} to ${invoice.customer_name}`}
            total={invoice.total_text ?? String(invoice.total)} currency={invoice.currency ?? "NGN"} line={moneyLine(invoice, today, formatDate(invoice.due_date))}
            title={next.title} text={next.text} actions={next.actions || undefined}
            steps={invoiceSteps(invoice, nrsIssues ? problems.length : null, today)}
          />

          {showResult && (
            <div role="alert" className={cn("rounded-xl p-4 text-sm", lastResult.kind === "unconfirmed" ? "bg-warning/10" : "bg-destructive/10")}>
              <p className="font-semibold">{lastResult.kind === "rejected" ? "It was refused" : lastResult.kind === "failed" ? "Sending failed" : "The result is not confirmed"}</p>
              <p className="mt-1 break-words">{lastResult.message}</p>
              {lastResult.details && <p className="mt-1 break-words text-muted-foreground">{lastResult.details}</p>}
              <p className="mt-2">Next step: {invoice.status === "Rejected" ? "use Fix and resend to correct this invoice and send it again." : lastResult.retrySafe ? "nothing was signed. Correct the problem above, then try again." : "refresh this page before trying again."}</p>
            </div>
          )}

          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <InvoicePaper invoice={invoice} company={company} customer={customer} original={original} />
            <div className={cn("grid min-w-0 items-start gap-5", issuedGroup ? "md:max-xl:grid-cols-2" : "max-xl:order-first")}>
              {signed || unknown ? (
                <NrsRecordCard invoice={invoice} checks={nrsChecks} updates={nrsUpdates} loadFailed={nrsRecord.isError} canManage={canManage} ask={ask} />
              ) : stage.group === "unlinked" || stage.group === "check" ? (
                <Card className="min-w-0 p-5 shadow-elegant-sm sm:p-6" role="region" aria-label="NRS record">
                  <NrsLogo />
                  <h2 className="font-semibold">{stage.group === "check" ? "No clear answer from NRS" : "Not on record at NRS"}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{stage.group === "check" ? "This invoice was sent, but its result is not known yet." : "This invoice has no NRS signing date or no real NRS reference, so don't treat it as signed."}</p>
                  <NrsProof invoice={invoice} />
                </Card>
              ) : (
                <NrsBeforeSending
                  invoice={invoice} issues={nrsIssues} checking={nrsCheck.isLoading} checkFailed={nrsCheck.isError} canEdit={canEdit} answer={ask.answer}
                  rejection={invoice.status === "Rejected" || (refused && (invoice.nrs_reopen_count ?? 0) > 0) ? rejection : null} onPreview={() => setPreviewOpen(true)}
                />
              )}
              <InvoicePayments
                ref={payments} invoiceId={invoice.id} invoiceStatus={invoice.status} invoiceType={invoice.invoice_type} invoiceTotal={invoice.total_text}
                currency={invoice.currency ?? "NGN"} markedPaid={invoice.nrs_payment_status === "PAID"}
              />
              <InvoiceInAccounting invoiceId={invoice.id} signed={invoice.status === "Signed" || invoice.status === "Confirmed"} />
            </div>
          </div>
        </div>

        <InvoicePreview document={paper} open={showPreview} onOpenChange={setShowPreview} onDownload={() => void downloadPdf()} />
        <NrsPayloadPreviewDialog invoiceId={invoice.id} open={previewOpen} onOpenChange={setPreviewOpen} />

        <AlertDialog open={confirmReject} onOpenChange={setConfirmReject}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reject invoice {invoice.number}?</AlertDialogTitle>
              <AlertDialogDescription>It won't be sent to NRS. You can bring it back later with Fix and resend.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={performReject} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Reject invoice</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
