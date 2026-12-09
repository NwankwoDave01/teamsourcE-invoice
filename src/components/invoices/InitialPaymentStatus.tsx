import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";

/** Informational initial state; payment status is maintained by the payment lifecycle. */
export function InitialPaymentStatus() {
  return (
    <div className="space-y-1.5">
      <Label>Payment status</Label>
      <div><Badge variant="secondary">Pending</Badge></div>
      <p className="text-xs text-muted-foreground">
        New invoices start as Pending. Confirmed payments update this status automatically.
      </p>
    </div>
  );
}
