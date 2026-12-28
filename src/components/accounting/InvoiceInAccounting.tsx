import { useQuery } from "@tanstack/react-query";
import { BookCheck, Clock3 } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { supabase } from "@/integrations/supabase/client";
import { waitingReason } from "@/lib/accounting/waiting";

/** One quiet line about the accounts. Shown only to companies that use accounting. */
export function InvoiceInAccounting({ invoiceId, signed }: { invoiceId: string; signed: boolean }) {
  const { companyId } = useAuth();
  const { on } = useAccountingSwitch();
  const { data: row, isSuccess } = useQuery({
    queryKey: ["accounting", "invoice-posting", companyId, invoiceId],
    enabled: Boolean(companyId) && on && signed,
    queryFn: async () => {
      const { data, error } = await supabase.from("accounting_invoice_posting_queue").select("status, last_error")
        .eq("company_id", companyId as string).eq("invoice_id", invoiceId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  if (!on || !signed || !isSuccess) return null;

  const stuck = row?.status === "failed" || row?.status === "dead_letter";
  const done = row?.status === "posted";
  const reason = waitingReason(stuck ? row?.last_error ?? "unknown" : null);
  const text = done ? "This invoice is in your accounts."
    : row?.status === "skipped" ? "This invoice is not in your accounts. It was signed before they started collecting invoices."
    : stuck ? `Not in your accounts yet. ${reason.reason} The invoice and its payments are not affected.`
    : "It will be added to your accounts within a minute or two.";
  const Icon = done ? BookCheck : Clock3;

  return (
    <Card className="flex flex-col items-start justify-between gap-3 p-4 shadow-elegant-sm sm:flex-row sm:items-center" role="region" aria-label="Accounting">
      <div className="flex min-w-0 items-start gap-3">
        <Icon aria-hidden="true" className={done ? "mt-0.5 h-4 w-4 shrink-0 text-success" : "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"} />
        <div><h2 className="text-sm font-semibold">Accounting</h2><p className="text-sm text-muted-foreground">{text}</p></div>
      </div>
      {!done && <Button asChild size="sm" variant="outline" className="shrink-0"><Link to="/app/accounting/waiting">See waiting list</Link></Button>}
    </Card>
  );
}
