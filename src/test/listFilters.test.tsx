import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import Invoices from "@/pages/tenant/Invoices";
import Products from "@/pages/tenant/Products";

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);

const mocks = vi.hoisted(() => {
  const invoice = (n: number, customer: string, issue: string, due: string, total: number, status: string) => ({
    id: `inv-${n}`, company_id: "company-1", number: `INV-${n}`, customer_id: `cust-${customer}`, customer_name: `Customer ${customer}`,
    issue_date: issue, due_date: due, subtotal: total, tax: 0, total, status, irn: null, submission_status: null,
  });
  const product = (name: string, category: string | null, active: boolean) => ({
    id: name, company_id: "company-1", name, sku: `SKU-${name}`, category, active, unit: "EA", unit_price: 100, tax_rate: 7.5, description: null,
  });
  return {
    failed: false,
    invoices: [
      invoice(1, "A", "2020-01-05", "2020-02-05", 1000, "Signed"),
      invoice(2, "B", "2020-02-05", "2020-03-05", 2000, "Rejected"),
      invoice(3, "A", "2020-03-05", "2999-04-05", 3000, "Draft"),
    ],
    products: [product("Paper", "Goods", true), product("Support", "Services", true), product("Fax", "Goods", false)],
  };
});

vi.mock("@/hooks/useCompanyData", async () => ({
  ...(await vi.importActual<typeof import("@/hooks/useCompanyData")>("@/hooks/useCompanyData")),
  useCurrentCompany: () => ({ data: { name: "Tenant", tin: "1" }, isLoading: false }),
  useInvoices: () => ({ data: mocks.failed ? undefined : mocks.invoices, isLoading: false, isError: mocks.failed, refetch: vi.fn() }),
  useProducts: () => ({ data: mocks.failed ? undefined : mocks.products, isLoading: false, isError: mocks.failed, refetch: vi.fn() }),
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1" }, companyId: "company-1", roles: ["company_admin"] }),
}));
vi.mock("@/hooks/useNrsSubmissionHistory", () => ({
  useNrsSubmissionHistory: () => ({ isSuccess: true, isFetching: false, data: new Set<string>() }),
}));
vi.mock("@/hooks/useNrsSubmit", () => ({ useNrsSubmit: () => vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn() } }));

function renderPage(page: JSX.Element, url = "/") {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
}
const shownInvoices = () => screen.queryAllByText(/^INV-\d$/).map((node) => node.textContent);
const shownProducts = () => ["Paper", "Support", "Fax"].filter((name) => screen.queryByText(name));

async function choose(label: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name: option }), { key: "Enter" });
}

afterEach(() => {
  cleanup();
  mocks.failed = false;
});

describe("Invoices filters", () => {
  it("filters by issue date", () => {
    renderPage(<Invoices />);
    expect(shownInvoices()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /Date and amount/ }));
    fireEvent.change(screen.getByLabelText("Issued from"), { target: { value: "2020-02-01" } });
    fireEvent.change(screen.getByLabelText("Issued to"), { target: { value: "2020-02-28" } });
    expect(shownInvoices()).toEqual(["INV-2"]);
  });

  it("filters by amount", () => {
    renderPage(<Invoices />);
    fireEvent.click(screen.getByRole("button", { name: /Date and amount/ }));
    fireEvent.change(screen.getByLabelText("Minimum total"), { target: { value: "2500" } });
    expect(shownInvoices()).toEqual(["INV-3"]);
  });

  it("filters by customer, chosen or linked from the Customers page", async () => {
    renderPage(<Invoices />);
    await choose("Filter by customer", "Customer B");
    expect(shownInvoices()).toEqual(["INV-2"]);
    cleanup();
    renderPage(<Invoices />, "/?customer=cust-A");
    expect(shownInvoices()).toHaveLength(2);
  });

  it("opens on overdue invoices from the Dashboard link", () => {
    renderPage(<Invoices />, "/?due=overdue");
    expect(shownInvoices()).toEqual(["INV-1"]);
    expect(screen.getByRole("button", { name: /Overdue/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("narrows the list from the payment totals and the month chart", () => {
    renderPage(<Invoices />);
    const overdue = screen.getByRole("button", { name: /Overdue/ });
    fireEvent.click(overdue);
    expect(shownInvoices()).toEqual(["INV-1"]);
    fireEvent.click(overdue);
    expect(shownInvoices()).toHaveLength(3);
    const now = new Date();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${now.toLocaleDateString("en-GB", { month: "short" })}: `) }));
    expect(shownInvoices()).toEqual([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    expect(shownInvoices()).toHaveLength(3);
  });

  it("shows an error rather than an empty list when loading fails", () => {
    mocks.failed = true;
    renderPage(<Invoices />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load");
    expect(screen.getByRole("button", { name: /Export/ })).toBeDisabled();
  });
});

describe("Products filters", () => {
  it("filters by category and by active items", async () => {
    renderPage(<Products />);
    expect(shownProducts()).toEqual(["Paper", "Support", "Fax"]);
    fireEvent.click(screen.getByRole("button", { name: "Active only" }));
    expect(shownProducts()).toEqual(["Paper", "Support"]);
    await choose("Filter by category", "Goods");
    expect(shownProducts()).toEqual(["Paper"]);
  });

  it("shows an error rather than an empty catalog when loading fails", () => {
    mocks.failed = true;
    renderPage(<Products />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load");
  });
});
