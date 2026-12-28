import { Link } from "react-router-dom";
import { rejectionReasons, showsLastRejection, type ProtectedInvoice } from "@/lib/nrs/invoiceProtection";

/** Why the invoice was rejected, and where to correct it. */
export function InvoiceRejectionNotice({ invoice, customerId, className }: {
  invoice: ProtectedInvoice;
  customerId?: string | null;
  className?: string;
}) {
  if (!showsLastRejection(invoice)) return null;
  const reasons = rejectionReasons(invoice);
  const rejected = invoice.status === "Rejected";

  return (
    <section aria-label="Rejection details" className={className}>
      <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <h3 className="font-semibold">{rejected ? "This invoice was rejected" : "Why it was rejected last time"}</h3>
        {reasons.length > 0 ? (
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {reasons.map((reason, index) => <li key={index} className="break-words">{reason}</li>)}
          </ul>
        ) : (
          <p className="mt-2 text-muted-foreground">No reason was saved with this invoice.</p>
        )}
        <p className="mt-3 text-muted-foreground">
          Phone, address and TIN come from{" "}
          {customerId
            ? <Link className="font-medium text-foreground underline underline-offset-4" to={`/app/customers/${customerId}/edit`}>the customer record</Link>
            : "the customer record"}
          {" "}or your company settings, so correct those there. Everything else is corrected on the invoice.
        </p>
      </div>
    </section>
  );
}
