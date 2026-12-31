import { BookOpenCheck, Building2, CalendarCheck2, ContactRound, Handshake, LayoutDashboard, LineChart, PieChart, Receipt, SlidersHorizontal, TrendingUp, UserPlus, Workflow, type LucideIcon } from "lucide-react";
import type { Hue } from "@/lib/accounting/words";

export type ProPart = "Sales" | "Accounting";
export interface ProFeature { title: string; to: string; icon: LucideIcon; hue: Hue; line: string; gives: [string, string, string] }

/** What each Pro page does for the business, shown to companies on Basic. Only list what works today. */
export const PRO_FEATURES: Record<ProPart, ProFeature[]> = {
  Sales: [
    { title: "Sales overview", to: "/app/crm", icon: LayoutDashboard, hue: "blue", line: "See how sales are going, in one page.", gives: ["Money in open deals", "Follow-ups that are late", "What your team did this month"] },
    { title: "Leads", to: "/app/crm/leads", icon: UserPlus, hue: "orange", line: "Keep everyone who might buy from you in one place.", gives: ["Every enquiry on one list", "Know who to call next", "Make a lead a customer in one step"] },
    { title: "Contacts", to: "/app/crm/contacts", icon: ContactRound, hue: "green", line: "The people you deal with at each company.", gives: ["Names, phone numbers and emails", "Every call and meeting kept", "See which company they belong to"] },
    { title: "Accounts", to: "/app/crm/accounts", icon: Building2, hue: "violet", line: "Everything about a customer on one page.", gives: ["Their people, deals and invoices", "Notes and files", "What to do next for them"] },
    { title: "Deals", to: "/app/crm/deals", icon: Handshake, hue: "rose", line: "Drag each deal from first talk to won.", gives: ["A board you can drag", "How much each stage is worth", "Late deals stand out"] },
    { title: "Activities", to: "/app/crm/activities", icon: CalendarCheck2, hue: "cyan", line: "Calls, meetings and tasks, with a calendar.", gives: ["Today’s follow-ups first", "Reminders before they are due", "A calendar for your team"] },
    { title: "Sales reports", to: "/app/crm/reports", icon: LineChart, hue: "blue", line: "See what is working and who is selling.", gives: ["Deals won and lost", "How each person is doing", "Where your best leads come from"] },
    { title: "Automation", to: "/app/crm/automation", icon: Workflow, hue: "violet", line: "Let routine sales steps happen by themselves.", gives: ["Share new leads around your team", "Create tasks by rule", "Ask for approval on big deals"] },
  ],
  Accounting: [
    { title: "Accounting overview", to: "/app/accounting", icon: TrendingUp, hue: "green", line: "Know whether you made a profit.", gives: ["Money in and money out", "What is in the bank", "What customers owe you"] },
    { title: "Expenses", to: "/app/accounting/expenses/new", icon: Receipt, hue: "orange", line: "Record what you spend in a few seconds.", gives: ["Pick what it was for", "VAT kept separately", "Goes straight into your accounts"] },
    { title: "Journal entries", to: "/app/accounting/journals", icon: BookOpenCheck, hue: "violet", line: "Every entry behind your figures.", gives: ["Invoices and payments go in for you", "A second person can approve", "Nothing is ever lost"] },
    { title: "Financial reports", to: "/app/accounting/reports", icon: PieChart, hue: "cyan", line: "The reports your accountant asks for.", gives: ["Profit and loss", "Balance sheet", "Print or download"] },
  ],
};

export const PRO_SETUP: Record<ProPart, { title: string; icon: LucideIcon; line: string; items: [string, string][] }> = {
  Sales: {
    title: "Sales setup", icon: SlidersHorizontal, line: "Make Sales work the way your business does.",
    items: [["Pipelines", "The stages a deal goes through"], ["Your own fields", "Extra details on leads, contacts and deals"], ["Automation", "Steps that happen by themselves"], ["Web forms", "Enquiries from your website become leads"], ["Sales teams", "Who sees and manages what"], ["Your own modules", "Keep track of anything else you sell or run"]],
  },
  Accounting: {
    title: "Accounting setup", icon: SlidersHorizontal, line: "Get your accounts ready.",
    items: [["Years and months", "Open and close your books"], ["Bank accounts", "Where your money is kept"], ["Who approves", "Ask for a second person, or not"], ["Chart of accounts", "The headings your money is sorted under"]],
  },
};

/** The feature a web address belongs to; the first one stands for the whole part. */
export function proFeatureFor(part: ProPart, pathname: string): ProFeature {
  const [first, ...rest] = PRO_FEATURES[part];
  return rest.find((feature) => pathname === feature.to || pathname.startsWith(`${feature.to}/`)) ?? first;
}
