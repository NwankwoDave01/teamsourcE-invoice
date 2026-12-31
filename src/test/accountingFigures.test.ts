import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));

import { addBankAccount, BankNameTaken, nextBankCode } from "@/lib/accounting/bankAccounts";
import { monthName, monthsOf, monthToClose, nextYearPlan, openPeriodFor, periodRange, rangeWords, yearRunsOut } from "@/lib/accounting/calendar";
import { accountStatement, balancesOn, balanceSheet, getLedger, profitAndLoss, trialBalance, type Ledger, type LedgerLine } from "@/lib/accounting/ledger";
import { accountingProblem, entryKind, entryReference, entryTitle } from "@/lib/accounting/words";
import type { AccountingFiscalYear, AccountingPeriod } from "@/integrations/supabase/appSchema";

const accounts = ([["bank", "1010", "asset"], ["owed", "1100", "asset"], ["vat", "2100", "liability"], ["kept", "3100", "equity"], ["sales", "4000", "revenue"], ["rent", "5200", "expense"]] as const)
  .map(([id, account_code, account_type]) => ({ id, account_code, account_name: id, account_type }));
let made = 0;
const entry = (id: string, date: string, ...sides: [string, number, number][]): LedgerLine[] => sides.map(([account_id, debit, credit], index) => ({
  journal_line_id: `line-${(made += 1)}`, company_id: "c1", journal_entry_id: id, journal_number: id, journal_date: date, journal_description: id, account_id, line_number: index + 1, line_description: null, debit, credit,
}));
const ledger: Ledger = {
  yearEnd: new Set(["close-2025"]),
  lines: [
    ...entry("old-sale", "2025-06-01", ["owed", 500, 0], ["sales", 0, 500]),
    ...entry("close-2025", "2025-12-31", ["sales", 500, 0], ["kept", 0, 500]),
    ...entry("sale", "2026-01-10", ["owed", 107.5, 0], ["sales", 0, 100], ["vat", 0, 7.5]),
    ...entry("sale-2", "2026-02-10", ["owed", 0.3, 0], ["sales", 0, 0.1], ["sales", 0, 0.2]),
    ...entry("rent", "2026-02-11", ["rent", 40, 0], ["bank", 0, 40]),
  ],
};

describe("figures worked out from the accounts", () => {
  it("shows what was earned and spent in the dates asked for", () => {
    const year = profitAndLoss(ledger, accounts, { from: "2026-01-01", to: "2026-12-31" });
    expect(year).toMatchObject({ totalEarned: 100.3, totalSpent: 40, profit: 60.3 });
    expect(profitAndLoss(ledger, accounts, { from: "2026-01-01", to: "2026-01-31" })).toMatchObject({ totalEarned: 100, totalSpent: 0, profit: 100 });
  });

  it("still shows the profit of a year that has been closed", () => {
    expect(profitAndLoss(ledger, accounts, { from: "2025-01-01", to: "2025-12-31" }).profit).toBe(500);
  });

  it("keeps both sides of the balance sheet equal before and after a year is closed", () => {
    for (const day of ["2025-07-01", "2025-12-31", "2026-01-31", "2026-12-31"]) expect(balanceSheet(ledger, accounts, day).agrees).toBe(true);
    const sheet = balanceSheet(ledger, accounts, "2026-12-31");
    expect(sheet).toMatchObject({ totalOwn: 567.8, totalOwe: 7.5, totalShare: 560.3 });
    expect(sheet.share.map((row) => [row.name, row.amount])).toEqual([["kept", 500], ["Profit not yet closed", 60.3]]);
  });

  it("says so when the two sides do not agree", () => {
    expect(balanceSheet({ ...ledger, lines: [...ledger.lines, ...entry("half", "2026-03-01", ["bank", 1, 0])] }, accounts, "2026-12-31").agrees).toBe(false);
  });

  it("adds debits and credits to the same total", () => {
    const trial = trialBalance(ledger, accounts, "2026-12-31");
    expect(trial.debit).toBe(trial.credit);
    expect(trial.rows.find((row) => row.id === "bank")).toMatchObject({ debit: 0, credit: 40 });
  });

  it("carries what an account held into the dates asked for", () => {
    const statement = accountStatement(ledger, accounts[1], { from: "2026-01-01", to: "2026-12-31" });
    expect(statement.before).toBe(500);
    expect(statement.rows.map((row) => row.held)).toEqual([607.5, 607.8]);
    expect(statement.after).toBe(607.8);
    expect(accountStatement(ledger, accounts[4], { from: "2026-01-01", to: "2026-01-31" }).rows[0].held).toBe(100);
  });

  it("gives balances in the direction people expect", () => {
    const balances = balancesOn(ledger, accounts, "2026-12-31");
    expect([balances.get("vat"), balances.get("sales"), balances.get("bank")]).toEqual([7.5, 100.3, -40]);
  });
});

