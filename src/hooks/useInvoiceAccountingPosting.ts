import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { AccountingInvoicePostingQueueRow } from "@/integrations/supabase/appSchema";

export type InvoiceAccountingPostingState = {
  queue: Pick<AccountingInvoicePostingQueueRow, "status" | "attempts" | "journal_id" | "last_error"> | null;
  hasPostedJournal: boolean;
};

export const invoiceAccountingPostingKey = (companyId: string | null, invoiceId: string) =>
  ["accounting", "invoice-posting", companyId, invoiceId] as const;

/**
 * A payment may only be recorded after the authoritative invoice journal is
 * posted. Queue state is included for a useful explanation when posting fails.
 */
export function useInvoiceAccountingPosting(invoiceId: string) {
  const { companyId, roles } = useAuth();
  const canAccess = roles.includes("company_admin") || roles.includes("finance_officer");

  return useQuery<InvoiceAccountingPostingState>({
    queryKey: invoiceAccountingPostingKey(companyId, invoiceId),
    enabled: Boolean(companyId && invoiceId && canAccess),
    queryFn: async () => {
      if (!companyId || !invoiceId) throw new Error("An active company and invoice are required.");

      const [queueResult, journalResult] = await Promise.all([
        supabase
          .from("accounting_invoice_posting_queue")
          .select("status, attempts, journal_id, last_error")
          .eq("company_id", companyId)
          .eq("invoice_id", invoiceId)
          .maybeSingle(),
        supabase
          .from("accounting_journal_entries")
          .select("id")
          .eq("company_id", companyId)
          .eq("source_module", "invoice")
          .eq("source_record_id", invoiceId)
          .eq("status", "posted")
          .maybeSingle(),
      ]);

      if (queueResult.error) throw queueResult.error;
      if (journalResult.error) throw journalResult.error;

      return {
        queue: queueResult.data,
        hasPostedJournal: Boolean(journalResult.data?.id),
      };
    },
  });
}
