import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountingSetup from "@/pages/tenant/AccountingSetup";
import JournalEntries from "@/pages/tenant/JournalEntries";
import JournalDetail from "@/pages/tenant/JournalDetail";
import JournalComposer from "@/pages/tenant/JournalComposer";
import {
  addYear,
  approveJournal,
  calculateJournalLines,
  closeFiscalYear,
  createAccountingPeriod,
  createFiscalYear,
  createJournal,
  finishJournal,
  getAccountingJournalLines,
  getAccountingJournals,
  journalLinesPayload,
  rejectJournal,
  reverseJournal,
  setAccountingPeriodStatus,
  submitJournal,
  updateAccountingSettings,
  updateDraftJournal,
  validateJournalDraft,
  postJournal,
  type JournalDraft,
} from "@/lib/accounting/operations";
import type { AccountingChartAccount, AccountingFiscalYear, AccountingJournalEntry, AccountingPeriod } from "@/integrations/supabase/appSchema";

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView = vi.fn();

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  auth: { companyId: "company-1" as string | null, roles: ["company_admin"] as string[], user: { id: "user-1" } as { id: string } | null },
  settingsQuery: { get isSuccess() { return !this.isLoading && !this.isError; }, data: null as unknown, isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  yearsQuery: { data: [] as unknown[], isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  periodsQuery: { data: [] as unknown[], isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  accountsQuery: { data: [] as unknown[], isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  journalsQuery: { data: { rows: [] as unknown[], count: 0 }, isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  journalQuery: { data: null as unknown, isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  updateSettings: { mutateAsync: vi.fn(), isPending: false },
  closeYear: { mutateAsync: vi.fn(), isPending: false },
  setPeriodStatus: { mutateAsync: vi.fn(), isPending: false },
  rejectJournal: { mutateAsync: vi.fn(), isPending: false },
  reverseJournal: { mutateAsync: vi.fn(), isPending: false },
  createJournal: { mutateAsync: vi.fn(), isPending: false },
  addYear: { mutateAsync: vi.fn(), isPending: false },
  finishJournal: { mutateAsync: vi.fn(), isPending: false },
  counts: { data: { all: 0, approve: 0, drafts: 0, in: 0 }, isSuccess: true },
  updateDraftJournal: { mutateAsync: vi.fn(), isPending: false },
  lastJournalFilters: null as unknown,
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/hooks/useAccountingOperations", () => ({
  useAccountingSettings: () => mocks.settingsQuery,
  useAccountingFiscalYears: () => mocks.yearsQuery,
  useAccountingPeriods: () => mocks.periodsQuery,
  usePostableAccounts: () => mocks.accountsQuery,
  useAccountingJournals: (filters: unknown) => { mocks.lastJournalFilters = filters; return mocks.journalsQuery; },
  useAccountingJournal: () => mocks.journalQuery,
  useCreateJournal: () => mocks.createJournal,
  useUpdateDraftJournal: () => mocks.updateDraftJournal,
  useUpdateAccountingSettings: () => mocks.updateSettings,
  useJournalCounts: () => mocks.counts,
  useAddYear: () => mocks.addYear,
  useFinishJournal: () => mocks.finishJournal,
  useCloseFiscalYear: () => mocks.closeYear,
  useSetAccountingPeriodStatus: () => mocks.setPeriodStatus,
  useRejectJournal: () => mocks.rejectJournal,
  useReverseJournal: () => mocks.reverseJournal,
}));
vi.mock("@/components/accounting/BankAccountsCard", () => ({ BankAccountsCard: () => null }));
vi.mock("@/hooks/useLedger", () => ({ useEntryPeople: () => (id: string | null) => id === "user-1" ? "you" : id ? "Ada" : null }));
vi.mock("@/hooks/useAccountingChartOfAccounts", () => ({ useChartOfAccounts: () => mocks.accountsQuery }));

const fiscalYear: AccountingFiscalYear = {
  id: "year-1", company_id: "company-1", name: "FY 2026", starts_on: "2026-01-01", ends_on: "2026-12-31", status: "open",
};
const period: AccountingPeriod = {
  id: "period-1", company_id: "company-1", fiscal_year_id: "year-1", name: "January", starts_on: "2026-01-01", ends_on: "2026-01-31", status: "open",
};
const account: AccountingChartAccount = {
  id: "account-1", company_id: "company-1", account_code: "1000", account_name: "Cash", account_type: "asset", account_subtype: null,
  normal_balance: "debit", parent_account_id: null, is_control_account: false, allow_manual_posting: true, is_active: true, description: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
};
const journal: AccountingJournalEntry = {
  id: "journal-1", company_id: "company-1", journal_date: "2026-01-15", period_id: "period-1", description: "Opening cash", reference: "REF-1",
  currency: "NGN", status: "submitted", submitted_by: "submitter-1", created_by: "creator-1", approved_by: null, rejected_by: null, posted_by: null,
};
const draft: JournalDraft = {
  journal_date: "2026-01-15", period_id: "period-1", description: "Cash sale", reference: "SALE-1", currency: "NGN",
  decimal_places: 2,
  lines: [
    { account_id: "account-1", description: "Cash", debit: "100000.00", credit: "0" },
    { account_id: "account-2", description: "Revenue", debit: "0", credit: "100000.00" },
  ],
};

function renderAt(path: string, page: React.ReactElement) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/app/accounting/setup" element={page} />
    <Route path="/app/accounting/journals" element={page} />
    <Route path="/app/accounting/journals/new" element={page} />
    <Route path="/app/accounting/journals/:journalId/edit" element={page} />
    <Route path="/app/accounting/journals/:journalId" element={page} />
    <Route path="/app/dashboard" element={<p>Dashboard destination</p>} />
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  mocks.from.mockReset();
  mocks.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  mocks.auth.companyId = "company-1";
  mocks.auth.roles = ["company_admin"];
  mocks.auth.user = { id: "user-1" };
  mocks.settingsQuery.data = { company_id: "company-1", base_currency: "NGN", decimal_places: 2, require_separate_approver: false };
  mocks.settingsQuery.isLoading = false; mocks.settingsQuery.isError = false; mocks.settingsQuery.error = null;
  mocks.yearsQuery.data = [fiscalYear]; mocks.yearsQuery.isLoading = false; mocks.yearsQuery.isError = false; mocks.yearsQuery.error = null;
  mocks.periodsQuery.data = [period]; mocks.periodsQuery.isLoading = false; mocks.periodsQuery.isError = false; mocks.periodsQuery.error = null;
  mocks.accountsQuery.data = [account]; mocks.accountsQuery.isLoading = false; mocks.accountsQuery.isError = false; mocks.accountsQuery.error = null;
  mocks.journalsQuery.data = { rows: [], count: 0 }; mocks.journalsQuery.isLoading = false; mocks.journalsQuery.isError = false; mocks.journalsQuery.error = null;
  mocks.journalQuery.data = { journal, lines: [], audit: [] }; mocks.journalQuery.isLoading = false; mocks.journalQuery.isError = false; mocks.journalQuery.error = null;
  for (const mutation of [mocks.addYear, mocks.finishJournal, mocks.updateSettings, mocks.closeYear, mocks.setPeriodStatus, mocks.rejectJournal, mocks.reverseJournal, mocks.createJournal, mocks.updateDraftJournal]) {
    mutation.mutateAsync.mockReset().mockResolvedValue(undefined);
    mutation.isPending = false;
  }
  mocks.counts.data = { all: 0, approve: 0, drafts: 0, in: 0 };
  mocks.lastJournalFilters = null;
});
afterEach(() => cleanup());

describe("Accounting RPC contracts", () => {
  it("loads journal lines using the deployed FK and active-company scope", async () => {
    const journalLines = [{ journal_entry_id: "journal-1", company_id: "company-1", account_id: "account-1", debit: 10, credit: 0 }];
    const journalFilter = vi.fn().mockResolvedValue({ data: journalLines, error: null });
    const companyFilter = vi.fn(() => ({ eq: journalFilter }));
    const select = vi.fn(() => ({ eq: companyFilter }));
    mocks.from.mockReturnValue({ select });

    await expect(getAccountingJournalLines("company-1", "journal-1")).resolves.toEqual(journalLines);
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith("accounting_journal_lines");
    expect(select).toHaveBeenCalledWith("*");
    expect(companyFilter).toHaveBeenCalledWith("company_id", "company-1");
    expect(journalFilter).toHaveBeenCalledWith("journal_entry_id", "journal-1");
  });

  it("quotes search terms and applies company, date, and pagination filters", async () => {
    const builder = {
      eq: vi.fn(),
      gte: vi.fn(),
      lte: vi.fn(),
      or: vi.fn(),
      order: vi.fn(),
      range: vi.fn().mockResolvedValue({ data: [], error: null, count: 60 }),
    };
    builder.eq.mockReturnValue(builder);
    builder.gte.mockReturnValue(builder);
    builder.lte.mockReturnValue(builder);
    builder.or.mockReturnValue(builder);
    builder.order.mockReturnValue(builder);
    mocks.from.mockReturnValue({ select: vi.fn(() => builder) });

    const result = await getAccountingJournals("company-1", {
      search: "rent,ref)", status: "draft", fromDate: "2026-01-01", toDate: "2026-01-31", page: 2, pageSize: 25,
    });
    expect(result.count).toBe(60);
    expect(builder.eq).toHaveBeenCalledWith("company_id", "company-1");
    expect(builder.eq).toHaveBeenCalledWith("status", "draft");
    expect(builder.gte).toHaveBeenCalledWith("journal_date", "2026-01-01");
    expect(builder.lte).toHaveBeenCalledWith("journal_date", "2026-01-31");
    expect(builder.or).toHaveBeenCalledWith('description.ilike."%rent\\,ref\\)%",reference.ilike."%rent\\,ref\\)%"');
    expect(builder.range).toHaveBeenCalledWith(50, 74);
  });

  it("sends exact settings, fiscal-year, period, and period-status argument names", async () => {
    await updateAccountingSettings("company-1", { p_base_currency: "NGN", p_decimal_places: 2, p_require_separate_approver: true });
    await createFiscalYear("company-1", { p_name: "FY 2026", p_starts_on: "2026-01-01", p_ends_on: "2026-12-31" });
    await closeFiscalYear("company-1", "year-1");
    await createAccountingPeriod("company-1", { p_fiscal_year_id: "year-1", p_name: "January", p_starts_on: "2026-01-01", p_ends_on: "2026-01-31" });
    await setAccountingPeriodStatus("company-1", "period-1", "closed");
    expect(mocks.rpc.mock.calls).toEqual([
      ["accounting_update_settings", { p_company_id: "company-1", p_base_currency: "NGN", p_decimal_places: 2, p_require_separate_approver: true }],
      ["accounting_create_fiscal_year", { p_company_id: "company-1", p_name: "FY 2026", p_starts_on: "2026-01-01", p_ends_on: "2026-12-31" }],
      ["accounting_close_fiscal_year", { p_company_id: "company-1", p_fiscal_year_id: "year-1" }],
      ["accounting_create_period", { p_company_id: "company-1", p_fiscal_year_id: "year-1", p_name: "January", p_starts_on: "2026-01-01", p_ends_on: "2026-01-31" }],
      ["accounting_set_period_status", { p_company_id: "company-1", p_period_id: "period-1", p_status: "closed" }],
    ]);
  });

  it("serializes the confirmed JSONB line shape and exact journal RPC arguments", async () => {
    const expectedLines = [
      { account_id: "account-1", description: "Cash", debit: 100000, credit: 0 },
      { account_id: "account-2", description: "Revenue", debit: 0, credit: 100000 },
    ];
    expect(journalLinesPayload(draft.lines, draft.decimal_places)).toEqual(expectedLines);
    await createJournal("company-1", draft);
    await updateDraftJournal("company-1", "journal-1", draft);
    await submitJournal("company-1", "journal-1");
    await approveJournal("company-1", "journal-1");
    await rejectJournal("company-1", "journal-1", "Missing support");
    await postJournal("company-1", "journal-1");
    await reverseJournal("company-1", "journal-1", { p_reversal_date: "2026-01-20", p_period_id: "period-1", p_reason: "Correcting error" });
    expect(mocks.rpc.mock.calls).toEqual([
      ["accounting_create_journal", { p_company_id: "company-1", p_journal_date: draft.journal_date, p_period_id: draft.period_id, p_description: draft.description, p_lines: expectedLines, p_reference: "SALE-1", p_currency: "NGN" }],
      ["accounting_update_draft_journal", { p_company_id: "company-1", p_journal_id: "journal-1", p_journal_date: draft.journal_date, p_period_id: draft.period_id, p_description: draft.description, p_lines: expectedLines, p_reference: "SALE-1" }],
      ["accounting_submit_journal", { p_company_id: "company-1", p_journal_id: "journal-1" }],
      ["accounting_approve_journal", { p_company_id: "company-1", p_journal_id: "journal-1" }],
      ["accounting_reject_journal", { p_company_id: "company-1", p_journal_id: "journal-1", p_reason: "Missing support" }],
      ["accounting_post_journal", { p_company_id: "company-1", p_journal_id: "journal-1" }],
      ["accounting_reverse_journal", { p_company_id: "company-1", p_journal_id: "journal-1", p_reversal_date: "2026-01-20", p_period_id: "period-1", p_reason: "Correcting error" }],
    ]);
  });
});

describe("Journal line validation", () => {
  it("calculates exact balanced totals without floating point drift", () => {
    const result = calculateJournalLines([
      { account_id: "a", description: "", debit: "0.10", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "0.10" },
    ], 2);
    expect(result.debitMinor).toBe(10n);
    expect(result.creditMinor).toBe(10n);
    expect(result.balanced).toBe(true);
    expect(result.valid).toBe(true);
    expect(result.debitTotal).toBe("0.10");
  });

  it("preserves large monetary values only when the JSON numeric round-trip is exact", () => {
    const largeLines = [
      { account_id: "a", description: "", debit: "90071992547409.90", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "90071992547409.90" },
    ];
    const payload = journalLinesPayload(largeLines, 2) as { debit: number; credit: number }[];
    expect(payload[0].debit).toBe(90071992547409.9);
    expect(calculateJournalLines(largeLines, 2).debitMinor).toBe(9007199254740990n);

    const roundedLines = [
      { account_id: "a", description: "", debit: "90071992547409.91", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "90071992547409.91" },
    ];
    expect(() => journalLinesPayload(roundedLines, 2)).toThrow(/cannot be represented exactly/);
  });

  it("rejects malformed, zero, negative, over-precision, and unbalanced drafts before RPC", async () => {
    const invalidLines = [
      [{ account_id: "a", description: "", debit: "0", credit: "0" }, { account_id: "b", description: "", debit: "1", credit: "0" }],
      [{ account_id: "a", description: "", debit: "-1", credit: "0" }, { account_id: "b", description: "", debit: "0", credit: "1" }],
      [{ account_id: "a", description: "", debit: "1.001", credit: "0" }, { account_id: "b", description: "", debit: "0", credit: "1.001" }],
      [{ account_id: "a", description: "", debit: "1x", credit: "0" }, { account_id: "b", description: "", debit: "0", credit: "1" }],
      [{ account_id: "a", description: "", debit: "2", credit: "0" }, { account_id: "b", description: "", debit: "0", credit: "1" }],
    ];
    for (const lines of invalidLines) {
      await expect(createJournal("company-1", { ...draft, lines })).rejects.toThrow();
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("supports high configured precision without floating-point totals", () => {
    const lines = [
      { account_id: "a", description: "", debit: "0.12345678", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "0.12345678" },
    ];
    const result = calculateJournalLines(lines, 8);
    expect(result.debitMinor).toBe(12345678n);
    expect(result.debitTotal).toBe("0.12345678");
    expect(journalLinesPayload(lines, 8)).toEqual([
      { account_id: "a", debit: 0.12345678, credit: 0 },
      { account_id: "b", debit: 0, credit: 0.12345678 },
    ]);
  });

  it("rejects one-sided, negative, over-precision, and unbalanced lines", () => {
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "1", credit: "1" },
      { account_id: "b", description: "", debit: "-1", credit: "0" },
    ], 2).valid).toBe(false);
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "1.001", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "1" },
    ], 2).errors[0]).toMatch(/decimal places/);
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "10", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "9" },
    ], 2).balanced).toBe(false);
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "0", credit: "0" },
      { account_id: "b", description: "", debit: "1", credit: "0" },
    ], 2).errors[0]).toMatch(/positive debit or credit/);
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "not-money", credit: "0" },
      { account_id: "b", description: "", debit: "0", credit: "1" },
    ], 2).errors[0]).toMatch(/valid amount/);
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "", credit: "" },
      { account_id: "b", description: "", debit: "0", credit: "0" },
    ], 2).valid).toBe(false);
  });

  it("requires company-owned manual-postable accounts and an open covering period", () => {
    const invalidAccount = { ...account, allow_manual_posting: false };
    const result = validateJournalDraft(draft, [invalidAccount], [period], "company-1", 2);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("Line 1: choose an account that is switched on.");
    expect(validateJournalDraft({ ...draft, journal_date: "2026-02-01" }, [account], [period], "company-1", 2).errors)
      .toContain("The date must be inside an open month.");
  });
});

