import { stillToPay } from "@/lib/homeFigures";
import { paymentGroup, type StateInvoice } from "@/lib/invoiceState";

export interface CustomerMoney { count: number; owed: number; otherCurrency: boolean }

/** What each customer still owes on signed sales invoices. Naira only: currencies are never added together. */
export function customerMoney(invoices: readonly (StateInvoice & { customer_id: string | null })[], today: Date) {
  const money = new Map<string, CustomerMoney>();
  for (const invoice of invoices) {
    if (!invoice.customer_id) continue;
    const row = money.get(invoice.customer_id) ?? { count: 0, owed: 0, otherCurrency: false };
    row.count += 1;
    const group = paymentGroup(invoice, today);
    if (group && group !== "paid") {
      if ((invoice.currency || "NGN").toUpperCase() === "NGN") row.owed += stillToPay(invoice);
      else row.otherCurrency = true;
    }
    money.set(invoice.customer_id, row);
  }
  return money;
}
