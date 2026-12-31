import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountingChartAccount } from "@/integrations/supabase/appSchema";
import ChartOfAccounts from "@/pages/tenant/ChartOfAccounts";
import { AccountFormDialog } from "@/components/accounting/AccountFormDialog";
import {
  canManageAccounting,
  createChartAccount,
  createChartAccountArgs,
  isAccountType,
  listChartAccounts,
  updateChartAccount,
  updateChartAccountArgs,
  validateAccountDraft,
  type AccountDraft,
} from "@/lib/accounting/chartOfAccounts";

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  auth: { companyId: "company-1" as string | null, roles: ["finance_officer"] as string[] },
  query: {
    data: [] as unknown[],
    isLoading: false,
    isError: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  create: { mutateAsync: vi.fn(), isPending: false },
  update: { mutateAsync: vi.fn(), isPending: false },
  useChartOfAccounts: vi.fn(),
}));

let latestQueryClient: QueryClient;

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/hooks/useLedger", () => ({ useLedger: () => ({ data: undefined, isError: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/useAccountingOperations", () => ({ useAccountingSettings: () => ({ data: null }) }));
vi.mock("@/hooks/useAccountingChartOfAccounts", () => ({
  useChartOfAccounts: mocks.useChartOfAccounts,
  useCreateChartAccount: () => mocks.create,
  useUpdateChartAccount: () => mocks.update,
}));

