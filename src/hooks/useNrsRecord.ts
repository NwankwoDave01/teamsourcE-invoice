import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { NrsInvoiceCheckRow, NrsPaymentUpdateRow } from "@/integrations/supabase/appSchema";

export interface NrsStatusReply {
  ok: boolean;
  outcome?: NrsInvoiceCheckRow["outcome"];
  result?: string;
  error?: string;
  message?: string | null;
  http_status?: number | null;
  payment_status?: string | null;
}

/** What NRS has answered about this invoice so far. */
export function useNrsRecord(companyId: string | null, invoiceId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["nrs-record", companyId, invoiceId],
    enabled: Boolean(enabled && companyId && invoiceId),
    retry: false,
    queryFn: async (): Promise<{ checks: NrsInvoiceCheckRow[]; updates: NrsPaymentUpdateRow[] }> => {
      const [checks, updates] = await Promise.all([
        supabase.from("nrs_invoice_checks").select("*").eq("company_id", companyId as string).eq("invoice_id", invoiceId as string).order("checked_at", { ascending: false }).limit(20),
        supabase.from("nrs_payment_updates").select("*").eq("company_id", companyId as string).eq("invoice_id", invoiceId as string).order("created_at", { ascending: false }),
      ]);
      if (checks.error || updates.error) throw new Error("The NRS record could not be loaded.");
      return { checks: checks.data ?? [], updates: updates.data ?? [] };
    },
  });
}

/** Asks NRS about the invoice, or tells it about a payment. Never sends the invoice itself. */
export function useNrsStatusAction(invoiceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (action: "check" | "payment"): Promise<NrsStatusReply> => {
      const { data, error } = await supabase.functions.invoke("nrs-status", { body: { invoice_id: invoiceId, action } });
      const body = error
        ? await (error as { context?: Response }).context?.json?.().catch(() => null)
        : data;
      if (body && typeof body === "object" && typeof body.ok === "boolean") return body as NrsStatusReply;
      throw new Error(action === "check"
        ? "NRS could not be asked. Nothing was changed. Try again."
        : "We couldn't confirm whether NRS got the payment. Use Check with NRS before trying again.");
    },
    onSettled: () => Promise.all(["nrs-record", "invoice", "invoices", "nrs-submission-history", "invoice-payment-history"]
      .map((key) => qc.invalidateQueries({ queryKey: [key] }))),
  });
}
