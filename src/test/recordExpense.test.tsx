import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RecordExpense from "@/pages/tenant/RecordExpense";

window.HTMLElement.prototype.scrollIntoView = vi.fn();
const mocks = vi.hoisted(() => ({
  roles: ["company_admin"], secondPerson: false, banks: [] as unknown[], create: vi.fn(), finish: vi.fn(),
}));
const ok = (data: unknown) => ({ data, isSuccess: true, isError: false, isFetching: false, refetch: vi.fn() });
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ companyId: "c1", roles: mocks.roles }) }));
vi.mock("@/hooks/useLedger", () => ({ useBankAccounts: () => ok(mocks.banks) }));
vi.mock("@/hooks/useAccountingOperations", () => ({
  useAccountingSettings: () => ok({ base_currency: "NGN", decimal_places: 2, require_separate_approver: mocks.secondPerson }),
  useAccountingPeriods: () => ok([{ id: "p1", name: "Jan", starts_on: "2026-01-01", ends_on: "2026-01-31", status: "open" }]),
  usePostableAccounts: () => ok([{ id: "rent", account_name: "Rent", account_type: "expense" }, { id: "gt", account_name: "GTBank", account_type: "asset" }]),
  useCreateJournal: () => ({ mutateAsync: mocks.create }),
  useFinishJournal: () => ({ mutateAsync: mocks.finish }),
}));

const open = () => render(<MemoryRouter initialEntries={["/new"]}><Routes><Route path="/new" element={<RecordExpense />} /><Route path="/app/accounting/journals/:id" element={<p>Entry page</p>} /></Routes></MemoryRouter>);
const fill = async (day = "2026-01-15") => {
  fireEvent.change(screen.getByLabelText("How much did you pay?"), { target: { value: "25,000" } });
  fireEvent.change(screen.getByLabelText("When?"), { target: { value: day } });
  fireEvent.keyDown(screen.getByRole("combobox", { name: "What was it for?" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Rent" }));
};

beforeEach(() => {
  mocks.secondPerson = false;
  mocks.banks = [{ id: "b1", account_name: "GTBank", gl_account_id: "gt", account_number_masked: null }];
  mocks.create.mockReset().mockResolvedValue("j1");
  mocks.finish.mockReset().mockResolvedValue("in");
});
afterEach(cleanup);

describe("recording an expense", () => {
  it("writes both sides and adds it to the accounts", async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Record expense" }));
    expect(await screen.findByText("Entry page")).toBeInTheDocument();
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      journal_date: "2026-01-15", period_id: "p1", description: "Rent",
      lines: [{ account_id: "rent", description: "Rent", debit: "25000", credit: "" }, { account_id: "gt", description: "Rent", debit: "", credit: "25000" }],
    }));
    expect(mocks.finish).toHaveBeenCalledWith({ journalId: "j1", status: "draft", secondPerson: false });
  });

  it("only saves when asked for a draft", async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await screen.findByText("Entry page")).toBeInTheDocument();
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  it("opens the saved entry when a later step fails, so it is never recorded twice", async () => {
    mocks.finish.mockRejectedValue(new Error("x"));
    open();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Record expense" }));
    expect(await screen.findByText("Entry page")).toBeInTheDocument();
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("saves nothing for a month that is not open", async () => {
    open();
    await fill("2027-01-02");
    fireEvent.click(screen.getByRole("button", { name: "Record expense" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("January 2027 is not in your accounts yet");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("sends it to a second person when the company asks for one", async () => {
    mocks.secondPerson = true;
    open();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(mocks.finish).toHaveBeenCalledWith({ journalId: "j1", status: "draft", secondPerson: true }));
  });

  it("asks for a bank account first when there is none to pay from", () => {
    mocks.banks = [];
    open();
    expect(screen.getByText("Add your bank or cash account first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record expense" })).not.toBeInTheDocument();
  });
});
