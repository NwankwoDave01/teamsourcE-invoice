import { Check, Copy, Loader2, RotateCcw, SearchCheck, Send } from "lucide-react";
import { toast } from "sonner";
import { NrsLogo } from "@/components/nrs/Readiness";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { NrsAnswer, useNrsAsk } from "@/hooks/useNrsAsk";
import type { NrsInvoiceCheckRow, NrsPaymentUpdateRow } from "@/integrations/supabase/appSchema";
import { formatCurrency } from "@/lib/format";
import { dayAndTime } from "@/lib/invoiceProgress";
import { currentNrsPayment, isResultUnknown, isSignedByNrs, nextPaymentUpdate, NRS_PAYMENT_LABELS, type NrsRecordInvoice } from "@/lib/nrs/invoiceRecord";
import { resolveQrImageSource } from "@/lib/nrs/qrDisplay";
import { cn } from "@/lib/utils";

/** The answer to the last question put to NRS. */
export function AnswerNotice({ answer, className }: { answer: NrsAnswer | null; className?: string }) {
  if (!answer) return null;
  return (
    <div role="status" className={cn("rounded-xl p-3 text-sm", answer.tone === "good" ? "bg-success/10" : "bg-warning/10", className)}>
      <p className="font-medium">{answer.text}</p>
      {answer.fix && <p className="mt-1 text-muted-foreground">{answer.fix}</p>}
      {answer.raw && <p className="mt-2 break-words text-xs text-muted-foreground">NRS said: {answer.raw}</p>}
    </div>
  );
}

/** The QR code and references saved on the invoice. */
export function NrsProof({ invoice }: { invoice: NrsRecordInvoice & { csid?: string | null; qr_code?: string | null; qr_code_data?: string | null } }) {
  const qr = resolveQrImageSource(invoice.qr_code, invoice.qr_code_data);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invoice.irn ?? "");
      toast.success("Reference copied");
    } catch {
      toast.error("It could not be copied. Select the reference and copy it.");
    }
  };
  return (
    <>
      {qr ? (
        <div className="mt-4 flex items-start gap-4">
          <img src={qr} alt="NRS invoice QR code" className="h-32 w-32 shrink-0 rounded-lg border border-border bg-white p-2" />
          <p className="text-sm text-muted-foreground">Your customer can scan this to check the invoice. It prints on the PDF.</p>
        </div>
      ) : (invoice.qr_code || invoice.qr_code_data) && <p className="mt-4 text-sm text-muted-foreground">The saved QR code can't be shown.</p>}
      {invoice.irn && (
        <div className="mt-4 text-sm">
          <p className="text-muted-foreground">NRS reference (IRN)</p>
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-all text-[13px] font-semibold">{invoice.irn}</p>
            <button type="button" aria-label="Copy the reference" onClick={() => void copy()} className="-m-1 shrink-0 rounded p-1 text-primary hover:bg-accent"><Copy className="h-4 w-4" /></button>
          </div>
        </div>
      )}
      {invoice.csid?.trim() && <div className="mt-3 text-sm"><p className="text-muted-foreground">NRS signature ID</p><p className="break-all text-xs">{invoice.csid.trim()}</p></div>}
    </>
  );
}

