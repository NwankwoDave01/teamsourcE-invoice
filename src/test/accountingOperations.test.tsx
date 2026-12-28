import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountingSetup from "@/pages/tenant/AccountingSetup";
import JournalEntries from "@/pages/tenant/JournalEntries";
import JournalDetail from "@/pages/tenant/JournalDetail";
import JournalComposer from "@/pages/tenant/JournalComposer";
import {
  approveJournal,
  calculateJournalLines,
  closeFiscalYear,
  createAccountingPeriod,
  createFiscalYear,
  createJournal,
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
  settingsQuery: { data: null as unknown, isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  yearsQuery: { data: [] as unknown[], isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  periodsQuery: { data: [] as unknown[], isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  accountsQuery: { data: [] as unknown[], isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  journalsQuery: { data: { rows: [] as unknown[], count: 0 }, isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  journalQuery: { data: null as unknown, isLoading: false, isError: false, error: null as Error | null, refetch: vi.fn() },
  updateSettings: { mutateAsync: vi.fn(), isPending: false },
  createYear: { mutateAsync: vi.fn(), isPending: false },
  closeYear: { mutateAsync: vi.fn(), isPending: false },
  createPeriod: { mutateAsync: vi.fn(), isPending: false },
  setPeriodStatus: { mutateAsync: vi.fn(), isPending: false },
  submitJournal: { mutateAsync: vi.fn(), isPending: false },
  approveJournal: { mutateAsync: vi.fn(), isPending: false },
  rejectJournal: { mutateAsync: vi.fn(), isPending: false },
  postJournal: { mutateAsync: vi.fn(), isPending: false },
  reverseJournal: { mutateAsync: vi.fn(), isPending: false },
  createJournal: { mutateAsync: vi.fn(), isPending: false },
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
  useCreateFiscalYear: () => mocks.createYear,
  useCloseFiscalYear: () => mocks.closeYear,
  useCreateAccountingPeriod: () => mocks.createPeriod,
  useSetAccountingPeriodStatus: () => mocks.setPeriodStatus,
  useSubmitJournal: () => mocks.submitJournal,
  useApproveJournal: () => mocks.approveJournal,
  useRejectJournal: () => mocks.rejectJournal,
  usePostJournal: () => mocks.postJournal,
  useReverseJournal: () => mocks.reverseJournal,
}));
vi.mock("@/components/accounting/PaymentsAccountCard", () => ({ PaymentsAccountCard: () => null }));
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
  for (const mutation of [mocks.updateSettings, mocks.createYear, mocks.closeYear, mocks.createPeriod, mocks.setPeriodStatus, mocks.submitJournal, mocks.approveJournal, mocks.rejectJournal, mocks.postJournal, mocks.reverseJournal, mocks.createJournal, mocks.updateDraftJournal]) {
    mutation.mutateAsync.mockReset().mockResolvedValue(undefined);
    mutation.isPending = false;
  }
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
    ], 2).errors[0]).toMatch(/valid non-negative amount/);
    expect(calculateJournalLines([
      { account_id: "a", description: "", debit: "", credit: "" },
      { account_id: "b", description: "", debit: "0", credit: "0" },
    ], 2).valid).toBe(false);
  });

  it("requires company-owned manual-postable accounts and an open covering period", () => {
    const invalidAccount = { ...account, allow_manual_posting: false };
    const result = validateJournalDraft(draft, [invalidAccount], [period], "company-1", 2);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("Line 1: choose an active, manually postable account in this company.");
    expect(validateJournalDraft({ ...draft, journal_date: "2026-02-01" }, [account], [period], "company-1", 2).errors)
      .toContain("Journal date must be within the selected open period.");
  });
});