describe("Moving an entry along", () => {
  const names = () => mocks.rpc.mock.calls.map(([name]) => name);

  it("goes all the way in when one person may do it", async () => {
    await expect(finishJournal("company-1", "journal-1", "draft", false)).resolves.toBe("in");
    expect(names()).toEqual(["accounting_submit_journal", "accounting_approve_journal", "accounting_post_journal"]);
  });

  it("stops for the second person after each step they must take", async () => {
    await expect(finishJournal("company-1", "journal-1", "draft", true)).resolves.toBe("waiting");
    expect(names()).toEqual(["accounting_submit_journal"]);
    mocks.rpc.mockClear();
    await expect(finishJournal("company-1", "journal-1", "submitted", true)).resolves.toBe("waiting");
    expect(names()).toEqual(["accounting_approve_journal"]);
    mocks.rpc.mockClear();
    await expect(finishJournal("company-1", "journal-1", "approved", true)).resolves.toBe("in");
    expect(names()).toEqual(["accounting_post_journal"]);
  });

  it("stops at the step that is refused", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: null, error: new Error("no") });
    await expect(finishJournal("company-1", "journal-1", "draft", false)).rejects.toThrow("no");
    expect(names()).toEqual(["accounting_submit_journal", "accounting_approve_journal"]);
  });

  it("adds a year with its months, or only the months still missing", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: "year-2", error: null });
    const month = { name: "Jan 2027", from: "2027-01-01", to: "2027-01-31" };
    await addYear("company-1", { year: null, name: "2027", range: { from: "2027-01-01", to: "2027-12-31" }, months: [month] });
    expect(mocks.rpc.mock.calls).toEqual([
      ["accounting_create_fiscal_year", { p_company_id: "company-1", p_name: "2027", p_starts_on: "2027-01-01", p_ends_on: "2027-12-31" }],
      ["accounting_create_period", { p_company_id: "company-1", p_fiscal_year_id: "year-2", p_name: "Jan 2027", p_starts_on: "2027-01-01", p_ends_on: "2027-01-31" }],
    ]);
    mocks.rpc.mockClear();
    await addYear("company-1", { year: fiscalYear, name: "FY 2026", range: { from: "2026-01-01", to: "2026-12-31" }, months: [month] });
    expect(names()).toEqual(["accounting_create_period"]);
  });
});

