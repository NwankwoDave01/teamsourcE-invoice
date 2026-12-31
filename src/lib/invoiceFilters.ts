import type { DBInvoiceStatus } from "@/hooks/useCompanyData";
import { needsOriginalInvoice } from "../../supabase/functions/_shared/nrsInvoiceType";

interface PayableInvoice {
  status: DBInvoiceStatus;
  due_date: string;
  invoice_type?: string;
  total?: number | string;
  amount_paid?: number | string | null;
  nrs_payment_status?: string | null;
  payment_status?: string | null;
}

/** A signed sales invoice the customer has not fully paid. Credit and debit notes are not money owed on their own. */
export function isOwedInvoice(invoice: PayableInvoice): boolean {
  if (invoice.status !== "Signed" && invoice.status !== "Confirmed") return false;
  if (needsOriginalInvoice(invoice.invoice_type) || invoice.nrs_payment_status === "PAID" || invoice.payment_status === "Paid") return false;
  return invoice.total === undefined || Number(invoice.amount_paid ?? 0) < Number(invoice.total);
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function isOverdueInvoice(invoice: PayableInvoice, today: Date): boolean {
  if (!isOwedInvoice(invoice)) return false;
  const [year, month, day] = invoice.due_date.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day) < startOfDay(today);
}

interface FilterableInvoice {
  status: DBInvoiceStatus;
  issue_date: string;
  due_date: string;
  customer_id: string | null;
  customer_name: string;
  total: number | string;
  invoice_type?: string;
  amount_paid?: number | string | null;
  nrs_payment_status?: string | null;
}

/** Invoices without a linked customer record are grouped by the name printed on them. */
export function invoiceCustomerKey(invoice: Pick<FilterableInvoice, "customer_id" | "customer_name">): string {
  return invoice.customer_id ?? `name:${invoice.customer_name}`;
}

export function invoiceCustomerOptions(invoices: readonly Pick<FilterableInvoice, "customer_id" | "customer_name">[]) {
  const options = new Map<string, string>();
  for (const invoice of invoices) {
    const key = invoiceCustomerKey(invoice);
    if (!options.has(key)) options.set(key, invoice.customer_name);
  }
  return [...options].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

export interface InvoiceListFilters {
  /** Inclusive yyyy-mm-dd bounds on the issue date; empty means no bound. */
  issuedFrom: string;
  issuedTo: string;
  /** Inclusive bounds on the invoice total, as typed; empty means no bound. */
  minAmount: string;
  maxAmount: string;
  customer: string | null;
  overdueOnly: boolean;
}

function toBound(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function matchesInvoiceFilters(invoice: FilterableInvoice, filters: InvoiceListFilters, today: Date): boolean {
  const issued = invoice.issue_date.slice(0, 10);
  if (filters.issuedFrom && issued < filters.issuedFrom) return false;
  if (filters.issuedTo && issued > filters.issuedTo) return false;
  const min = toBound(filters.minAmount);
  const max = toBound(filters.maxAmount);
  const total = Number(invoice.total);
  if (min !== null && total < min) return false;
  if (max !== null && total > max) return false;
  if (filters.customer && invoiceCustomerKey(invoice) !== filters.customer) return false;
  if (filters.overdueOnly && !isOverdueInvoice(invoice, today)) return false;
  return true;
}