describe("Accounting setup and access", () => {
  it("saves settings using current form values", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.change(screen.getByLabelText("Base currency"), { target: { value: "USD" } });
    fireEvent.change(screen.getByLabelText("Decimal places"), { target: { value: "3" } });
    fireEvent.click(screen.getByLabelText("Require separate approver"));
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(mocks.updateSettings.mutateAsync).toHaveBeenCalledWith({ p_base_currency: "USD", p_decimal_places: 3, p_require_separate_approver: true }));
  });

  it("rejects unsupported currency codes before calling the settings RPC", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.change(screen.getByLabelText("Base currency"), { target: { value: "ZZZ" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(screen.getByLabelText("Base currency")).toHaveValue("ZZZ");
    expect(mocks.updateSettings.mutateAsync).not.toHaveBeenCalled();
  });

  it("restores the saved settings values when the update RPC fails", async () => {
    mocks.updateSettings.mutateAsync.mockRejectedValueOnce(new Error("Settings rejected"));
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.change(screen.getByLabelText("Base currency"), { target: { value: "USD" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByLabelText("Base currency")).toHaveValue("NGN"));
    expect(screen.getByLabelText("Decimal places")).toHaveValue(2);
    expect(screen.getByLabelText("Require separate approver")).not.toBeChecked();
  });

  it("blocks overlapping fiscal years before invoking the RPC", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: "Add fiscal year" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "FY 2026 copy" } });
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2026-04-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-03-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Create fiscal year" }));
    expect(await screen.findByText("This date range overlaps an existing fiscal year.")).toBeInTheDocument();
    expect(mocks.createYear.mutateAsync).not.toHaveBeenCalled();
  });

  it("creates a period and confirms period-status transitions", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: "Add period" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Fiscal year" }), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /FY 2026/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "February" } });
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2026-02-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2026-02-28" } });
    fireEvent.click(screen.getByRole("button", { name: "Create period" }));
    await waitFor(() => expect(mocks.createPeriod.mutateAsync).toHaveBeenCalledWith({ p_fiscal_year_id: "year-1", p_name: "February", p_starts_on: "2026-02-01", p_ends_on: "2026-02-28" }));

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Change status for January" }), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: "closed" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm status" }));
    await waitFor(() => expect(mocks.setPeriodStatus.mutateAsync).toHaveBeenCalledWith({ periodId: "period-1", status: "closed" }));
  });

  it("confirms fiscal-year closure before calling its RPC", async () => {
    renderAt("/app/accounting/setup", <AccountingSetup />);
    fireEvent.click(screen.getByRole("button", { name: "Close year" }));
    expect(await screen.findByText(/every period is closed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close fiscal year" }));
    await waitFor(() => expect(mocks.closeYear.mutateAsync).toHaveBeenCalledWith("year-1"));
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
    expect(screen.getByText("Settings unavailable")).toBeInTheDocument();
  });

  it("redirects a staff user away from Accounting setup", async () => {
    mocks.auth.roles = ["staff_user"];
    renderAt("/app/accounting/setup", <AccountingSetup />);
    expect(await screen.findByText("Dashboard destination")).toBeInTheDocument();
  });

  it("renders journal workflow controls by status and submits through the RPC hook", async () => {
    renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Post" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocks.approveJournal.mutateAsync).toHaveBeenCalledWith({ journalId: "journal-1" }));
  });

  it("shows status-appropriate actions for draft, rejected, approved, and posted journals", () => {
    mocks.journalQuery.data = { journal: { ...journal, status: "draft" }, lines: [], audit: [] };
    const view = renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    expect(screen.getByRole("link", { name: "Edit draft" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    view.unmount();

    mocks.journalQuery.data = { journal: { ...journal, status: "rejected" }, lines: [], audit: [] };
    const rejected = renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit draft" })).not.toBeInTheDocument();
    rejected.unmount();

    mocks.journalQuery.data = { journal: { ...journal, status: "approved" }, lines: [], audit: [] };
    const approved = renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    expect(screen.getByRole("button", { name: "Post" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    approved.unmount();

    mocks.journalQuery.data = { journal: { ...journal, status: "posted" }, lines: [], audit: [] };
    renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    expect(screen.getByRole("button", { name: "Reverse" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Post" })).not.toBeInTheDocument();
  });

  it("creates a balanced draft through the journal composer", async () => {
    mocks.periodsQuery.data = [period];
    mocks.accountsQuery.data = [account];
    renderAt("/app/accounting/journals/new", <JournalComposer />);
    fireEvent.change(screen.getByLabelText("Journal date"), { target: { value: "2026-01-15" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Open accounting period" }), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /January/ }));
    fireEvent.change(screen.getByLabelText("Description", { selector: "textarea" }), { target: { value: "Cash receipt" } });
    for (const line of [1, 2]) {
      fireEvent.keyDown(screen.getByRole("combobox", { name: `Account for line ${line}` }), { key: "ArrowDown" });
      fireEvent.click(await screen.findByRole("option", { name: /1000 · Cash/ }));
    }
    fireEvent.change(screen.getByRole("spinbutton", { name: "Debit for line 1" }), { target: { value: "100" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Credit for line 2" }), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(mocks.createJournal.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      journal_date: "2026-01-15", period_id: "period-1", description: "Cash receipt",
      lines: expect.arrayContaining([expect.objectContaining({ debit: "100" }), expect.objectContaining({ credit: "100" })]),
    })));
  });

  it("edits an existing draft through the update RPC", async () => {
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
    const descriptionField = await screen.findByLabelText("Description", { selector: "textarea" });
    fireEvent.change(descriptionField, { target: { value: "Updated cash sale" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(mocks.updateDraftJournal.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      journalId: "journal-1",
      draft: expect.objectContaining({ description: "Updated cash sale", period_id: "period-1" }),
    })));
  });

  it("requires a rejection reason and posts only after confirmation", async () => {
    mocks.journalQuery.data = { journal, lines: [], audit: [] };
    const submittedView = renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    fireEvent.change(screen.getByLabelText("Rejection reason"), { target: { value: "Attach approval support" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject journal" }));
    await waitFor(() => expect(mocks.rejectJournal.mutateAsync).toHaveBeenCalledWith({ journalId: "journal-1", reason: "Attach approval support" }));
    submittedView.unmount();

    mocks.journalQuery.data = { journal: { ...journal, status: "approved" }, lines: [], audit: [] };
    renderAt("/app/accounting/journals/journal-1", <JournalDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(mocks.postJournal.mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocks.postJournal.mutateAsync).toHaveBeenCalledWith({ journalId: "journal-1" }));
  });

  it("filters journal entries and resets stale filters when company changes", async () => {
    const view = renderAt("/app/accounting/journals", <JournalEntries />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search journals" }), { target: { value: "rent" } });
    expect(mocks.lastJournalFilters).toMatchObject({ search: "rent", status: "all", page: 0 });
    mocks.auth.companyId = "company-2";
    view.rerender(<MemoryRouter initialEntries={["/app/accounting/journals"]}><Routes><Route path="/app/accounting/journals" element={<JournalEntries />} /></Routes></MemoryRouter>);
    await waitFor(() => expect(mocks.lastJournalFilters).toMatchObject({ search: "", status: "all", page: 0 }));
  });

  it("shows loading and empty journal states", async () => {
    mocks.journalsQuery.isLoading = true;
    const loading = renderAt("/app/accounting/journals", <JournalEntries />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading journal entries");
    loading.unmount();
    mocks.journalsQuery.isLoading = false;
    renderAt("/app/accounting/journals", <JournalEntries />);
    expect(screen.getByText("No journal entries found")).toBeInTheDocument();
  });
});
