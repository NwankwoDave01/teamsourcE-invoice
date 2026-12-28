import { useState } from "react";
import { Loader2, SearchCheck, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { NrsInvoiceCheckRow, NrsPaymentUpdateRow } from "@/integrations/supabase/appSchema";
import { useNrsStatusAction, type NrsStatusReply } from "@/hooks/useNrsRecord";
import { explainNrsError } from "@/lib/nrs/errorHelp";
import { currentNrsPayment, isResultUnknown, isSignedByNrs, nextPaymentUpdate, NRS_PAYMENT_LABELS, type NrsRecordInvoice } from "@/lib/nrs/invoiceRecord";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

const when = (value: string) => new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

type Notice = { tone: "good" | "warn"; text: string; fix?: string; raw?: string | null };

function checkNotice(reply: NrsStatusReply): Notice {
  if (!reply.ok) return { tone: "warn", text: reply.error ?? "NRS could not be asked. Nothing was changed." };
  if (reply.result === "signed") return { tone: "good", text: "NRS has this invoice, so it is signed. The QR code is now on it. Do not send it again." };
  if (reply.result === "not_signed") return { tone: "good", text: "NRS has no record of this invoice, so it was not signed. Use Fix and resend to send it again." };
  if (reply.outcome === "found") return { tone: "good", text: "NRS has this invoice." };
  if (reply.outcome === "not_found") return { tone: "warn", text: "NRS says it has no record of this invoice. Nothing was changed here.", fix: "If you sent it in the last few minutes, wait 10 minutes and check again. Otherwise contact NRS support with the IRN.", raw: reply.message };
  const help = explainNrsError(reply.message, reply.http_status);
  return { tone: "warn", text: help?.problem ?? "NRS didn't give a clear answer. Nothing was changed.", fix: help?.fix ?? "Try again later. Don't send the invoice again until NRS gives a clear answer.", raw: reply.message };
}

function paymentNotice(reply: NrsStatusReply): Notice {
  if (reply.ok) return { tone: "good", text: reply.payment_status === "PAID" ? "NRS now shows this invoice as paid." : "NRS now shows this part payment." };
  if (reply.error) return { tone: "warn", text: reply.error };
  if (reply.result === "unknown") return { tone: "warn", text: "NRS didn't confirm the payment update.", fix: "Use Check with NRS before trying again.", raw: reply.message };
  const help = explainNrsError(reply.message, reply.http_status);
  return { tone: "warn", text: help?.problem ?? "NRS refused the payment update.", fix: help?.fix ?? "Use Check with NRS to see what NRS holds, then compare it with the payments recorded here.", raw: reply.message };
}

/** What NRS holds for an invoice that was sent, with the two things that can be done about it. */
export function NrsRecordCard({ invoice, checks, updates, loadFailed, canManage }: {
  invoice: NrsRecordInvoice & { id: string; currency?: string | null };
  checks: NrsInvoiceCheckRow[];
  updates: NrsPaymentUpdateRow[];
  loadFailed: boolean;
  canManage: boolean;
}) {
  const action = useNrsStatusAction(invoice.id);
  const [notice, setNotice] = useState<Notice | null>(null);
  const unknown = isResultUnknown(invoice);
  const signed = isSignedByNrs(invoice);
  if (!unknown && !signed && !notice) return null;

  const run = async (kind: "check" | "payment") => {
    setNotice(null);
    try {
      const reply = await action.mutateAsync(kind);
      setNotice(kind === "check" ? checkNotice(reply) : paymentNotice(reply));
    } catch (e) {
      setNotice({ tone: "warn", text: (e as Error).message });
    }
  };
  const busy = action.isPending ? action.variables : null;
  const last = checks[0];
  const next = nextPaymentUpdate(invoice, checks, updates);
  const money = (value: number) => formatCurrency(value, invoice.currency ?? "NGN");

  return (
    <Card className="p-4 shadow-elegant-sm sm:p-6" role="region" aria-label="NRS record">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">NRS record</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {unknown ? "We sent this invoice, but NRS didn't confirm whether it was signed. Ask NRS before doing anything else, so it is never sent twice."
              : signed ? "Ask NRS what it holds for this invoice. This doesn't send the invoice again."
              : "The result of the last check."}
          </p>
        </div>
        {canManage && (unknown || signed) && (
          <Button type="button" size="sm" className="shrink-0" variant={unknown ? "default" : "outline"} disabled={action.isPending} onClick={() => void run("check")}>
            {busy === "check" ? <Loader2 className="h-4 w-4 animate-spin" /> : <SearchCheck className="mr-2 h-4 w-4" />}
            {busy === "check" ? "Asking NRS…" : "Check with NRS"}
          </Button>
        )}
      </div>

      {notice && (
        <div role="status" className={cn("mt-4 rounded-md border p-3 text-sm", notice.tone === "good" ? "border-success/30 bg-success/5" : "border-warning/30 bg-warning/5")}>
          <p className="font-medium">{notice.text}</p>
          {notice.fix && <p className="mt-1 text-muted-foreground">{notice.fix}</p>}
          {notice.raw && <p className="mt-2 break-words text-xs text-muted-foreground">NRS said: {notice.raw}</p>}
        </div>
      )}
      {loadFailed && <p role="alert" className="mt-4 text-sm text-muted-foreground">Earlier answers from NRS could not be loaded.</p>}
      {last && (
        <p className="mt-4 text-sm text-muted-foreground">
          Last checked {when(last.checked_at)}: {last.outcome === "found" ? "NRS has this invoice." : last.outcome === "not_found" ? "NRS had no record of this invoice." : "NRS gave no clear answer."}
        </p>
      )}

      {signed && !loadFailed && (
        <div className="mt-4 border-t border-border pt-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>Payment at NRS: <strong>{NRS_PAYMENT_LABELS[currentNrsPayment(invoice, checks, updates)]}</strong></p>
            {canManage && next.kind === "send" && (
              <Button type="button" size="sm" disabled={action.isPending} onClick={() => void run("payment")}>
                {busy === "payment" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                {next.status === "PAID" ? "Tell NRS it's paid" : `Tell NRS ${money(next.amount ?? 0)} was paid`}
              </Button>
            )}
          </div>
          <p className="mt-1 text-muted-foreground">
            {next.kind === "send" ? (next.status === "PAID" ? "The payments recorded here cover the full amount. This is final: NRS takes no more payment changes after it." : "A payment is recorded here that NRS doesn't know about yet.")
              : next.kind === "check_first" ? "NRS didn't confirm the last payment update. Use Check with NRS. If NRS shows Part paid and it stays unclear, tell NRS again once the invoice is fully paid."
              : next.kind === "nrs_ahead" ? "NRS shows more paid than the payments recorded here, and NRS can't reduce it. Record the missing payment, or contact NRS support if it was reversed."
              : "NRS is up to date. When you record a payment below, you can tell NRS from here."}
          </p>
          {updates.length > 0 && (
            <ul className="mt-3 space-y-1" aria-label="Payment updates sent to NRS">
              {updates.map((row) => (
                <li key={row.id} className="flex flex-wrap justify-between gap-x-4 text-muted-foreground">
                  <span>{when(row.created_at)}: {row.payment_status === "PAID" ? "Paid in full" : `Part payment of ${money(Number(row.amount))}`}</span>
                  <span>{{ confirmed: "Accepted by NRS", refused: "Not accepted", unknown: "Not confirmed", processing: "Sending" }[row.status]}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
