import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Dashboard from "@/pages/tenant/Dashboard";

const mocks = vi.hoisted(() => ({
  roles: ["company_admin"] as string[],
  query: {} as Record<string, unknown>,
  refetch: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ roles: mocks.roles }) }));
vi.mock("@/hooks/useCompanyData", async () => ({
  ...(await vi.importActual<typeof import("@/hooks/useCompanyData")>("@/hooks/useCompanyData")),
  useInvoices: () => mocks.query,
}));
vi.mock("@/components/accounting/AccountingSnapshot", () => ({
  AccountingSnapshot: () => <div>Accounting snapshot</div>,
}));

function dateFromToday(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function invoice(id: string, status: string, dueIn: number, total: number) {
  return {
    id, status, total, number: `INV-${id}`, customer_name: `Customer ${id}`, irn: null,
    issue_date: dateFromToday(0), due_date: dateFromToday(dueIn),
  };
}

function renderDashboard(query: Record<string, unknown>) {
  mocks.query = { data: undefined, isLoading: false, isError: false, isFetching: false, refetch: mocks.refetch, ...query };
  return render(<MemoryRouter><Dashboard /></MemoryRouter>);
}

describe("Dashboard states", () => {
  beforeEach(() => {
    mocks.roles = ["company_admin"];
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
    renderDashboard({ isError: true, data: [invoice("1", "Confirmed", 5, 5000)] });
    expect(screen.getByText(/Couldn’t refresh your invoices/)).toBeInTheDocument();
    expect(screen.getByText("Confirmed invoice value").nextElementSibling).toHaveTextContent("₦5,000");
  });

  it("invites a new company to create its first invoice", () => {
    renderDashboard({ data: [] });
    expect(screen.getByText("No invoices yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create your first invoice" })).toHaveAttribute("href", "/app/invoices/new");
    expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  });

  it("says all caught up only when invoices loaded and none need attention", () => {
    renderDashboard({ data: [invoice("1", "Confirmed", -30, 5000)] });
    expect(screen.getByText("You’re all caught up")).toBeInTheDocument();
  });

  it("counts and links what needs attention, and separates overdue from upcoming", () => {
    renderDashboard({
      data: [
        invoice("1", "Approved", -3, 1000),
        invoice("2", "Submitted", 4, 2000),
        invoice("3", "Rejected", -9, 4000),
        invoice("4", "Draft", 2, 8000),
        invoice("5", "Confirmed", -9, 16000),
      ],
    });
    const attention = within(screen.getByRole("region", { name: "Needs attention" }));
    const links = attention.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/app/invoices?due=overdue",
      "/app/invoices?status=Rejected",
      "/app/invoices?status=Submitted",
      "/app/invoices?status=Draft",
    ]);
    expect(links[0]).toHaveTextContent("Oldest is 3 days past due");

    const overdue = within(screen.getByRole("heading", { name: "Overdue" }).closest("div")!.parentElement!);
    expect(overdue.getByText("INV-1")).toBeInTheDocument();
    expect(overdue.queryByText("INV-2")).not.toBeInTheDocument();
    expect(screen.getByText("Due in 4d")).toBeInTheDocument();

    expect(screen.getByText("Confirmed invoice value").nextElementSibling).toHaveTextContent("₦16,000");
    expect(screen.getByText("Value in active workflow").nextElementSibling).toHaveTextContent("₦3,000");
    expect(screen.getByRole("link", { name: "Approved: 1 invoice" })).toHaveAttribute("href", "/app/invoices?status=Approved");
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
});
