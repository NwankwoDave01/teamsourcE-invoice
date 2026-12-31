import {
  Code2,
  Database,
  GitMerge,
  LayoutGrid,
  MessageSquare,
  ReceiptText,
  Settings,
  Shield,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export const SETUP_PATH = "/app/crm/setup";
/** Link state: pages opened from Setup show a way back to it in the top bar. */
export const FROM_SETUP = { fromSetup: true };

export interface SetupAccess {
  isCompanyAdmin: boolean;
  canManagePipelines: boolean;
  canReadCustomRecords: boolean;
  canUseAccounting: boolean;
}

export interface SetupItem {
  id: string;
  label: string;
  description: string;
  /** Opens inside Setup. */
  section?: string;
  panel?: string;
  /** Opens another page. */
  to?: string;
  /** Other words people might search for. */
  keywords?: string;
  allowed?: (access: SetupAccess) => boolean;
  /** Works on Basic too. Everything else needs Pro, and is shown locked without it. */
  basic?: boolean;
}

export interface SetupCategory {
  title: string;
  icon: LucideIcon;
  /** Tailwind classes for the icon tile. */
  tone: string;
  items: SetupItem[];
}

const SETUP_CATEGORIES: SetupCategory[] = [
  {
    title: "General",
    icon: Settings,
    tone: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
    items: [
      { id: "team", basic: true, label: "Users", description: "Invite people and set their company role.", to: "/app/team", keywords: "team invite member staff", allowed: (a) => a.isCompanyAdmin },
      { id: "crm-users", label: "CRM users", description: "Choose what each person can do in the CRM.", section: "users", panel: "members", keywords: "assign profile role" },
      { id: "teams", label: "Sales teams", description: "Group people so managers see their team’s records.", section: "users", panel: "teams", keywords: "team territory sharing" },
      { id: "company", basic: true, label: "Company settings", description: "Your business name, address and tax details.", to: "/app/settings", keywords: "address tin vat logo" },
    ],
  },
  {
    title: "Security Control",
    icon: Shield,
    tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    items: [
      { id: "profiles", label: "Profiles and permissions", description: "What each CRM profile is allowed to see and change.", section: "profiles", keywords: "roles sharing access rights" },
      { id: "audit", label: "Setup audit log", description: "Who changed CRM access, teams or fields, and when.", section: "audit", keywords: "history governance changes" },
      { id: "company-audit", basic: true, label: "Company audit log", description: "Activity across invoices, customers and settings.", to: "/app/audit-logs", keywords: "history login" },
    ],
  },
  {
    title: "Channels",
    icon: MessageSquare,
    tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
    items: [
      { id: "webforms", label: "Webforms", description: "Forms that turn website visitors into leads.", section: "webforms", keywords: "lead capture website form" },
      { id: "channels", label: "Email, phone and chat", description: "Whether your messaging channels are connected.", section: "channels", keywords: "telephony sms whatsapp social portal smtp" },
    ],
  },
  {
    title: "Customization",
    icon: LayoutGrid,
    tone: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    items: [
      { id: "modules", label: "Custom modules", description: "Create your own record types, such as Projects, and choose their menu name and icon.", section: "modules", panel: "modules", keywords: "module record type object" },
      { id: "fields", label: "Fields", description: "Add your own fields to leads, contacts, deals and custom modules.", section: "modules", panel: "fields", keywords: "custom field layout permission required pick list dropdown extra details" },
      { id: "pipelines", label: "Pipelines and stages", description: "The steps a deal goes through, and stage rules.", to: "/app/crm/pipelines", keywords: "deal stage sales process", allowed: (a) => a.canManagePipelines },
    ],
  },
  {
    title: "Automation",
    icon: Workflow,
    tone: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
    items: [
      { id: "workflows", label: "Workflow rules", description: "Do something automatically when a record changes.", to: "/app/crm/automation?tab=workflows", keywords: "automate trigger action" },
      { id: "assignment", label: "Assignment rules", description: "Send new records to the right person.", to: "/app/crm/automation?tab=assignment", keywords: "owner routing" },
      { id: "scoring", label: "Scoring rules", description: "Give leads points so the best ones stand out.", to: "/app/crm/automation?tab=scoring", keywords: "lead score" },
      { id: "runs", label: "Automation history", description: "What your workflow rules have done.", to: "/app/crm/automation?tab=history", keywords: "run log" },
    ],
  },
  {
    title: "Process Management",
    icon: GitMerge,
    tone: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
    items: [
      { id: "approval-processes", label: "Approval processes", description: "Require a sign-off before a deal is won or a lead converted.", section: "process", panel: "processes", keywords: "approve sign off threshold" },
      { id: "approval-requests", label: "Approval requests", description: "Approve or reject what is waiting.", section: "process", panel: "requests", keywords: "pending queue approve reject" },
    ],
  },
  {
    title: "Data Administration",
    icon: Database,
    tone: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
    items: [
      { id: "import", label: "Import", description: "Bring in leads or contacts from a CSV file.", section: "data", panel: "import", keywords: "csv upload excel spreadsheet" },
      { id: "export", label: "Export", description: "Download all your leads, contacts, deals or accounts.", section: "data", panel: "export", keywords: "csv download backup" },
      { id: "duplicates", label: "Duplicates", description: "Find records entered twice and merge them.", to: "/app/crm/duplicates", keywords: "merge dedupe clean repeated same" },
      { id: "recycle-bin", label: "Recycle bin", description: "Bring back deleted leads, contacts, deals, notes and module records.", section: "data", panel: "recycle", keywords: "deleted undo restore" },
      { id: "retention", label: "Data retention", description: "Clean up old records automatically.", section: "data", panel: "retention", keywords: "compliance delete archive" },
    ],
  },
  {
    title: "Developer Hub",
    icon: Code2,
    tone: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
    items: [
      { id: "webhooks", label: "Webhooks", description: "Tell other systems when CRM records change.", section: "developer", panel: "webhooks", keywords: "integration event" },
      { id: "tokens", label: "API tokens", description: "Keys that let other software use your CRM.", section: "developer", panel: "tokens", keywords: "key integration" },
      { id: "variables", label: "Organization variables", description: "Shared values your team reuses.", section: "developer", panel: "variables", keywords: "constant setting" },
      { id: "api-docs", label: "API reference", description: "Technical guide for developers.", to: "/api-docs", keywords: "documentation" },
    ],
  },
  {
    title: "Invoicing and Accounting",
    icon: ReceiptText,
    tone: "bg-orange-500/10 text-orange-600 dark:text-orange-400",
    items: [
      { id: "nrs", basic: true, label: "NRS Integration", description: "Your e-invoicing connection.", to: "/app/settings?tab=nrs", keywords: "tax e-invoice firs connection keys certificate lists" },
      { id: "accounting-setup", label: "Accounting setup", description: "Months, bank accounts and who approves.", to: "/app/accounting/setup", keywords: "ledger fiscal period year close", allowed: (a) => a.canUseAccounting },
      { id: "chart", label: "Chart of accounts", description: "The headings your money is sorted under.", to: "/app/accounting/chart-of-accounts", keywords: "ledger", allowed: (a) => a.canUseAccounting },
    ],
  },
];

export function getSetupCategories(access: SetupAccess): SetupCategory[] {
  return SETUP_CATEGORIES
    .map((category) => ({ ...category, items: category.items.filter((item) => !item.allowed || item.allowed(access)) }))
    .filter((category) => category.items.length > 0);
}

export function searchSetup(categories: SetupCategory[], term: string): SetupCategory[] {
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return categories;
  return categories
    .map((category) => ({
      ...category,
      items: category.items.filter((item) => {
        const text = `${item.label} ${item.description} ${item.keywords ?? ""} ${category.title}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((category) => category.items.length > 0);
}

export function setupItemPath(item: SetupItem): string {
  if (item.to) return item.to;
  return `${SETUP_PATH}?${new URLSearchParams({ section: item.section ?? "home", ...(item.panel ? { panel: item.panel } : {}) })}`;
}

export function findSetupItem(section: string | null, panel: string | null): SetupItem | undefined {
  if (!section) return undefined;
  const items = SETUP_CATEGORIES.flatMap((category) => category.items).filter((item) => item.section === section);
  return items.find((item) => (item.panel ?? null) === panel);
}

export const SETUP_SECTION_TITLES: Record<string, string> = {
  users: "CRM users and teams",
  profiles: "Profiles and permissions",
  channels: "Email, phone and chat",
  webforms: "Webforms",
  modules: "Modules, fields and layouts",
  process: "Approvals",
  data: "Data administration",
  developer: "Developer hub",
  audit: "Setup audit log",
};
