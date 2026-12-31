import type { DBInvoiceStatus } from "@/hooks/useCompanyData";
import { isOwedInvoice, isOverdueInvoice, startOfDay } from "@/lib/invoiceFilters";
import { needsOriginalInvoice } from "../../supabase/functions/_shared/nrsInvoiceType";
import { hasNrsIrn, isResultUnknown, isSignedByNrs } from "@/lib/nrs/invoiceRecord";

export interface HomeInvoice {
  id: string;
  number: string;
  customer_name: string;
  status: DBInvoiceStatus;
  invoice_type: string;
  currency: string;
  issue_date: string;
  due_date: string;
  total: number | string;
  amount_paid?: number | string | null;
  nrs_payment_status?: string | null;
  payment_status?: string | null;
  submission_status?: string | null;
  nrs_signed_at?: string | null;
  irn?: string | null;
}

const isNaira = (invoice: HomeInvoice) => (invoice.currency || "NGN").toUpperCase() === "NGN";

/** Dates are plain calendar days, so read them without shifting them to another time zone. */
export function calendarDay(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function daysLate(invoice: { due_date: string }, today: Date): number {
  return Math.round((startOfDay(today).getTime() - calendarDay(invoice.due_date).getTime()) / 86_400_000);
}

export const stillToPay = (invoice: HomeInvoice): number =>
  Math.max(0, Number(invoice.total) - Number(invoice.amount_paid ?? 0));

/** Naira only: amounts in different currencies are never added together. */
export function moneyOwed(invoices: readonly HomeInvoice[], today: Date) {
  const owed = invoices.filter(isOwedInvoice);
  const naira = owed.filter(isNaira);
  const overdue = naira.filter((invoice) => isOverdueInvoice(invoice, today));
  const sum = (rows: HomeInvoice[]) => rows.reduce((total, invoice) => total + stillToPay(invoice), 0);
  return {
    total: sum(naira),
    count: naira.length,
    overdue: sum(overdue),
    overdueCount: overdue.length,
    otherCurrencies: owed.length - naira.length,
  };
}

export function overdueInvoices<T extends HomeInvoice>(invoices: readonly T[], today: Date): T[] {
  return invoices.filter((invoice) => isOverdueInvoice(invoice, today))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

export function dueNextInvoices<T extends HomeInvoice>(invoices: readonly T[], today: Date): T[] {
  return invoices.filter((invoice) => isOwedInvoice(invoice) && !isOverdueInvoice(invoice, today))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Sent to NRS without a clear answer. Practice invoices with made-up references are left out: NRS cannot answer for them. */
export const needsNrsCheck = (invoice: HomeInvoice): boolean =>
  isResultUnknown(invoice) || (invoice.status === "Submitted" && hasNrsIrn(invoice));

/** Where this month's invoices stand. Drafts are left out: nobody has finished them yet. */
export function nrsMonth(invoices: readonly HomeInvoice[], today: Date) {
  const month = invoices.filter((invoice) => {
    const issued = calendarDay(invoice.issue_date);
    return issued.getFullYear() === today.getFullYear() && issued.getMonth() === today.getMonth();
  });
  const signed = month.filter(isSignedByNrs).length;
  const fixing = month.filter((invoice) => invoice.status === "Rejected").length;
  const checking = month.filter(needsNrsCheck).length;
  const ready = month.filter((invoice) => invoice.status === "Ready" && !needsNrsCheck(invoice)).length;
  return { signed, fixing, checking, ready, total: signed + fixing + checking + ready };
}

export interface MonthPoint { key: string; label: string; invoiced: number; paid: number }
export interface WeekPoint { key: string; label: string; count: number }

const isNote = (invoice: HomeInvoice) => needsOriginalInvoice(invoice.invoice_type);

const issuedSales = (invoices: readonly HomeInvoice[]) =>
  invoices.filter((invoice) => (invoice.status === "Signed" || invoice.status === "Confirmed") && !isNote(invoice));

/** Naira invoiced in each of the last six months, and how much of that has been paid. */
export function monthlyMoney(invoices: readonly HomeInvoice[], today: Date): MonthPoint[] {
  const points = Array.from({ length: 6 }, (_, index) => {
    const start = new Date(today.getFullYear(), today.getMonth() - 5 + index, 1);
    return { key: `${start.getFullYear()}-${start.getMonth()}`, label: start.toLocaleDateString("en-GB", { month: "short" }), invoiced: 0, paid: 0 };
  });
  const byKey = new Map(points.map((point) => [point.key, point]));
  for (const invoice of issuedSales(invoices)) {
    const issued = calendarDay(invoice.issue_date);
    const point = byKey.get(`${issued.getFullYear()}-${issued.getMonth()}`);
    if (!point || !isNaira(invoice)) continue;
    point.invoiced += Number(invoice.total);
    point.paid += Number(invoice.total) - (isOwedInvoice(invoice) ? stillToPay(invoice) : 0);
  }
  return points;
}

/** Invoices issued in each of the last 26 weeks, ending with the current week. */
export function weeklyInvoices(invoices: readonly HomeInvoice[], today: Date): WeekPoint[] {
  const end = startOfDay(today);
  const monday = new Date(end.getFullYear(), end.getMonth(), end.getDate() - ((end.getDay() + 6) % 7));
  const weeks = Array.from({ length: 26 }, (_, index) => {
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (25 - index));
    return { key: start.toDateString(), start, label: start.toLocaleDateString("en-GB", { day: "numeric", month: "short" }), count: 0 };
  });
  for (const invoice of issuedSales(invoices)) {
    const days = Math.round((calendarDay(invoice.issue_date).getTime() - weeks[0].start.getTime()) / 86_400_000);
    const week = weeks[Math.floor(days / 7)];
    if (days >= 0 && week) week.count += 1;
  }
  return weeks.map(({ key, label, count }) => ({ key, label, count }));
}

type CustomerDetails = { buyer_type: string | null; status?: string; tin: string | null; email: string | null; address_line1: string | null; city: string | null; state: string | null };

/** Customers an NRS invoice would be refused for. Individuals are left out: these are optional for them. */
export function customersMissingDetails<T extends CustomerDetails>(customers: readonly T[]): T[] {
  return customers.filter((customer) => customer.status !== "Inactive" && customer.buyer_type !== "individual"
    && [customer.tin, customer.email, customer.address_line1, customer.city, customer.state].some((value) => !value?.trim()));
}
