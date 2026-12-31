import Decimal from "decimal.js";
import { supabase } from "@/integrations/supabase/client";
import type { AccountingChartAccount, AccountingGeneralLedgerRow } from "@/integrations/supabase/appSchema";

export type LedgerLine = Pick<AccountingGeneralLedgerRow,
  "journal_line_id" | "company_id" | "journal_entry_id" | "journal_number" | "journal_date" | "journal_description" | "account_id" | "line_number" | "line_description" | "debit" | "credit">;
export type Ledger = {
  lines: LedgerLine[];
  /** Entries that only empty income and spending at the end of a year, and any entry that undoes one. */
  yearEnd: ReadonlySet<string>;
};
type Account = Pick<AccountingChartAccount, "id" | "account_code" | "account_name" | "account_type">;
export type Amount = { id: string; code: string; name: string; amount: number };

const COLUMNS = "journal_line_id, company_id, journal_entry_id, journal_number, journal_date, journal_description, account_id, line_number, line_description, debit, credit";
const PAGE = 1000;
const AT_ONCE = 6;

// The generated schema has no relations for these views, so the rows are typed above.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const client = supabase as any;
const failed = () => new Error("Your accounts could not be loaded.");

/**
 * Every line in the accounts. The service hands over 1,000 lines at a time, so this reads page after
 * page and refuses to answer if any are missing: a total that is short is worse than none.
 */
export async function getLedger(companyId: string): Promise<Ledger> {
  const read = (from: number, count: boolean) => client.from("accounting_general_ledger").select(COLUMNS, count ? { count: "exact" } : undefined)
    .eq("company_id", companyId).order("journal_line_id").range(from, from + PAGE - 1);
  const [first, yearEnds] = await Promise.all([
    read(0, true),
    client.from("accounting_journal_entries").select("id, source_module, reversal_of_journal_id").eq("company_id", companyId)
      .or("source_module.eq.fiscal_year_close,reversal_of_journal_id.not.is.null").limit(PAGE),
  ]);
  if (first.error || yearEnds.error) throw failed();
  const byId = new Map<string, LedgerLine>((first.data ?? []).map((line: LedgerLine) => [line.journal_line_id, line]));
  const total = first.count ?? byId.size;
  const step = byId.size;
  if (step < total && step === 0) throw failed();
  const starts: number[] = [];
  for (let from = step; from < total; from += step) starts.push(from);
  for (let index = 0; index < starts.length; index += AT_ONCE) {
    const pages = await Promise.all(starts.slice(index, index + AT_ONCE).map((from) => read(from, false)));
    for (const page of pages) {
      if (page.error) throw failed();
      for (const line of page.data ?? []) byId.set(line.journal_line_id, line);
    }
  }
  if (byId.size < total) throw failed();
  const special = (yearEnds.data ?? []) as { id: string; source_module: string | null; reversal_of_journal_id: string | null }[];
  const closing = new Set(special.filter((entry) => entry.source_module === "fiscal_year_close").map((entry) => entry.id));
  const undone = special.filter((entry) => entry.reversal_of_journal_id && closing.has(entry.reversal_of_journal_id)).map((entry) => entry.id);
  return { lines: [...byId.values()].filter((line) => line.company_id === companyId), yearEnd: new Set([...closing, ...undone]) };
}

export type Range = { from: string; to: string };
const within = (date: string, { from, to }: Partial<Range>) => (!from || date >= from) && (!to || date <= to);

/** Money in minus money out of each account: positive is a debit balance. */
function netByAccount(lines: readonly LedgerLine[]) {
  const nets = new Map<string, Decimal>();
  for (const line of lines) nets.set(line.account_id, (nets.get(line.account_id) ?? new Decimal(0)).plus(line.debit || 0).minus(line.credit || 0));
  return nets;
}
const debitSide = (account: Pick<Account, "account_type">) => account.account_type === "asset" || account.account_type === "expense";
/** What an account holds, in the direction people expect. Adding 0 turns a minus nothing into nothing. */
const held = (account: Pick<Account, "account_type">, net: Decimal) => (debitSide(account) ? net : net.negated()).toNumber() + 0;
const total = (rows: readonly Amount[]) => rows.reduce((sum, row) => sum.plus(row.amount), new Decimal(0)).toNumber();