describe("reading the accounts", () => {
  const answer = (pages: (from: number) => { data: unknown[] | null; count?: number; error?: unknown }, special: unknown[] = []) => mocks.from.mockImplementation((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "eq", "order", "or"]) builder[name] = () => builder;
    builder.range = (from: number) => Promise.resolve({ error: null, ...pages(from) });
    builder.limit = () => Promise.resolve({ data: special, error: null });
    return table ? builder : null;
  });
  const lines = Array.from({ length: 2300 }, (_, index) => ({ journal_line_id: String(index), company_id: "c1" }));

  it("reads every page", async () => {
    answer((from) => ({ data: lines.slice(from, from + 1000), count: 2300 }));
    expect((await getLedger("c1")).lines).toHaveLength(2300);
  });

  it("refuses to answer when lines are missing or a page fails", async () => {
    answer((from) => ({ data: from ? [] : lines.slice(0, 1000), count: 2300 }));
    await expect(getLedger("c1")).rejects.toThrow("could not be loaded");
    answer((from) => from ? { data: null, error: new Error("x") } : { data: lines.slice(0, 1000), count: 2300 });
    await expect(getLedger("c1")).rejects.toThrow("could not be loaded");
  });

  it("knows year-end entries and what undid them, but not other undone entries", async () => {
    answer(() => ({ data: [], count: 0 }), [
      { id: "close", source_module: "fiscal_year_close", reversal_of_journal_id: null },
      { id: "undo-close", source_module: "accounting", reversal_of_journal_id: "close" },
      { id: "undo-sale", source_module: "accounting", reversal_of_journal_id: "sale" },
    ]);
    expect([...(await getLedger("c1")).yearEnd]).toEqual(["close", "undo-close"]);
  });
});