describe("Accounting setup and access", () => {
  const closedYear = () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 5) });
    mocks.yearsQuery.data = [{ ...fiscalYear, ends_on: "2026-01-31" }];
    mocks.periodsQuery.data = [{ ...period, status: "closed" }];
  };
  afterEach(() => vi.useRealTimers());

  it("saves the second-person switch at once, with the other settings kept", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("switch", { name: "Ask for a second person" }));
    await waitFor(() => expect(mocks.updateSettings.mutateAsync).toHaveBeenCalledWith({ p_base_currency: "NGN", p_decimal_places: 2, p_require_separate_approver: true }));
  });

  it("changes the currency, but refuses one that does not exist", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "ZZZ" } });
    fireEvent.click(screen.getByRole("button", { name: "Save currency" }));
    expect(screen.getByRole("alert")).toHaveTextContent("three letters");
    expect(mocks.updateSettings.mutateAsync).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "usd" } });
    fireEvent.click(screen.getByRole("button", { name: "Save currency" }));
    await waitFor(() => expect(mocks.updateSettings.mutateAsync).toHaveBeenCalledWith({ p_base_currency: "USD", p_decimal_places: 2, p_require_separate_approver: false }));
  });

  it("does not offer a currency change once there are entries", () => {
    mocks.counts.data = { all: 1, approve: 0, drafts: 0, in: 1 };
    renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(screen.queryByRole("button", { name: "Change" })).not.toBeInTheDocument();
  });

  it("keeps the saved switch and says so plainly when saving fails", async () => {
    mocks.updateSettings.mutateAsync.mockRejectedValueOnce(new Error("Settings rejected"));
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("switch", { name: "Ask for a second person" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t work");
    expect(screen.queryByText("Settings rejected")).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Ask for a second person" })).not.toBeChecked();
  });

  it("finishes a year that is missing months before offering the next one", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: "Finish adding FY 2026" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finish adding" }));
    await waitFor(() => expect(mocks.addYear.mutateAsync).toHaveBeenCalledTimes(1));
    const plan = mocks.addYear.mutateAsync.mock.calls[0][0];
    expect(plan.year.id).toBe("year-1");
    expect(plan.months).toHaveLength(11);
    expect(plan.months[0]).toEqual({ name: "Feb 2026", from: "2026-02-01", to: "2026-02-28" });
  });

  it("closes a month only after asking", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: /^January 2026:/ }));
    expect(mocks.setPeriodStatus.mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close January" }));
    await waitFor(() => expect(mocks.setPeriodStatus.mutateAsync).toHaveBeenCalledWith({ periodId: "period-1", status: "closed" }));
  });

  it("offers to close the year only when every month is closed and it is over", async () => {
    const open = renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(screen.queryByRole("button", { name: /Close the year/ })).not.toBeInTheDocument();
    open.unmount();
    closedYear();
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: "Close the year FY 2026" }));
    expect(await screen.findByText(/can’t be opened again/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close FY 2026" }));
    await waitFor(() => expect(mocks.closeYear.mutateAsync).toHaveBeenCalledWith("year-1"));
  });

  it("shows finance officers the setup without letting them change it", () => {
    mocks.auth.roles = ["finance_officer"];
    renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(screen.getByRole("button", { name: /^January 2026:/ })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Ask for a second person" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Finish adding|Change/ })).not.toBeInTheDocument();
  });

  it("shows settings loading and error states", () => {
    mocks.settingsQuery.isLoading = true;
    renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(screen.getByText("Loading settings…")).toBeInTheDocument();
    cleanup();
    mocks.settingsQuery.isLoading = false;
    mocks.settingsQuery.isError = true;
    mocks.settingsQuery.error = new Error("Settings unavailable");
    renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(screen.getByRole("alert")).toHaveTextContent("your settings");
    expect(screen.queryByText("Settings unavailable")).not.toBeInTheDocument();
  });

  it("redirects a staff user away from Accounting setup", async () => {
    mocks.auth.roles = ["staff_user"];
    renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(await screen.findByText("Dashboard destination")).toBeInTheDocument();
  });
});

