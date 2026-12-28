import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NRS_INVOICE_PAYMENT_STATUSES, nrsPaymentStatusLabel, type NrsInvoicePaymentStatus } from "@/lib/nrs/paymentStatus";

type Props = {
  value: NrsInvoicePaymentStatus;
  onChange: (status: NrsInvoicePaymentStatus) => void;
};

/** NRS invoice state is separate from the payments recorded on the invoice. */
export function InitialPaymentStatus({ value, onChange }: Props) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="nrs-payment-status">Payment status</Label>
      <Select value={value} onValueChange={(status) => onChange(status as NrsInvoicePaymentStatus)}>
        <SelectTrigger id="nrs-payment-status"><SelectValue /></SelectTrigger>
        <SelectContent>
          {NRS_INVOICE_PAYMENT_STATUSES.filter((status) => status !== "REJECTED" || value === "REJECTED").map((status) => (
            <SelectItem key={status} value={status}>{nrsPaymentStatusLabel(status)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        This does not record a payment in your accounts. NRS gets the invoice as not paid until you record a payment. After signing, record it on the invoice, then tell NRS from the same page.
      </p>
    </div>
  );
}
