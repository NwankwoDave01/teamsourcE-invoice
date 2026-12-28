import { Link } from "react-router-dom";
import { explainNrsError, type NrsErrorHelp } from "@/lib/nrs/errorHelp";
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
  const refused = invoice.submission_status === "rejected";
  const links: Record<NonNullable<NrsErrorHelp["where"]>, [to: string, label: string] | null> = {
    customer: customerId ? [`/app/customers/${customerId}/edit`, "Open customer"] : null,
    company: ["/app/settings", "Open Settings"],
    connection: ["/app/settings", "Open Settings"],
    products: ["/app/products", "Open products"],
    invoice: null,
  };

  return (
    <section aria-label="Rejection details" className={className}>
      <div className="rounded-xl bg-destructive/10 p-4 text-sm">
        <h3 className="font-semibold">{!rejected ? "Why it was refused last time" : refused ? "Why NRS refused it" : "This invoice was rejected"}</h3>
        {reasons.length > 0 ? (
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {reasons.map((reason, index) => {
              const help = explainNrsError(reason);
              if (!help) return <li key={index} className="break-words">{reason}</li>;
              const link = help.where && links[help.where];
              return (
                <li key={index} className="break-words">
                  <span className="font-medium">{help.problem}</span> {help.fix}{" "}
                  {link && <Link className="font-medium underline underline-offset-4" to={link[0]}>{link[1]}</Link>}
                  <span className="mt-0.5 block text-xs text-muted-foreground">NRS said: {reason}</span>
                </li>
              );
            })}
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
