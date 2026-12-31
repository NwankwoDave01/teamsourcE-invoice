import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Dashboard from "@/pages/tenant/Dashboard";

const mocks = vi.hoisted(() => ({
  roles: ["company_admin"] as string[],
  accounting: true,
  pro: true,
  query: {} as Record<string, unknown>,
  customers: [] as Record<string, unknown>[],
  refetch: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ roles: mocks.roles }) }));
vi.mock("@/hooks/useCompanyData", async () => ({
  ...(await vi.importActual<typeof import("@/hooks/useCompanyData")>("@/hooks/useCompanyData")),
  useInvoices: () => mocks.query,
  useCustomers: () => ({ data: mocks.customers }),
}));
vi.mock("@/hooks/useAccountingSwitch", () => ({ useAccountingSwitch: () => ({ on: mocks.accounting }) }));
vi.mock("@/hooks/usePlan", () => ({ usePlan: () => ({ pro: mocks.pro, locked: !mocks.pro }) }));
vi.mock("@/components/home/ProFigures", () => ({ ProFigures: () => null }));
vi.mock("@/components/accounting/AccountingSnapshot", () => ({
  AccountingSnapshot: () => <div>Accounting snapshot</div>,
}));

function dateFromToday(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function invoice(id: string, status: string, dueIn: number, total: number, extra: Record<string, unknown> = {}) {
  return {
    id, status, total, number: `INV-${id}`, customer_name: `Customer ${id}`, irn: null, currency: "NGN", invoice_type: "381", amount_paid: 0,
    issue_date: dateFromToday(0), due_date: dateFromToday(dueIn), ...extra,
  };
}

function renderDashboard(query: Record<string, unknown>) {
  mocks.query = { data: undefined, isLoading: false, isError: false, isFetching: false, refetch: mocks.refetch, ...query };
  return render(<MemoryRouter><Dashboard /></MemoryRouter>);
}

/** The finished figure, as reading software gets it, not the moving one. */
const figure = (label: string) => screen.getAllByText(label)[0].parentElement!.querySelector(".sr-only");

describe("Home states", () => {
  beforeEach(() => {
    mocks.customers = [];
    mocks.roles = ["company_admin"];
    mocks.accounting = true;
    mocks.pro = true;
    mocks.refetch.mockClear();
  });
  afterEach(cleanup);

  it("shows no figures or reassurance while loading", () => {
    renderDashboard({ isLoading: true });
    expect(screen.getByRole("status", { name: "Loading your invoices" })).toBeInTheDocument();
    expect(screen.queryByText(/₦/)).not.toBeInTheDocument();
    expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  });

  it("shows an error with a retry, never zeros, when invoices fail to load", () => {
    renderDashboard({ isError: true });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load your invoices");
    expect(screen.queryByText(/₦/)).not.toBeInTheDocument();
    expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
    expect(screen.queryByText("No invoices yet")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps loaded figures and says so when only a refresh fails", () => {
    renderDashboard({ isError: true, data: [invoice("1", "Signed", 5, 5000)] });
    expect(screen.getByText(/Couldn’t refresh your invoices/)).toBeInTheDocument();
    expect(figure("Customers owe you")).toHaveTextContent("₦5,000");
  });

  it("invites a new company to create its first invoice", () => {
    renderDashboard({ data: [] });
    expect(screen.getByText("No invoices yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create your first invoice" })).toHaveAttribute("href", "/app/invoices/new");
    expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  });

  it("says all caught up only when invoices loaded and none need attention", () => {
    renderDashboard({ data: [invoice("1", "Signed", -30, 5000, { amount_paid: 5000 })] });
    expect(screen.getByText("You’re all caught up")).toBeInTheDocument();
  });

  it("lists what needs you, in order, and links each to where it is settled", () => {
    mocks.customers = [
      { id: "c1", name: "Kano Mills", buyer_type: "business", tin: "1", email: "a@b.ng", address_line1: null, city: "Kano", state: "Kano" },
      { id: "c2", name: "A Person", buyer_type: "individual", tin: null, email: null, address_line1: null, city: null, state: null },
    ];
    renderDashboard({
      data: [
        invoice("1", "Signed", -3, 1000),
        invoice("2", "Validated", 4, 2000, { submission_status: "timeout", irn: "INV2-A1B2C3D4-20261201" }),
        invoice("3", "Rejected", -9, 4000),
        invoice("4", "Rejected", -9, 4000),
        invoice("5", "Ready", -9, 4000),
        invoice("6", "Draft", 2, 8000),
      ],
    });
    const links = within(screen.getByRole("region", { name: "Needs you" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/app/invoices/2",
      "/app/invoices?status=Rejected",
      "/app/invoices/5",
      "/app/invoices/1",
      "/app/customers/c1/edit",
      "/app/invoices/6",
    ]);
    expect(links[3]).toHaveTextContent("Customer 1, 3 days late");
  });

  it("counts only unpaid signed naira invoices as money owed", () => {
    renderDashboard({
      data: [
        invoice("1", "Signed", -3, 1000),
        invoice("2", "Signed", 4, 2000, { amount_paid: 500 }),
        invoice("3", "Signed", 4, 700, { invoice_type: "380" }),
        invoice("4", "Signed", 4, 900, { nrs_payment_status: "PAID" }),
        invoice("5", "Signed", 4, 50, { currency: "USD" }),
        invoice("6", "Ready", -4, 16000),
      ],
    });
    expect(figure("Customers owe you")).toHaveTextContent("₦2,500");
    expect(screen.getByText(/Across 2 invoices/)).toHaveTextContent("Plus 1 invoice in another currency.");
    expect(figure("Overdue")).toHaveTextContent("₦1,000");
    expect(screen.getByRole("link", { name: "See 1 overdue invoice" })).toHaveAttribute("href", "/app/invoices?due=overdue");
    expect(screen.getByText("3 days late")).toBeInTheDocument();
    expect(screen.getAllByText("Due in 4 days").length).toBeGreaterThan(0);
  });

  it("switches the chart between dots, lines and bars", () => {
    renderDashboard({ data: [invoice("1", "Signed", 5, 5000, { amount_paid: 2000 })] });
    expect(screen.getByRole("img", { name: /1 invoice in the last 26 weeks/ })).toBeInTheDocument();
    for (const name of ["Lines", "Bars"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("img", { name: /₦5K invoiced, ₦2K paid/ })).toBeInTheDocument();
    }
  });

  it.each([
    ["staff_user", false],
    ["finance_officer", true],
    ["company_admin", true],
  ])("accounting figures for %s: %s", (role, visible) => {
    mocks.roles = [role];
    for (const query of [{ data: [] }, { data: [invoice("1", "Draft", 1, 1)] }, { isError: true }, { isLoading: true }]) {
      renderDashboard(query);
      expect(screen.queryAllByText("Accounting snapshot")).toHaveLength(visible ? 1 : 0);
      cleanup();
    }
  });

  it("leaves accounting figures out when the company does not use accounting", () => {
    mocks.accounting = false;
    renderDashboard({ data: [invoice("1", "Draft", 1, 1)] });
    expect(screen.queryByText("Accounting snapshot")).not.toBeInTheDocument();
  });

  it("leaves accounting figures out on Basic, even when accounting was switched on before", () => {
    mocks.pro = false;
    renderDashboard({ data: [invoice("1", "Draft", 1, 1)] });
    expect(screen.queryByText("Accounting snapshot")).not.toBeInTheDocument();
  });
});
