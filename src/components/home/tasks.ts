import { CalendarClock, CircleHelp, CircleX, FileText, Send, UserRoundPen, type LucideIcon } from "lucide-react";
import { daysLate, needsNrsCheck, overdueInvoices, type HomeInvoice } from "@/lib/homeFigures";
import { formatCurrency } from "@/lib/format";

export type Tone = "warning" | "destructive" | "info" | "neutral";
export interface Task { key: string; to: string; icon: LucideIcon; tone: Tone; title: string; detail: string; action: string }

const money = (invoice: HomeInvoice) => formatCurrency(invoice.total, invoice.currency, 0);
const count = (total: number, one: string, many: string) => (total === 1 ? `1 ${one}` : `${total} ${many}`);

/** With one invoice the button opens it; with more it opens the list. */
const target = (rows: HomeInvoice[], list: string) => (rows.length === 1 ? `/app/invoices/${rows[0].id}` : list);

export function buildTasks(invoices: readonly HomeInvoice[], incompleteCustomers: readonly { id: string; name: string }[], today: Date): Task[] {
  const checking = invoices.filter(needsNrsCheck);
  const rejected = invoices.filter((invoice) => invoice.status === "Rejected");
  const ready = invoices.filter((invoice) => invoice.status === "Ready" && !needsNrsCheck(invoice));
  const drafts = invoices.filter((invoice) => invoice.status === "Draft" || invoice.status === "In Review" || invoice.status === "Approved");
  const overdue = overdueInvoices(invoices, today);
  const tasks: Task[] = [];

  if (checking.length) {
    // One at a time: each has to be settled with NRS before it can be sent again.
    const next = checking[0];
    tasks.push({
      key: "check", to: `/app/invoices/${next.id}`, icon: CircleHelp, tone: "warning", action: "Check",
      title: count(checking.length, "invoice has no clear answer from NRS", "invoices have no clear answer from NRS"),
      detail: `${checking.length > 1 ? "Start with " : ""}${next.number}, ${next.customer_name}`,
    });
  }
  if (rejected.length) tasks.push({
    key: "fix", to: target(rejected, "/app/invoices?status=Rejected"), icon: CircleX, tone: "destructive", action: "Fix",
    title: count(rejected.length, "invoice was refused", "invoices were refused"),
    detail: rejected.length === 1 ? `${rejected[0].number}, ${rejected[0].customer_name}` : "Open one to see the reason and correct it",
  });
  if (ready.length) tasks.push({
    key: "send", to: target(ready, "/app/invoices?status=Ready"), icon: Send, tone: "info", action: "Review",
    title: count(ready.length, "invoice is ready to send to NRS", "invoices are ready to send to NRS"),
    detail: ready.length === 1 ? `${ready[0].customer_name}, ${money(ready[0])}` : "Look them over, then send",
  });
  if (overdue.length) {
    const days = daysLate(overdue[0], today);
    tasks.push({
      key: "overdue", to: target(overdue, "/app/invoices?due=overdue"), icon: CalendarClock, tone: "warning", action: "Follow up",
      title: count(overdue.length, "payment is overdue", "payments are overdue"),
      detail: `${overdue.length > 1 ? "Oldest: " : ""}${overdue[0].customer_name}, ${days} ${days === 1 ? "day" : "days"} late`,
    });
  }
  if (incompleteCustomers.length) tasks.push({
    key: "customers", to: incompleteCustomers.length === 1 ? `/app/customers/${incompleteCustomers[0].id}/edit` : "/app/customers", icon: UserRoundPen, tone: "neutral", action: "Complete",
    title: count(incompleteCustomers.length, "customer is missing details NRS needs", "customers are missing details NRS needs"),
    detail: incompleteCustomers.slice(0, 2).map((customer) => customer.name).join(", ") + (incompleteCustomers.length > 2 ? ` and ${incompleteCustomers.length - 2} more` : ""),
  });
  if (drafts.length) tasks.push({
    key: "drafts", to: target(drafts, drafts.every((invoice) => invoice.status === "Draft") ? "/app/invoices?status=Draft" : "/app/invoices"), icon: FileText, tone: "neutral", action: "Finish",
    title: count(drafts.length, "invoice is not finished", "invoices are not finished"),
    detail: drafts.length === 1 ? `${drafts[0].number}, ${drafts[0].customer_name}` : "Complete them so they can be sent",
  });
  return tasks;
}
