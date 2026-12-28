import { invoicePayment, invoiceStage, type StateInvoice, type Tone } from "@/lib/invoiceState";
import { cn } from "@/lib/utils";

const TONES: Record<Tone, string> = {
  good: "bg-success/10 text-success",
  info: "bg-accent text-accent-foreground",
  warn: "bg-warning/15 text-amber-800 dark:text-amber-300",
  bad: "bg-destructive/10 text-destructive",
  quiet: "bg-muted text-muted-foreground",
};

function StatePill({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full align-middle px-2.5 py-0.5 text-xs font-medium", TONES[tone])}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

export function InvoiceStagePill({ invoice }: { invoice: StateInvoice }) {
  return <StatePill {...invoiceStage(invoice)} />;
}

/** `whenNone` is shown for invoices nobody owes money on yet. */
export function InvoicePaymentPill({ invoice, whenNone = null }: { invoice: StateInvoice; whenNone?: React.ReactNode }) {
  const payment = invoicePayment(invoice, new Date());
  if (!payment) return <>{whenNone}</>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 align-middle">
      <StatePill label={payment.label} tone={payment.tone} />
      {payment.hint && <span className="whitespace-nowrap text-xs text-muted-foreground">{payment.hint}</span>}
    </span>
  );
}
