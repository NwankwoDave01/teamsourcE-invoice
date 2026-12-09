import { Badge } from "@/components/ui/badge";
import type { InvoicePaymentStatus } from "@/lib/invoicePaymentStatus";

const STYLE_MAP: Record<InvoicePaymentStatus, string> = {
  Pending: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300",
  "Partially Paid": "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300",
  Paid: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
};

export function PaymentStatusBadge({ status }: { status?: string | null }) {
  const normalized: InvoicePaymentStatus =
    status === "Paid" || status === "Partially Paid" ? status : "Pending";
  return (
    <Badge variant="outline" className={STYLE_MAP[normalized]}>
      {normalized}
    </Badge>
  );
}
