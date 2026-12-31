import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TenantSidebar } from "@/components/shell/TenantSidebar";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmGlobalSearchDialog } from "@/components/crm/CrmGlobalSearchDialog";

const mocks = vi.hoisted(() => ({
  modules: [] as Array<{ id: string; module_key: string; label: string; singular_label: string | null; icon: string; is_hidden: boolean }>,
  roles: ["company_admin"] as string[],
  access: {} as Record<string, boolean>,
  accounting: true,
  locked: false,
  useInvoices: vi.fn(),
  useProducts: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ roles: mocks.roles, crmProfiles: [], user: { id: "me" }, companyId: "co" }) }));
vi.mock("@/hooks/useCrmCustomModules", () => ({ useCrmCustomModules: () => ({ modules: mocks.modules, visibleModules: mocks.modules.filter((module) => !module.is_hidden) }) }));
vi.mock("@/hooks/useAccountingSwitch", () => ({ useAccountingSwitch: () => ({ on: mocks.accounting }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: mocks.access }) }));
vi.mock("@/hooks/useCrmEnterprise", () => ({
  useCrmGlobalSearch: (_query: string, enabled: boolean) => ({
    data: enabled ? { results: [{ entity_type: "contact", entity_id: "c1", title: "Bola Ade", subtitle: "Buyer", badge: null, path: "/app/crm/contacts/c1" }] } : undefined,
  }),
}));
vi.mock("@/hooks/useCompanyData", () => ({ useCurrentCompany: () => ({ data: { name: "Acme Foods" } }), useInvoices: mocks.useInvoices, useProducts: mocks.useProducts, useCustomers: () => ({ data: [{ id: "k1", name: "Lagos Stores", tin: "1", email: null, city: "Ikeja" }] }) }));
vi.mock("@/hooks/usePlan", () => ({ usePlan: () => ({ pro: !mocks.locked, locked: mocks.locked }) }));

