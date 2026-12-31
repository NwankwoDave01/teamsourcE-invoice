import type { AccountingAccountType, AccountingAuditEntry, AccountingJournalEntry, AccountingJournalStatus } from "@/integrations/supabase/appSchema";

export type Hue = "blue" | "green" | "violet" | "orange" | "rose" | "cyan" | "grey";

/** Plain name first, the name accountants use beside it. */
export const GROUPS: Record<AccountingAccountType, { title: string; note: string; hue: Hue }> = {
  asset: { title: "What you own", note: "Assets", hue: "blue" },
  liability: { title: "What you owe", note: "Liabilities", hue: "orange" },
  equity: { title: "The owners’ share", note: "Equity", hue: "violet" },
  revenue: { title: "Money earned", note: "Income", hue: "green" },
  expense: { title: "Money spent", note: "Expenses", hue: "rose" },
};

export const ENTRY_STATUS: Record<AccountingJournalStatus, { label: string; hue: Hue }> = {
  draft: { label: "Draft", hue: "grey" },
  submitted: { label: "Waiting for approval", hue: "violet" },
  approved: { label: "Approved, not added yet", hue: "cyan" },
  rejected: { label: "Sent back", hue: "rose" },
  posted: { label: "In your accounts", hue: "green" },
  reversed: { label: "Taken back out", hue: "orange" },
};

type Entry = Pick<AccountingJournalEntry, "description" | "reference" | "reversal_of_journal_id" | "source_module">;
export type EntryKind = "invoice" | "payment" | "undo" | "opening" | "year-end" | "person";

export function entryKind(entry: Entry): EntryKind {
  if (entry.reversal_of_journal_id) return "undo";
  const source = entry.source_module ?? "";
  if (source === "invoice") return "invoice";
  if (/payment/.test(source)) return "payment";
  if (/opening/.test(source)) return "opening";
  if (source === "fiscal_year_close") return "year-end";
  return "person";
}

/** What an entry is about. Entries TS360 adds by itself are stored with set phrases, reworded here. */
export function entryTitle(description: string | null | undefined): string {
  const text = (description ?? "").trim();
  if (/^Reversal: /.test(text)) return `Undo: ${entryTitle(text.replace(/^Reversal: /, ""))}`;
  return text
    .replace(/^Invoice posting: /, "Invoice ")
    .replace(/^Customer payment \S+ for invoice /, "Payment for ")
    .replace(/^Bank opening balance: /, "Money already in ")
    .replace(/^Year-end closing journal: /, "Year closed: ") || "Entry";
}

/** The reference a person typed. TS360’s own references are only for the system. */
export const entryReference = (entry: Pick<Entry, "reference" | "source_module" | "reversal_of_journal_id">) =>
  entry.reference && !entry.reversal_of_journal_id && !(entry.source_module && entry.reference.startsWith(`${entry.source_module}:`)) ? entry.reference : null;

const AUDIT: Record<string, string> = {
  "journal.created": "Written", "journal.updated": "Changed", "journal.submitted": "Sent for approval", "journal.approved": "Approved",
  "journal.rejected": "Sent back", "journal.posted": "Added to your accounts", "journal.auto_posted": "Added to your accounts by TS360",
  "journal.reversed": "Taken back out", "journal.reversal_posted": "Added to undo another entry",
};
export const auditWords = (entry: Pick<AccountingAuditEntry, "action">) => AUDIT[entry.action ?? ""] ?? "Changed";
export function auditReason(entry: Pick<AccountingAuditEntry, "details">): string | null {
  const details = entry.details as { reason?: unknown } | null | undefined;
  return details && typeof details === "object" && typeof details.reason === "string" ? details.reason : null;
}

/** Says why something was refused, in plain words. */
export function accountingProblem(error: unknown): string {
  const text = error instanceof Error ? error.message : "";
  if (/Resolve all draft/i.test(text)) return "Some entries in this month are not finished. Add them to your accounts or send them back first.";
  if (/different authorized user must approve/i.test(text)) return "Someone else must approve this, because you wrote it.";
  if (/different authorized user must post/i.test(text)) return "Someone else must add this to the accounts, because you approved it.";
  if (/closed fiscal year/i.test(text)) return "This year is closed, so its months can’t be reopened.";
  if (/period/i.test(text) && /open|closed|eligible/i.test(text)) return "That date is in a month that is closed or not added yet.";
  if (/not posted, rejected or reversed/i.test(text)) return "Some entries in this year are not finished. Add them to your accounts or send them back first.";
  if (/already been reversed/i.test(text)) return "This entry has already been taken back out.";
  if (/^Only (draft|submitted|approved|posted)/i.test(text)) return "Someone changed this entry a moment ago. Refresh the page to see it.";
  if (/manually postable|inactive or foreign/i.test(text)) return "One of the accounts is switched off or kept by TS360. Choose another.";
  if (/duplicate key|already exists/i.test(text)) return "That code or name is already used.";
  if (/permission|administrator|42501/i.test(text)) return "Your role can’t do this. Ask a company admin.";
  return "That didn’t work. Refresh the page and try again.";
}

export function money(value: number, currency = "NGN", decimals = 0) {
  const digits = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  try { return new Intl.NumberFormat("en-NG", { style: "currency", currency, currencyDisplay: "narrowSymbol", ...digits }).format(value); }
  catch { return `${currency} ${value.toLocaleString("en-NG", digits)}`; }
}

/** Kobo are shown for a whole table or not at all, so the figures line up. */
export const placesFor = (values: readonly number[], decimals: number) => values.every((value) => Number.isInteger(value)) ? 0 : decimals;
