import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/card";
import type { useCurrentCompany, useCustomer, useInvoice } from "@/hooks/useCompanyData";
import { useNrsMasterData } from "@/hooks/useNrsMasterData";
import { formatCurrency, formatDate } from "@/lib/format";
import { invoiceLineAmounts } from "@/lib/invoiceLineAmounts";
import { perUnit, TRANSACTION_TYPE_OPTIONS, UNIT_CODE_OPTIONS } from "@/lib/nrs/codes";
import { paymentMeansText } from "@/lib/nrs/displayLabels";
import { vatText } from "@/lib/nrs/vatChoices";

type Data<T extends (...args: never[]) => { data?: unknown }> = NonNullable<ReturnType<T>["data"]>;
type PlacedParty = { address_line1?: string | null; city?: string | null; state?: string | null; tin?: string | null; rc_number?: string | null };

const EACH = new Set(["EA", "PCE", "H87"]);

/** Address and tax number, leaving out whatever is not known. */
function PartyFacts({ party }: { party: PlacedParty | null | undefined }) {
  const place = [party?.address_line1, party?.city, party?.state !== party?.city && party?.state].filter(Boolean).join(", ");
  return (
    <div className="mt-0.5 break-words text-sm text-muted-foreground">
      {place && <p>{place}</p>}
      {party?.tin ? <p>TIN {party.tin}</p> : party?.rc_number && <p>CAC number {party.rc_number}</p>}
    </div>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="break-words text-sm font-medium">{children}</dd></div>
);

/** The invoice itself, in the words the customer would use. */
export function InvoicePaper({ invoice, company, customer, original }: {
  invoice: Data<typeof useInvoice>; company?: Data<typeof useCurrentCompany> | null; customer?: Data<typeof useCustomer> | null; original?: { number: string } | null;
}) {
  const { data: paymentMeans } = useNrsMasterData("payment-means");
  const { data: unitCodes } = useNrsMasterData("unit-codes");
  const currency = invoice.currency ?? "NGN";
  const money = (value: string | number) => formatCurrency(value, currency);
  const units = unitCodes?.length ? unitCodes : UNIT_CODE_OPTIONS;
  const unitName = (code: string | null) => {
    const label = code && !EACH.has(code) && units.find((unit) => unit.code === code)?.label;
    return label ? ` ${perUnit(label)}` : "";
  };
  const payBy = paymentMeansText(invoice.payment_means_code, paymentMeans);
  const sale = TRANSACTION_TYPE_OPTIONS.find((option) => option.value === invoice.transaction_type)?.label;
  const lines = invoice.lines ?? [];

  return (
    <Card className="min-w-0 p-5 shadow-elegant-sm sm:p-8">
      <div className="grid gap-6 border-b border-border pb-6 sm:grid-cols-2 sm:gap-8">
        <div className="min-w-0"><p className="text-sm text-muted-foreground">From</p><p className="mt-1 break-words font-semibold">{company?.name ?? "—"}</p><PartyFacts party={company} /></div>
        <div className="min-w-0"><p className="text-sm text-muted-foreground">To</p>
          <p className="mt-1 break-words font-semibold">
            {invoice.customer_id ? <Link to={`/app/customers/${invoice.customer_id}/edit`} className="rounded text-primary underline-offset-4 hover:underline">{invoice.customer_name}</Link> : invoice.customer_name}
          </p>
          <PartyFacts party={customer} /></div>
      </div>

      <dl className="grid grid-cols-2 gap-4 border-b border-border py-5 lg:grid-cols-4">
        <Fact label="Invoice date">{formatDate(invoice.issue_date)}</Fact>
        <Fact label="Payment due">{formatDate(invoice.due_date)}</Fact>
        {payBy && <Fact label="How they will pay">{payBy}</Fact>}
        {sale && <Fact label="Kind of sale">{sale}</Fact>}
        {invoice.supply_date && <Fact label="Supplied on">{formatDate(invoice.supply_date)}</Fact>}
        {invoice.po_reference && <Fact label="Customer's order number">{invoice.po_reference}</Fact>}
        {invoice.payment_terms && <Fact label="Payment terms">{invoice.payment_terms}</Fact>}
        {currency !== "NGN" && invoice.exchange_rate != null && <Fact label="Exchange rate">{invoice.exchange_rate}</Fact>}
        {invoice.original_invoice_id && (
          <Fact label="Corrects invoice">
            <Link className="text-primary underline-offset-4 hover:underline" to={`/app/invoices/${invoice.original_invoice_id}`}>{original?.number ?? "Open it"}</Link>
          </Fact>
        )}
      </dl>

      {lines.length === 0 ? <p className="border-b border-border py-6 text-sm text-muted-foreground">This invoice has no items.</p> : (
        <ul aria-label="Items">
          {lines.map((line) => {
            const discount = Number(line.discount_amount ?? 0);
            const { net } = invoiceLineAmounts({ ...line, qty: Number(line.qty), unit_price: Number(line.unit_price), tax_rate: Number(line.tax_rate), discount_amount: discount });
            return (
              <li key={line.id} className="flex items-start justify-between gap-4 border-b border-border py-4">
                <div className="min-w-0">
                  <p className="break-words font-semibold">{line.description}</p>
                  <p className="text-sm tabular-nums text-muted-foreground">
                    {Number(line.qty)} × {money(line.unit_price_text ?? line.unit_price)}{unitName(line.unit_code)} · {vatText(line.tax_category, Number(line.tax_rate))}
                    {discount > 0 && ` · ${money(discount)} off`}
                  </p>
                </div>
                <p className="whitespace-nowrap font-semibold tabular-nums">{money(net.toFixed(2))}</p>
              </li>
            );
          })}
        </ul>
      )}

      <dl className="ml-auto mt-5 w-full space-y-2 text-sm sm:max-w-xs">
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Before VAT</dt><dd className="tabular-nums">{money(invoice.subtotal_text)}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">VAT</dt><dd className="tabular-nums">{money(invoice.tax_text)}</dd></div>
        <div className="flex justify-between gap-4 border-t border-border pt-3 text-lg font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(invoice.total_text)}</dd></div>
      </dl>

      {invoice.notes && (
        <div className="mt-6 rounded-xl bg-muted/50 p-4 text-sm"><p className="text-muted-foreground">Note to the customer</p><p className="whitespace-pre-line break-words">{invoice.notes}</p></div>
      )}
    </Card>
  );
}