function Path() { return <output data-testid="path">{useLocation().pathname}</output>; }
const manageItems = async () => {
  fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
  return within(await screen.findByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent);
};

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  mocks.roles = ["company_admin"];
  mocks.access = {};
  mocks.accounting = true;
  mocks.locked = false;
  localStorage.clear();
  mocks.useInvoices.mockReturnValue({ data: [{ id: "i1", number: "INV-204", customer_name: "Lagos Foods" }] });
  mocks.useProducts.mockReturnValue({ data: [{ id: "p1", name: "Lagos Rice", sku: "RICE" }] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("CRM navigation", () => {
  const sidebar = () => render(<MemoryRouter initialEntries={["/app/crm/leads"]}><SidebarProvider><TenantSidebar /></SidebarProvider></MemoryRouter>);
  const crmLinks = () => screen.getAllByRole("link").filter((link) => link.getAttribute("href")?.startsWith("/app/crm"));

  it("groups the CRM sections in the sidebar's Sales folder", () => {
    sidebar();
    expect(crmLinks().map((link) => link.textContent)).toEqual(["Activities", "Overview", "Leads", "Contacts", "Accounts", "Deals", "Sales Reports"]);
    expect(crmLinks().filter((link) => link.hasAttribute("aria-current")).map((link) => link.textContent)).toEqual(["Leads"]);
  });

  it("keeps Automation and Pipelines reachable for people who cannot open Setup", () => {
    mocks.roles = ["staff_user"];
    mocks.access = { canManagePipelines: true };
    sidebar();
    expect(crmLinks().map((link) => link.textContent)).toEqual(expect.arrayContaining(["Pipelines", "Automation"]));
    cleanup();
    mocks.access = {};
    sidebar();
    expect(crmLinks().map((link) => link.textContent)).not.toContain("Pipelines");
  });

  it("shows the Accounting folder only to companies that use accounting", () => {
    sidebar();
    expect(screen.getByRole("button", { name: "Accounting" })).toBeInTheDocument();
    cleanup();
    mocks.accounting = false;
    sidebar();
    expect(screen.queryByRole("button", { name: "Accounting" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Invoices" })).toBeInTheDocument();
  });

  it("keeps Sales and Accounting in the menu on Basic, marked Pro and after Invoicing", () => {
    mocks.locked = true;
    mocks.accounting = false;
    sidebar();
    expect(crmLinks().map((link) => link.textContent)).toEqual(["ActivitiesPro", "Overview", "Leads", "Contacts", "Accounts", "Deals", "Sales Reports"]);
    expect(screen.getAllByRole("button").map((button) => button.textContent).filter((text) => /^(Sales|Invoicing|Accounting)/.test(text ?? ""))).toEqual(["Invoicing", "SalesPro", "AccountingPro"]);
  });

  it("closes a folder, remembers it, and finds its links by search", () => {
    sidebar();
    fireEvent.click(screen.getByRole("button", { name: "Sales" }));
    expect(screen.queryByRole("link", { name: "Leads" })).not.toBeInTheDocument();
    cleanup();
    sidebar();
    expect(screen.queryByRole("link", { name: "Leads" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search menu" }), { target: { value: "lead" } });
    expect(screen.getByRole("link", { name: "Leads" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Invoices" })).not.toBeInTheDocument();
  });

  it("gives each custom module its own menu item, unless it is hidden", () => {
    const module = { singular_label: null, icon: "truck", is_hidden: false };
    mocks.modules = [{ ...module, id: "m1", module_key: "projects", label: "Projects" }, { ...module, id: "m2", module_key: "old", label: "Old things", is_hidden: true }];
    sidebar();
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/app/crm/modules/projects");
    expect(screen.queryByRole("link", { name: "Old things" })).not.toBeInTheDocument();
    mocks.modules = [];
  });

  it("gives administrators every Manage item they are allowed to use", async () => {
    mocks.access = { canReadCustomRecords: true };
    render(<MemoryRouter><CrmNavigation /></MemoryRouter>);
    expect(await manageItems()).toEqual(["Pipelines", "Automation", "Custom Modules", "Setup"]);
  });

  it("hides restricted Manage items from staff", async () => {
    mocks.roles = ["staff_user"];
    render(<MemoryRouter><CrmNavigation /></MemoryRouter>);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Home", "Leads", "Contacts", "Accounts", "Deals", "Activities", "Reports"]);
    expect(await manageItems()).toEqual(["Automation"]);
  });
});

describe("global search", () => {
  const search = (open = true) => render(<MemoryRouter><CrmGlobalSearchDialog open={open} onOpenChange={vi.fn()} /><Path /></MemoryRouter>);

  it("loads no lists until it is opened", () => {
    search(false);
    expect(mocks.useInvoices).not.toHaveBeenCalled();
    expect(mocks.useProducts).not.toHaveBeenCalled();
  });

  it("finds CRM records, invoices and products and opens the one chosen", () => {
    search();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "lagos" } });
    expect(screen.getByText("Bola Ade")).toBeInTheDocument();
    expect(screen.getByText("Lagos Rice")).toBeInTheDocument();
    fireEvent.click(screen.getByText("INV-204"));
    expect(screen.getByTestId("path")).toHaveTextContent("/app/invoices/i1");
  });

  it("searches invoicing on Basic and marks the pages that need Pro", () => {
    mocks.locked = true;
    search();
    expect(screen.getByText("Deals").closest("[role=option]")).toHaveTextContent("Pro");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "lagos" } });
    expect(screen.queryByText("Bola Ade")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Lagos Stores"));
    expect(screen.getByTestId("path")).toHaveTextContent("/app/customers/k1");
  });

  it("offers staff only the pages their menus show", () => {
    mocks.roles = ["staff_user"];
    search();
    expect(screen.getByText("Leads")).toBeInTheDocument();
    for (const page of ["Team", "CRM Setup", "CRM Pipelines", "Chart of accounts"]) expect(screen.queryByText(page)).not.toBeInTheDocument();
  });
});