describe("months and years", () => {
  const year = { id: "y", company_id: "c1", name: "2026", starts_on: "2026-01-01", ends_on: "2026-12-31", status: "open" } as AccountingFiscalYear;
  const months = monthsOf({ from: "2026-01-01", to: "2026-12-31" }).map((month, index) => ({ id: `m${index}`, company_id: "c1", fiscal_year_id: "y", name: month.label, starts_on: month.from, ends_on: month.to, status: "open" })) as AccountingPeriod[];

  it("splits a year into its months", () => {
    expect(months).toHaveLength(12);
    expect(months[1]).toMatchObject({ starts_on: "2026-02-01", ends_on: "2026-02-28" });
    expect(monthName(months[1])).toBe("February 2026");
  });

  it("plans the year after the last, with all its months", () => {
    const plan = nextYearPlan([year], months, "2026-12-31");
    expect(plan).toMatchObject({ year: null, name: "2027", range: { from: "2027-01-01", to: "2027-12-31" } });
    expect(plan.months).toHaveLength(12);
    const april = nextYearPlan([{ ...year, starts_on: "2026-04-01", ends_on: "2027-03-31" }], months.slice(3).concat(monthsOf({ from: "2027-01-01", to: "2027-03-31" }).map((month) => ({ ...months[0], starts_on: month.from, ends_on: month.to }))), "2026-12-31");
    expect(april).toMatchObject({ name: "2027/28", range: { from: "2027-04-01", to: "2028-03-31" } });
  });

  it("leaves a year split by quarter alone", () => {
    const quarters = [0, 3, 6, 9].map((at) => ({ ...months[at], ends_on: months[at + 2].ends_on }));
    expect(nextYearPlan([year], quarters, "2026-12-31").name).toBe("2027");
  });

  it("warns a month before the last year runs out", () => {
    expect(yearRunsOut([year], "2026-11-15")).toBe(false);
    expect(yearRunsOut([year], "2026-12-02")).toBe(true);
  });

  it("finds the open month for a date, or says why not", () => {
    expect(openPeriodFor(months, "2026-02-14").period?.id).toBe("m1");
    expect(openPeriodFor([{ ...months[0], status: "closed" }], "2026-01-14").problem).toMatch(/January 2026 is closed/);
    expect(openPeriodFor(months, "2027-01-01").problem).toMatch(/January 2027 is not in your accounts yet/);
    expect(openPeriodFor(months, "").problem).toBe("Choose a date.");
  });

  it("offers the first finished month that is still open", () => {
    expect(monthToClose([{ ...months[0], status: "closed" }, ...months.slice(1)], "2026-04-02")?.id).toBe("m1");
    expect(monthToClose(months, "2026-01-31")).toBeNull();
  });

  it("works out the dates people pick", () => {
    expect(periodRange("last-month", [year], "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodRange("quarter", [year], "2026-05-15")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(periodRange("last-year", [year], "2026-05-15")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(rangeWords({ from: "2026-01-01", to: "2026-12-31" })).toBe("1 Jan to 31 Dec 2026");
  });
});

describe("plain words", () => {
  it("rewords the entries TS360 adds by itself", () => {
    expect(entryTitle("Invoice posting: INV-1")).toBe("Invoice INV-1");
    expect(entryTitle("Customer payment P1 for invoice INV-1")).toBe("Payment for INV-1");
    expect(entryTitle("Reversal: Invoice posting: INV-1")).toBe("Undo: Invoice INV-1");
    expect(entryTitle("Office rent")).toBe("Office rent");
  });

  it("tells who an entry came from", () => {
    const base = { description: "", reference: null, reversal_of_journal_id: null };
    expect(entryKind({ ...base, source_module: "invoice" })).toBe("invoice");
    expect(entryKind({ ...base, source_module: "accounting", reversal_of_journal_id: "x" })).toBe("undo");
    expect(entryKind({ ...base, source_module: null })).toBe("person");
    expect(entryReference({ ...base, reference: "R-9", source_module: null })).toBe("R-9");
  });

  it("never shows a system message", () => {
    expect(accountingProblem(new Error('relation "x" does not exist'))).toBe("That didn’t work. Refresh the page and try again.");
    expect(accountingProblem(new Error("A different authorized user must approve this journal"))).toMatch(/you wrote it/);
  });
});

describe("adding a bank account", () => {
  const input = { name: "GTBank", bank: "GTBank", lastFour: "1234", currency: "NGN", inIt: 0, since: "2026-01-01" };
  const tables = (banks: unknown[], chart: unknown[]) => mocks.from.mockImplementation((table: string) => {
    const result = { data: table === "accounting_bank_accounts" ? banks : chart, error: null };
    const builder: Record<string, unknown> = { then: (done: (value: unknown) => unknown) => Promise.resolve(result).then(done) };
    for (const name of ["select", "eq", "order"]) builder[name] = () => builder;
    return builder;
  });
  beforeEach(() => mocks.rpc.mockReset().mockImplementation((name: string) => Promise.resolve({ data: name === "accounting_create_account" ? "place-1" : "bank-1", error: null })));

  it("gives it a place in the accounts that entries can be written to", async () => {
    tables([], [{ id: "x", account_code: "1010", account_name: "Other" }]);
    await addBankAccount("c1", input);
    expect(mocks.rpc.mock.calls[0]).toEqual(["accounting_create_account", expect.objectContaining({ p_account_code: "1020", p_account_type: "asset", p_allow_manual_posting: true, p_is_control_account: false })]);
    expect(mocks.rpc.mock.calls[1]).toEqual(["accounting_create_bank_account", expect.objectContaining({ p_gl_account_id: "place-1", p_account_name: "GTBank" })]);
    expect(mocks.rpc.mock.calls[1][1]).not.toHaveProperty("p_opening_balance");
  });

  it("uses the place left by a try that stopped half-way", async () => {
    tables([], [{ id: "ready", account_code: "1010", account_name: "gtbank", account_type: "asset", is_active: true, allow_manual_posting: true, is_control_account: false }]);
    await addBankAccount("c1", { ...input, inIt: 500 });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_gl_account_id: "ready", p_opening_balance: 500, p_opening_balance_date: "2026-01-01" });
  });

  it("refuses a name that is already used", async () => {
    tables([{ id: "b", account_name: "GTBANK ", gl_account_id: "g" }], []);
    await expect(addBankAccount("c1", input)).rejects.toBeInstanceOf(BankNameTaken);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("always finds a free code", () => {
    const used = Array.from({ length: 9 }, (_, index) => ({ account_code: String(1010 + index * 10) }));
    expect(nextBankCode(used)).toBe("1001");
  });
});