/** What NRS holds for an invoice that was sent, and what can be done about it. */
export function NrsRecordCard({ invoice, checks, updates, loadFailed, canManage, ask }: {
  invoice: NrsRecordInvoice & { id: string; currency?: string | null; csid?: string | null; qr_code?: string | null; qr_code_data?: string | null };
  checks: NrsInvoiceCheckRow[];
  updates: NrsPaymentUpdateRow[];
  loadFailed: boolean;
  canManage: boolean;
  ask: ReturnType<typeof useNrsAsk>;
}) {
  const unknown = isResultUnknown(invoice);
  const signed = isSignedByNrs(invoice);
  if (!unknown && !signed) return null;

  const { answer, busy, run } = ask;
  const last = checks[0];
  const next = nextPaymentUpdate(invoice, checks, updates);
  const money = (value: number) => formatCurrency(value, invoice.currency ?? "NGN");

  return (
    <Card className="min-w-0 p-5 shadow-elegant-sm sm:p-6" role="region" aria-label="NRS record">
      <NrsLogo />
      {unknown ? (
        <>
          <h2 className="font-semibold">We don't know if NRS signed it</h2>
          <p className="mt-1 text-sm text-muted-foreground">We sent this invoice, but NRS didn't confirm the result. {canManage ? "Check with NRS to settle it:" : "Ask a finance officer or an admin to check with NRS."}</p>
          {canManage && (
            <ul className="mt-3 space-y-2 text-sm">
              <li className="flex gap-2.5"><Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />If NRS has it, it is signed.</li>
              <li className="flex gap-2.5"><RotateCcw aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />If NRS doesn't have it 10 minutes after sending, you can send it again.</li>
            </ul>
          )}
        </>
      ) : (
        <>
          <h2 className="font-semibold">NRS signed this invoice</h2>
          <p className="text-sm text-muted-foreground">{dayAndTime(invoice.nrs_signed_at as string)}</p>
        </>
      )}
      <AnswerNotice answer={answer} className="mt-4" />
      <NrsProof invoice={invoice} />

      {signed && !loadFailed && (
        <div className={cn("mt-4 rounded-xl p-3 text-sm", next.kind === "up_to_date" ? "bg-muted/50" : "bg-accent")}>
          <p>Payment at NRS: <strong>{NRS_PAYMENT_LABELS[currentNrsPayment(invoice, checks, updates)]}</strong></p>
          <p className="mt-1 text-muted-foreground">
            {next.kind === "send" ? (next.status === "PAID" ? "The payments recorded here cover the full amount. This is final: NRS takes no more payment changes after it." : `NRS doesn't know about ${money(next.amount ?? 0)} of the payments recorded here yet.`)
              : next.kind === "check_first" ? "NRS didn't confirm the last payment update. Use Check with NRS. If NRS shows Part paid and it stays unclear, tell NRS again once the invoice is fully paid."
              : next.kind === "nrs_ahead" ? "NRS shows more paid than the payments recorded here, and NRS can't reduce it. Record the missing payment, or contact NRS support if it was reversed."
              : "NRS is up to date."}
          </p>
          {canManage && next.kind === "send" && (
            <Button type="button" size="sm" className="mt-2.5 h-auto min-h-9 whitespace-normal py-1.5 text-left" disabled={Boolean(busy)} onClick={() => void run("payment")}>
              {busy === "payment" ? <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" /> : <Send className="mr-2 h-4 w-4 shrink-0" />}
              {next.status === "PAID" ? "Tell NRS it's paid" : `Tell NRS: ${money(next.amount ?? 0)} paid`}
            </Button>
          )}
          {updates.length > 0 && (
            <ul className="mt-3 space-y-1.5 border-t border-border pt-3" aria-label="Payment updates sent to NRS">
              {updates.map((row) => (
                <li key={row.id} className="text-muted-foreground">
                  {dayAndTime(row.created_at)}: {row.payment_status === "PAID" ? "Paid in full" : `Part payment of ${money(Number(row.amount))}`}.{" "}
                  {{ confirmed: "Accepted by NRS", refused: "Not accepted", unknown: "Not confirmed", processing: "Sending" }[row.status]}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {signed && canManage && (
        <Button type="button" size="sm" className="mt-3 w-full" variant="outline" disabled={Boolean(busy)} onClick={() => void run("check")}>
          {busy === "check" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <SearchCheck className="mr-2 h-4 w-4" />}
          {busy === "check" ? "Asking NRS…" : "Check with NRS"}
        </Button>
      )}
      {loadFailed && <p role="alert" className="mt-4 text-sm text-muted-foreground">Earlier answers from NRS could not be loaded.</p>}
      {last && (
        <p className="mt-3 text-sm text-muted-foreground">
          Last checked {dayAndTime(last.checked_at)}: {last.outcome === "found" ? "NRS has this invoice." : last.outcome === "not_found" ? "NRS had no record of this invoice." : "NRS gave no clear answer."}
        </p>
      )}
    </Card>
  );
}