describe("Journal pages", () => {
  const show = (status: AccountingJournalEntry["status"], extra: Partial<AccountingJournalEntry> = {}) => {
    mocks.journalQuery.data = { journal: { ...journal, status, ...extra }, lines: [], audit: [] };
    return renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
  };

  it("approves and adds only after asking", async () => {
    show("submitted");
    fireEvent.click(screen.getByRole("button", { name: "Approve and add" }));
    expect(mocks.finishJournal.mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Yes, approve and add" }));
    await waitFor(() => expect(mocks.finishJournal.mutateAsync).toHaveBeenCalledWith({ journalId: "journal-1", status: "submitted", secondPerson: false }));
  });

  it("does not let the writer approve when a second person is asked for", () => {
    mocks.settingsQuery.data = { company_id: "company-1", base_currency: "NGN", decimal_places: 2, require_separate_approver: true };
    show("submitted", { created_by: "user-1" }).unmount();
    show("submitted", { created_by: "user-1" });
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByText(/because you wrote it/)).toBeInTheDocument();
  });

  it("shows only the steps that fit where the entry stands", () => {
    const draftView = show("draft");
    expect(screen.getByRole("link", { name: "Change" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to accounts" })).toBeInTheDocument();
    draftView.unmount();

    const sentBack = show("rejected");
    expect(screen.queryByRole("link", { name: "Change" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Make a corrected copy" })).toBeInTheDocument();
    sentBack.unmount();

    const approved = show("approved");
    expect(screen.getByRole("button", { name: "Add to accounts" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send back" })).not.toBeInTheDocument();
    approved.unmount();

    const posted = show("posted");
    expect(screen.getByRole("button", { name: "Take it back out" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add to accounts" })).not.toBeInTheDocument();
    posted.unmount();

    show("reversed");
    expect(screen.queryByRole("button", { name: "Take it back out" })).not.toBeInTheDocument();
  });

  it("asks why before sending an entry back", async () => {
    show("submitted");
    fireEvent.click(screen.getByRole("button", { name: "Send back" }));
    fireEvent.change(await screen.findByLabelText("What is wrong?"), { target: { value: "No receipt attached" } });
    fireEvent.click(screen.getByRole("button", { name: "Send it back" }));
    await waitFor(() => expect(mocks.rejectJournal.mutateAsync).toHaveBeenCalledWith({ journalId: "journal-1", reason: "No receipt attached" }));
  });

  it("takes an entry back out only on a date in an open month", async () => {
    show("posted");
    fireEvent.click(screen.getByRole("button", { name: "Take it back out" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Why?"), { target: { value: "Wrong amount" } });
    fireEvent.change(dialog.getByLabelText("Date it is taken out"), { target: { value: "2026-03-01" } });
    expect(dialog.getByRole("button", { name: "Take it back out" })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Date it is taken out"), { target: { value: "2026-01-20" } });
    fireEvent.click(dialog.getByRole("button", { name: "Take it back out" }));
    await waitFor(() => expect(mocks.reverseJournal.mutateAsync).toHaveBeenCalledWith({ journalId: "journal-1", p_reversal_date: "2026-01-20", p_period_id: "period-1", p_reason: "Wrong amount" }));
  });

  it("saves a balanced draft and works out the month from the date", async () => {
    mocks.createJournal.mutateAsync.mockResolvedValue("journal-9");
    renderAt("/app/accounting/journals/new", <JournalComposer />);
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-01-15" } });
    fireEvent.change(screen.getByLabelText("What is this entry for?"), { target: { value: "Cash receipt" } });
    for (const line of [1, 2]) {
      fireEvent.keyDown(screen.getByRole("combobox", { name: `Account for line ${line}` }), { key: "ArrowDown" });
      fireEvent.click(await screen.findByRole("option", { name: /1000 · Cash/ }));
    }
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Debit for line 1" }), { target: { value: "100" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Credit for line 2" }), { target: { value: "100" } });
    expect(screen.getByText("Both sides match.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.createJournal.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      journal_date: "2026-01-15", period_id: "period-1", description: "Cash receipt",
      lines: expect.arrayContaining([expect.objectContaining({ debit: "100" }), expect.objectContaining({ credit: "100" })]),
    })));
    expect(mocks.finishJournal.mutateAsync).not.toHaveBeenCalled();
  });

  it("changes a draft without writing a new entry", async () => {
    const revenueAccount = { ...account, id: "account-2", account_code: "4000", account_name: "Sales", account_type: "revenue" as const, normal_balance: "credit" as const };
    mocks.accountsQuery.data = [account, revenueAccount];
    mocks.journalQuery.data = {
      journal: { ...journal, status: "draft" },
      lines: [
        { id: "line-1", journal_entry_id: "journal-1", line_number: 1, account_id: account.id, description: "Cash", debit: 100, credit: 0 },
        { id: "line-2", journal_entry_id: "journal-1", line_number: 2, account_id: revenueAccount.id, description: "Sale", debit: 0, credit: 100 },
      ],
      audit: [],
    };
    renderAt("/app/accounting/journals/journal-1/edit", <JournalComposer />);
    fireEvent.change(await screen.findByLabelText("What is this entry for?"), { target: { value: "Updated cash sale" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.updateDraftJournal.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      journalId: "journal-1",
      draft: expect.objectContaining({ description: "Updated cash sale", period_id: "period-1" }),
    })));
    expect(mocks.createJournal.mutateAsync).not.toHaveBeenCalled();
  });

  it("filters journal entries and resets stale filters when company changes", async () => {
    const view = renderAt("/app/accounting/journals", <JournalEntries />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search entries" }), { target: { value: "rent" } });
    expect(mocks.lastJournalFilters).toMatchObject({ search: "rent", status: "all", page: 0 });
    mocks.auth.companyId = "company-2";
    view.rerender(<MemoryRouter initialEntries={["/app/accounting/journals"]}><Routes><Route path="/app/accounting/journals" element={<JournalEntries />} /></Routes></MemoryRouter>);
    await waitFor(() => expect(mocks.lastJournalFilters).toMatchObject({ search: "", status: "all", page: 0 }));
  });

  it("opens the group named in the address", () => {
    renderAt("/app/accounting/journals?show=approve", <JournalEntries />);
    expect(mocks.lastJournalFilters).toMatchObject({ status: ["submitted", "approved"] });
  });

  it("shows loading and empty journal states", async () => {
    mocks.journalsQuery.isLoading = true;
    const loading = renderAt("/app/accounting/journals", <JournalEntries />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading journal entries");
    loading.unmount();
    mocks.journalsQuery.isLoading = false;
    renderAt("/app/accounting/journals", <JournalEntries />);
    expect(screen.getByText("No entries yet")).toBeInTheDocument();
  });
});
