import type { Range } from "@/lib/accounting/ledger";
import { isoDay, monthsOf } from "@/lib/accounting/calendar";
import { daysLate, stillToPay } from "@/lib/homeFigures";
import { invoiceStage, paymentGroup, type InvoiceGroup, type StateInvoice } from "@/lib/invoiceState";
import { isSignedByNrs } from "@/lib/nrs/invoiceRecord";
import { needsOriginalInvoice, normalizeInvoiceTypeCode } from "../../supabase/functions/_shared/nrsInvoiceType";

export type ReportInvoice = StateInvoice & { customer_id: string | null; subtotal: number | string; tax: number | string };

const isNaira = (invoice: ReportInvoice) => (invoice.currency || "NGN").toUpperCase() === "NGN";
/** Credit notes take money off; a debit note adds to a sale. */
export const isCreditNote = (invoice: ReportInvoice) => {
  const type = normalizeInvoiceTypeCode(invoice.invoice_type);
  return type.valid && (type.code === "380" || type.code === "393");
};
/** Added up in kobo, so long lists never drift. */
const sum = (invoices: readonly ReportInvoice[], value: (invoice: ReportInvoice) => number) =>
  invoices.reduce((total, invoice) => total + Math.round(value(invoice) * 100), 0) / 100;
const within = (invoices: readonly ReportInvoice[], { from, to }: Range) => invoices.filter(({ issue_date }) => issue_date.slice(0, 10) >= from && issue_date.slice(0, 10) <= to);

const left = (today: Date) => (invoice: ReportInvoice) => { const group = paymentGroup(invoice, today); return group && group !== "paid" ? Math.min(stillToPay(invoice), Number(invoice.total)) : 0; };
const minus = (a: number, b: number) => Math.round((a - b) * 100) / 100;

/** What NRS signed between two dates. Naira only: currencies are never added together. */
export function salesReport(invoices: readonly ReportInvoice[], range: Range, today: Date) {
  const dated = within(invoices, range);
  const signed = dated.filter(isSignedByNrs);
  const naira = signed.filter(isNaira);
  const credits = naira.filter(isCreditNote);
  const charged = naira.filter((invoice) => !isCreditNote(invoice));
  const sales = charged.filter((invoice) => !needsOriginalInvoice(invoice.invoice_type));
  const owed = left(today);
  const unpaid = sum(sales, owed);
  const customers = new Map<string, { id: string; name: string; value: number }>();
  for (const invoice of naira) {
    const id = invoice.customer_id ?? invoice.customer_name;
    const row = customers.get(id) ?? { id, name: invoice.customer_name, value: 0 };
    row.value = Math.round((row.value + Number(invoice.total) * (isCreditNote(invoice) ? -1 : 1)) * 100) / 100;
    customers.set(id, row);
  }
  const stages = dated.map((invoice) => invoiceStage(invoice).group);
  const vatCharged = sum(charged, (invoice) => Number(invoice.tax));
  const vatCredited = sum(credits, (invoice) => Number(invoice.tax));
  return {
    count: sales.length, credits: credits.length, otherCurrencies: signed.length - naira.length,
    invoiced: minus(sum(charged, (invoice) => Number(invoice.total)), sum(credits, (invoice) => Number(invoice.total))),
    credited: sum(credits, (invoice) => Number(invoice.total)),
    paid: minus(sum(sales, (invoice) => Number(invoice.total)), unpaid), paidCount: sales.filter((invoice) => owed(invoice) === 0).length,
    unpaid, late: sum(sales.filter((invoice) => paymentGroup(invoice, today) === "overdue"), owed),
    beforeVat: sum(charged, (invoice) => Number(invoice.subtotal)), vatCharged, vatCredited, vat: minus(vatCharged, vatCredited),
    customers: [...customers.values()].filter((row) => row.value > 0).sort((a, b) => b.value - a.value),
    stage: (group: InvoiceGroup) => stages.filter((item) => item === group).length,
  };
}
export type SalesReport = ReturnType<typeof salesReport>;

/** The same report for each month that has begun, oldest first. */
export function monthlyReport(invoices: readonly ReportInvoice[], range: Range, today: Date) {
  const now = isoDay(today);
  return monthsOf(range).filter((month) => month.from <= now).map((month) => ({ ...month, now: month.from <= now && month.to >= now, ...salesReport(invoices, month, today) }));
}

export const WAITS = [
  { key: "later", label: "Not due yet", from: -Infinity, to: 0 }, { key: "30", label: "1 to 30 days late", from: 1, to: 30 },
  { key: "60", label: "31 to 60 days late", from: 31, to: 60 }, { key: "over", label: "Over 60 days late", from: 61, to: Infinity },
] as const;

/** Everyone who still owes money on an issued invoice, longest wait first. The same invoices Home counts. */
export function owingReport(invoices: readonly ReportInvoice[], today: Date) {
  const open = invoices.filter((invoice) => { const group = paymentGroup(invoice, today); return group !== null && group !== "paid" && stillToPay(invoice) > 0; });
  const naira = open.filter(isNaira);
  const customers = new Map<string, { id: string; customerId: string | null; name: string; count: number; owed: number; days: number }>();
  for (const invoice of naira) {
    const id = invoice.customer_id ?? invoice.customer_name;
    const row = customers.get(id) ?? { id, customerId: invoice.customer_id, name: invoice.customer_name, count: 0, owed: 0, days: -Infinity };
    row.count += 1;
    row.owed = Math.round((row.owed + stillToPay(invoice)) * 100) / 100;
    row.days = Math.max(row.days, daysLate(invoice, today));
    customers.set(id, row);
  }
  return {
    total: sum(naira, stillToPay), count: naira.length, otherCurrencies: open.length - naira.length,
    waits: WAITS.map(({ key, label, from, to }) => ({ key, label, amount: sum(naira.filter((invoice) => { const days = daysLate(invoice, today); return days >= from && days <= to; }), stillToPay) })),
    customers: [...customers.values()].sort((a, b) => b.days - a.days || b.owed - a.owed),
  };
}

/** Everything NRS has been asked about between two dates, newest first. */
export const sentReport = (invoices: readonly ReportInvoice[], range: Range) => within(invoices, range)
  .filter((invoice) => ["signed", "refused", "check"].includes(invoiceStage(invoice).group));
