import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NRS_INVOICE_PAYMENT_STATUSES, nrsPaymentStatusLabel, type NrsInvoicePaymentStatus } from "@/lib/nrs/paymentStatus";

type Props = {
  value: NrsInvoicePaymentStatus;
  onChange: (status: NrsInvoicePaymentStatus) => void;
};

/** NRS invoice state is separate from accounting's confirmed payment state. */
export function InitialPaymentStatus({ value, onChange }: Props) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="nrs-payment-status">Payment status</Label>
      <Select value={value} onValueChange={(status) => onChange(status as NrsInvoicePaymentStatus)}>
        <SelectTrigger id="nrs-payment-status"><SelectValue /></SelectTrigger>
        <SelectContent>
          {NRS_INVOICE_PAYMENT_STATUSES.map((status) => (
            <SelectItem key={status} value={status}>{nrsPaymentStatusLabel(status)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        This value is sent to NRS and does not create an accounting payment. Paid invoices remain flagged for reconciliation until a confirmed payment and posted journal match the invoice.
      </p>
      <p className="text-xs text-muted-foreground">PARTIAL requires an amount in the NRS payment-status update flow and is not available during invoice creation.</p>
    </div>
  );
}