function amounts(nets: Map<string, Decimal>, accounts: readonly Account[], type: Account["account_type"]): Amount[] {
  return accounts.filter((account) => account.account_type === type).map((account) => {
    const net = nets.get(account.id) ?? new Decimal(0);
    return { id: account.id, code: account.account_code, name: account.account_name, amount: held(account, net) };
  }).filter((row) => row.amount !== 0);
}

/** What was earned and spent between two dates. Year-end entries are left out, or a finished year would show nothing. */
export function profitAndLoss(ledger: Ledger, accounts: readonly Account[], range: Range) {
  const nets = netByAccount(ledger.lines.filter((line) => within(line.journal_date, range) && !ledger.yearEnd.has(line.journal_entry_id)));
  const earned = amounts(nets, accounts, "revenue").sort((a, b) => b.amount - a.amount);
  const spent = amounts(nets, accounts, "expense").sort((a, b) => b.amount - a.amount);
  const totalEarned = total(earned);
  const totalSpent = total(spent);
  return { earned, spent, totalEarned, totalSpent, profit: new Decimal(totalEarned).minus(totalSpent).toNumber() };
}

/** Balances of accounts on a day, keyed by account, in the direction people expect: money owned, owed, earned or spent. */
export function balancesOn(ledger: Ledger, accounts: readonly Account[], to?: string): Map<string, number> {
  const nets = netByAccount(ledger.lines.filter((line) => within(line.journal_date, { to })));
  return new Map(accounts.map((account) => {
    const net = nets.get(account.id) ?? new Decimal(0);
    return [account.id, held(account, net)];
  }));
}

/** What the business owns, owes and is worth on a day. Profit not yet moved to Retained Earnings counts as the owners’ share, so both sides agree. */
export function balanceSheet(ledger: Ledger, accounts: readonly Account[], to: string) {
  const nets = netByAccount(ledger.lines.filter((line) => within(line.journal_date, { to })));
  const own = amounts(nets, accounts, "asset");
  const owe = amounts(nets, accounts, "liability");
  const share = amounts(nets, accounts, "equity");
  const open = new Decimal(total(amounts(nets, accounts, "revenue"))).minus(total(amounts(nets, accounts, "expense"))).toNumber();
  if (open !== 0) share.push({ id: "open-profit", code: "", name: open > 0 ? "Profit not yet closed" : "Loss not yet closed", amount: open });
  const totalOwn = total(own);
  const totalOwe = total(owe);
  const totalShare = total(share);
  return { own, owe, share, totalOwn, totalOwe, totalShare, agrees: new Decimal(totalOwe).plus(totalShare).equals(totalOwn) };
}

export function trialBalance(ledger: Ledger, accounts: readonly Account[], to: string) {
  const nets = netByAccount(ledger.lines.filter((line) => within(line.journal_date, { to })));
  const rows = accounts.map((account) => {
    const net = nets.get(account.id) ?? new Decimal(0);
    return { id: account.id, code: account.account_code, name: account.account_name, debit: net.gt(0) ? net.toNumber() : 0, credit: net.lt(0) ? net.negated().toNumber() : 0 };
  }).filter((row) => row.debit !== 0 || row.credit !== 0);
  const sum = (key: "debit" | "credit") => rows.reduce((all, row) => all.plus(row[key]), new Decimal(0)).toNumber();
  return { rows, debit: sum("debit"), credit: sum("credit") };
}

/** One account’s movements between two dates, with what it held before and after. */
export function accountStatement(ledger: Ledger, account: Account, { from, to }: Range) {
  const sign = debitSide(account) ? 1 : -1;
  const lines = ledger.lines.filter((line) => line.account_id === account.id && line.journal_date <= to)
    .sort((a, b) => a.journal_date.localeCompare(b.journal_date) || (a.journal_number ?? "").localeCompare(b.journal_number ?? "") || a.line_number - b.line_number);
  let running = new Decimal(0);
  let before = 0;
  const rows = [];
  for (const line of lines) {
    running = running.plus(new Decimal(line.debit || 0).minus(line.credit || 0).times(sign));
    if (line.journal_date < from) { before = running.toNumber(); continue; }
    rows.push({ ...line, debit: Number(line.debit), credit: Number(line.credit), held: running.toNumber() + 0 });
  }
  return { before, rows, after: running.toNumber() + 0 };
}
