import { useState } from "react";
import { useNrsStatusAction, type NrsStatusReply } from "@/hooks/useNrsRecord";
import { explainNrsError } from "@/lib/nrs/errorHelp";

export interface NrsAnswer { tone: "good" | "warn"; text: string; fix?: string; raw?: string | null }

function checkNotice(reply: NrsStatusReply): NrsAnswer {
  if (!reply.ok) return { tone: "warn", text: reply.error ?? "NRS could not be asked. Nothing was changed." };
  if (reply.result === "signed") return { tone: "good", text: "NRS has this invoice, so it is signed. The QR code is now on it. Do not send it again." };
  if (reply.result === "not_signed") return { tone: "good", text: "NRS has no record of this invoice, so it was not signed. Use Fix and resend to send it again." };
  if (reply.outcome === "found") return { tone: "good", text: "NRS has this invoice." };
  if (reply.outcome === "not_found") return { tone: "warn", text: "NRS says it has no record of this invoice. Nothing was changed here.", fix: "If you sent it in the last few minutes, wait 10 minutes and check again. Otherwise contact NRS support with the IRN.", raw: reply.message };
  const help = explainNrsError(reply.message, reply.http_status);
  return { tone: "warn", text: help?.problem ?? "NRS didn't give a clear answer. Nothing was changed.", fix: help?.fix ?? "Try again later. Don't send the invoice again until NRS gives a clear answer.", raw: reply.message };
}

function paymentNotice(reply: NrsStatusReply): NrsAnswer {
  if (reply.ok) return { tone: "good", text: reply.payment_status === "PAID" ? "NRS now shows this invoice as paid." : "NRS now shows this part payment." };
  if (reply.error) return { tone: "warn", text: reply.error };
  if (reply.result === "unknown") return { tone: "warn", text: "NRS didn't confirm the payment update.", fix: "Use Check with NRS before trying again.", raw: reply.message };
  const help = explainNrsError(reply.message, reply.http_status);
  return { tone: "warn", text: help?.problem ?? "NRS refused the payment update.", fix: help?.fix ?? "Use Check with NRS to see what NRS holds, then compare it with the payments recorded here.", raw: reply.message };
}

/** Asks NRS about one invoice and keeps the answer, so the panel and the NRS card share it. */
export function useNrsAsk(invoiceId: string) {
  const action = useNrsStatusAction(invoiceId);
  const [answer, setAnswer] = useState<NrsAnswer | null>(null);
  const run = async (kind: "check" | "payment") => {
    setAnswer(null);
    try {
      const reply = await action.mutateAsync(kind);
      setAnswer(kind === "check" ? checkNotice(reply) : paymentNotice(reply));
    } catch (e) {
      setAnswer({ tone: "warn", text: (e as Error).message });
    }
  };
  return { answer, run, busy: action.isPending ? action.variables : null };
}
