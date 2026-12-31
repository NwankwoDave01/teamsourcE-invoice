import { formatCurrency, formatDate } from "@/lib/format";
import { invoiceLineAmounts } from "@/lib/invoiceLineAmounts";
import { UNIT_CODE_OPTIONS } from "@/lib/nrs/codes";
import { documentText, paymentMeansText } from "@/lib/nrs/displayLabels";
import type { NrsMode } from "@/lib/nrs/invoiceMode";
import { isSignedByNrs } from "@/lib/nrs/invoiceRecord";
import { resolveQrImageSource } from "@/lib/nrs/qrDisplay";
import { vatText } from "@/lib/nrs/vatChoices";
import type { NRSResource } from "@/hooks/useNrsMasterData";

interface Party { name?: string | null; tin?: string | null; rc_number?: string | null; address_line1?: string | null; city?: string | null; state?: string | null; email?: string | null; phone?: string | null }

export interface DocumentInvoice {
  number: string; customer_name: string; invoice_type?: string | null; issue_date: string; due_date: string; status: string; currency?: string | null;
  subtotal: number | string; tax: number | string; total: number | string; subtotal_text?: string | null; tax_text?: string | null; total_text?: string | null;
  irn?: string | null; nrs_signed_at?: string | null; submission_status?: string | null; qr_code?: string | null; qr_code_data?: string | null;
  notes?: string | null; po_reference?: string | null; payment_means_code?: string | null;
  lines?: { description: string; qty: number | string; unit_price: number | string; unit_price_text?: string | null; tax_rate: number | string; tax_category?: string | null; discount_amount?: number | string | null; unit_code?: string | null }[];
}

/** The invoice as the customer receives it. The preview, the print and the PDF are all drawn from this, so they always agree. */
export interface InvoiceDocument {
  title: string; number: string;
  /** Why this copy is not a finished tax invoice. Null once it is. */
  mark: string | null;
  seller: { name: string; facts: string[] }; buyer: { name: string; facts: string[] };
  facts: { label: string; value: string }[];
  lines: { description: string; quantity: string; price: string; vat: string; amount: string; discount: string | null }[];
  subtotal: string; tax: string; total: string; notes: string | null;
  irn: string | null; qr: string | null;
}

const EACH = new Set(["EA", "PCE", "H87"]);

export function partyFacts(party: Party | null | undefined, contact: boolean): string[] {
  if (!party) return [];
  const place = [party.address_line1, party.city, party.state !== party.city && party.state].filter(Boolean).join(", ");
  const tax = party.tin ? `TIN ${party.tin}` : party.rc_number ? `CAC number ${party.rc_number}` : "";
  return [place, tax, contact ? [party.email, party.phone].filter(Boolean).join(" · ") : ""].filter(Boolean);
}

export function invoiceDocument({ invoice, company, customer, mode, original, units = UNIT_CODE_OPTIONS, invoiceTypes = [], paymentMeans = [] }: {
  invoice: DocumentInvoice; company?: Party | null; customer?: Party | null; mode?: NrsMode | null; original?: { number: string } | null;
  units?: readonly { code: string; label: string }[]; invoiceTypes?: readonly NRSResource[]; paymentMeans?: readonly NRSResource[];
}): InvoiceDocument {
  const currency = invoice.currency || "NGN";
  const money = (value: number | string | null | undefined) => formatCurrency(value ?? 0, currency);
  const signed = isSignedByNrs(invoice);
  const kind = documentText(invoice.invoice_type, invoiceTypes);
  const payBy = paymentMeansText(invoice.payment_means_code, paymentMeans);
  const date = (value: string) => value ? formatDate(value) : "";
  return {
    title: kind === "Sales invoice" ? "Invoice" : kind,
    number: invoice.number,
    mark: signed ? mode === "sandbox" ? "Test. Not a real tax invoice" : null : "Not signed by NRS yet",
    seller: { name: company?.name || "Your company", facts: partyFacts(company, true) },
    buyer: { name: invoice.customer_name || "Your customer", facts: partyFacts(customer, false) },
    facts: [
      { label: "Invoice date", value: date(invoice.issue_date) },
      { label: "Payment due", value: date(invoice.due_date) },
      { label: "How to pay", value: payBy ?? "" },
      { label: "Your order number", value: invoice.po_reference ?? "" },
      { label: "Corrects invoice", value: original?.number ?? "" },
    ].filter((fact) => fact.value),
    lines: (invoice.lines ?? []).map((line) => {
      const discount = Number(line.discount_amount ?? 0);
      const unit = line.unit_code && !EACH.has(line.unit_code) ? units.find((option) => option.code === line.unit_code)?.label.toLowerCase() : null;
      const { net } = invoiceLineAmounts({ qty: Number(line.qty), unit_price: Number(line.unit_price), tax_rate: Number(line.tax_rate), tax_category: line.tax_category, discount_amount: discount });
      return {
        description: line.description, quantity: [String(Number(line.qty)), unit].filter(Boolean).join(" "), price: money(line.unit_price_text ?? line.unit_price),
        vat: vatText(line.tax_category ?? "S", Number(line.tax_rate)).replace(" VAT", ""), amount: money(net.toFixed(2)), discount: discount > 0 ? `${money(discount)} off` : null,
      };
    }),
    subtotal: money(invoice.subtotal_text ?? invoice.subtotal), tax: money(invoice.tax_text ?? invoice.tax), total: money(invoice.total_text ?? invoice.total),
    notes: invoice.notes?.trim() || null,
    irn: signed ? invoice.irn ?? null : null,
    qr: signed ? resolveQrImageSource(invoice.qr_code, invoice.qr_code_data) : null,
  };
}