const account: AccountingChartAccount = {
  id: "account-1",
  company_id: "company-1",
  account_code: "1000",
  account_name: "Cash",
  account_type: "asset",
  account_subtype: "Current asset",
  normal_balance: "debit",
  parent_account_id: null,
  is_control_account: false,
  allow_manual_posting: true,
  is_active: true,
  description: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const draft = (overrides: Partial<AccountDraft> = {}): AccountDraft => ({
  account_code: "1000",
  account_name: "Cash",
  account_type: "asset",
  normal_balance: "debit",
  account_subtype: "Current asset",
  parent_account_id: "",
  is_control_account: false,
  allow_manual_posting: true,
  description: "",
  is_active: true,
  ...overrides,
});

function renderPage() {
  latestQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={latestQueryClient}>
      <MemoryRouter initialEntries={["/app/accounting/chart-of-accounts"]}>
        <Routes>
          <Route path="/app/accounting/chart-of-accounts" element={<ChartOfAccounts />} />
          <Route path="/app/dashboard" element={<p>Dashboard destination</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mocks.from.mockReset();
  mocks.rpc.mockReset();
  mocks.auth.companyId = "company-1";
  mocks.auth.roles = ["finance_officer"];
  mocks.query.data = [];
  mocks.query.isLoading = false;
  mocks.query.isError = false;
  mocks.query.error = null;
  mocks.query.refetch.mockReset();
  mocks.create.mutateAsync.mockReset();
  mocks.create.isPending = false;
  mocks.update.mutateAsync.mockReset();
  mocks.update.isPending = false;
  mocks.useChartOfAccounts.mockReset().mockReturnValue(mocks.query);
});

afterEach(() => cleanup());

describe("Chart of Accounts data contract", () => {
  it("scopes the read to the supplied active company", async () => {
    const order = vi.fn().mockResolvedValue({ data: [account], error: null });
    const eq = vi.fn(() => ({ order }));
    const select = vi.fn(() => ({ eq }));
    mocks.from.mockReturnValue({ select });

    await expect(listChartAccounts("company-1")).resolves.toEqual([account]);
    expect(mocks.from).toHaveBeenCalledWith("accounting_chart_of_accounts");
    expect(select).toHaveBeenCalledWith("*");
    expect(eq).toHaveBeenCalledWith("company_id", "company-1");
    expect(order).toHaveBeenCalledWith("account_code");
  });

  it("calls account creation with the exact deployed RPC argument names", async () => {
    const input = {
      account_code: "1000",
      account_name: "Cash",
      account_type: "asset",
      normal_balance: "debit",
      account_subtype: "Current asset",
      parent_account_id: "",
      is_control_account: false,
      allow_manual_posting: true,
      description: "Main cash account",
    };
    mocks.rpc.mockResolvedValue({ data: "account-1", error: null });

    await expect(createChartAccount("company-1", input)).resolves.toBe("account-1");
    expect(mocks.rpc).toHaveBeenCalledWith("accounting_create_account", {
      p_company_id: "company-1",
      p_account_code: "1000",
      p_account_name: "Cash",
      p_account_type: "asset",
      p_normal_balance: "debit",
      p_account_subtype: "Current asset",
      p_parent_account_id: null,
      p_is_control_account: false,
      p_allow_manual_posting: true,
      p_description: "Main cash account",
    });
  });

  it("calls account update with only supported mutable fields", async () => {
    const input = {
      account_name: "Cash at bank",
      account_subtype: "Bank",
      parent_account_id: "parent-1",
      is_control_account: true,
      allow_manual_posting: false,
      description: "Operating account",
      is_active: false,
    };
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await updateChartAccount("company-1", "account-1", input);
    expect(mocks.rpc).toHaveBeenCalledWith("accounting_update_account", {
      p_company_id: "company-1",
      p_account_id: "account-1",
      p_account_name: "Cash at bank",
      p_account_subtype: "Bank",
      p_parent_account_id: "parent-1",
      p_is_control_account: true,
      p_allow_manual_posting: false,
      p_description: "Operating account",
      p_is_active: false,
    });
    expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty("p_account_code");
    expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty("p_account_type");
    expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty("p_normal_balance");
  });

  it("normalizes optional create values without changing RPC names", () => {
    expect(createChartAccountArgs("company-1", {
      account_code: " 1000 ",
      account_name: " Cash ",
      account_type: "asset",
      normal_balance: "debit",
      account_subtype: " ",
      parent_account_id: "",
      is_control_account: false,
      allow_manual_posting: true,
      description: " ",
    })).toMatchObject({
      p_company_id: "company-1",
      p_account_code: "1000",
      p_account_name: "Cash",
      p_account_subtype: null,
      p_parent_account_id: null,
      p_description: null,
    });
    expect(updateChartAccountArgs("company-1", "account-1", {
      account_name: "Cash",
      account_subtype: "",
      parent_account_id: "",
      is_control_account: false,
      allow_manual_posting: true,
      description: "",
      is_active: true,
    })).toMatchObject({ p_account_subtype: null, p_parent_account_id: null, p_description: null });
  });
});

describe("Chart of Accounts validation", () => {
  it("accepts only supported account types and requires code and name", () => {
    expect(isAccountType("revenue")).toBe(true);
    expect(isAccountType("income")).toBe(false);
    const errors = validateAccountDraft(draft({ account_code: " ", account_name: " ", account_type: "income" }), [], "company-1");
    expect(errors.account_code).toBe("Account code is required.");
    expect(errors.account_name).toBe("Account name is required.");
    expect(errors.account_type).toBe("Choose a valid account type.");
    expect(validateAccountDraft(draft({ account_type: "", normal_balance: "" }), [], "company-1").normal_balance)
      .toBe("Choose a valid normal balance.");
  });

  it("rejects parent accounts from another company, another type, or the same hierarchy", () => {
    const otherCompany = { ...account, id: "foreign", company_id: "company-2" };
    const wrongType = { ...account, id: "liability", account_type: "liability" as const };
    const child = { ...account, id: "child", parent_account_id: "account-1" };
    expect(validateAccountDraft(draft({ parent_account_id: "foreign" }), [otherCompany], "company-1").parent_account_id)
      .toBe("Choose a parent account in this company.");
    expect(validateAccountDraft(draft({ parent_account_id: "liability" }), [wrongType], "company-1").parent_account_id)
      .toBe("Parent and child accounts must have the same account type.");
    expect(validateAccountDraft(draft({ parent_account_id: "child" }), [account, child], "company-1", "account-1").parent_account_id)
      .toBe("An account cannot be its own parent or descendant.");
  });

  it("permits only company admins and finance officers to use Accounting", () => {
    expect(canManageAccounting(["company_admin"])).toBe(true);
    expect(canManageAccounting(["finance_officer"])).toBe(true);
    expect(canManageAccounting(["staff_user"])).toBe(false);
    expect(canManageAccounting(["super_admin"])).toBe(false);
  });
});

describe("Chart of Accounts interface", () => {
  it("keeps account code, type and normal balance read-only while editing", () => {
    render(
      <AccountFormDialog
        open
        mode="edit"
        account={account}
        accounts={[account]}
        companyId="company-1"
        isPending={false}
        onOpenChange={vi.fn()}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
      />,
    );

    expect(screen.getByText(/1000 · What you own/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Code")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("What is it for?")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Normal balance")).not.toBeInTheDocument();
  });

  it("shows required-field validation before attempting account creation", async () => {
    const onCreate = vi.fn();
    render(
      <AccountFormDialog
        open
        mode="create"
        accounts={[]}
        companyId="company-1"
        isPending={false}
        onOpenChange={vi.fn()}
        onCreate={onCreate}
        onUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add account" }));
    expect(await screen.findByText("Account code is required.")).toBeInTheDocument();
    expect(screen.getByText("Account name is required.")).toBeInTheDocument();
    expect(screen.getByText("Choose a valid account type.")).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("fills in the code and the usual side from the kind of account", async () => {
    const onCreate = vi.fn().mockResolvedValue("new");
    const onOpenChange = vi.fn();
    render(<AccountFormDialog open mode="create" accounts={[{ ...account, account_code: "5900", account_type: "expense" }]} companyId="company-1" isPending={false} onOpenChange={onOpenChange} onCreate={onCreate} onUpdate={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Fuel" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "What is it for?" }), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /Money spent/ }));
    expect(screen.getByLabelText("Code")).toHaveValue("5910");
    fireEvent.click(screen.getByRole("button", { name: "Add account" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ account_code: "5910", account_type: "expense", normal_balance: "debit", allow_manual_posting: true, is_control_account: false })));
  });

  it("lets nobody switch off an account TS360 writes to, but lets them switch it on", async () => {
    const menu = async (row: typeof account) => {
      cleanup();
      mocks.query.data = [row];
      renderPage();
      fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Cash" }), { key: "Enter" });
      return (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    };
    expect(await menu({ ...account, is_control_account: true })).toEqual(["Edit"]);
    expect(await menu(account)).toEqual(["Edit", "Switch off"]);
    expect(await menu({ ...account, is_control_account: true, is_active: false })).toEqual(["Edit", "Switch on"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Switch on" }));
    await waitFor(() => expect(mocks.update.mutateAsync).toHaveBeenCalledWith({ accountId: "account-1", input: expect.objectContaining({ is_active: true, is_control_account: true }) }));
  });

  it("renders database-backed loading, error, and empty states", async () => {
    mocks.query.isLoading = true;
    const loading = renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("Loading accounts");
    loading.unmount();

    mocks.query.isLoading = false;
    mocks.query.isError = true;
    mocks.query.error = new Error("Request failed");
    mocks.query.data = undefined as never;
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("your accounts");
    expect(screen.queryByText("Request failed")).not.toBeInTheDocument();
    cleanup();

    mocks.query.isError = false;
    mocks.query.error = null;
    mocks.query.data = [];
    renderPage();
    expect(screen.getByText("No accounts yet")).toBeInTheDocument();
  });

  it("redirects roles without Accounting permission", async () => {
    mocks.auth.roles = ["staff_user"];
    renderPage();
    expect(await screen.findByText("Dashboard destination")).toBeInTheDocument();
    expect(mocks.useChartOfAccounts).toHaveBeenCalledWith(false);
  });

  it("renders scoped account data and search results", () => {
    mocks.query.data = [account];
    renderPage();
    expect(mocks.useChartOfAccounts).toHaveBeenCalledWith(true);
    expect(screen.getByText("Cash")).toBeInTheDocument();
    expect(screen.getAllByText("1").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("textbox", { name: "Search accounts" }), { target: { value: "missing" } });
    expect(screen.getByText("No matching accounts")).toBeInTheDocument();
  });

  it("clears account selection and filters when the active company changes", async () => {
    mocks.query.data = [account];
    const view = renderPage();
    fireEvent.change(screen.getByRole("textbox", { name: "Search accounts" }), { target: { value: "Cash" } });
    const actions = screen.getByRole("button", { name: "Actions for Cash" });
    fireEvent.pointerDown(actions, { pointerId: 1, button: 0 });
    fireEvent.keyDown(actions, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    expect(screen.getByText("Edit account")).toBeInTheDocument();

    mocks.auth.companyId = "company-2";
    mocks.query.data = [];
    view.rerender(
      <QueryClientProvider client={latestQueryClient}>
        <MemoryRouter initialEntries={["/app/accounting/chart-of-accounts"]}>
          <Routes><Route path="/app/accounting/chart-of-accounts" element={<ChartOfAccounts />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.queryByText("Edit account")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Search accounts" })).toHaveValue("");
    expect(screen.getByText("No accounts yet")).toBeInTheDocument();
  });
});
