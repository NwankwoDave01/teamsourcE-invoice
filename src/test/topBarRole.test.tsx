import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopBar } from "@/components/shell/TopBar";
import { WorkspaceSwitcher } from "@/components/shell/WorkspaceSwitcher";
import { SidebarProvider } from "@/components/ui/sidebar";

const mocks = vi.hoisted(() => ({
  user: {
    id: "user-1",
    email: "test@company.ng",
    user_metadata: { display_name: "Test User" },
  },
  roles: ["company_admin"] as string[],
  isSuperAdmin: false,
  signOut: vi.fn(),
  plan: { pro: true, locked: false } as Record<string, unknown>,
  company: { id: "company-1", name: "Acme Nigeria Ltd", plan: "Starter", tin: "12345678-0001" },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: mocks.user,
    roles: mocks.roles,
    isSuperAdmin: mocks.isSuperAdmin,
    signOut: mocks.signOut,
    loading: false,
    companyId: "company-1",
  }),
}));

vi.mock("@/hooks/useCompanyData", () => ({
  useCurrentCompany: () => ({
    data: mocks.company,
    isLoading: false,
  }),
  useInvoices: () => ({ data: [] }),
  useCustomers: () => ({ data: [] }),
}));
vi.mock("@/hooks/usePlan", () => ({ usePlan: () => mocks.plan }));

let queryClient: QueryClient;

function renderTopBar() {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SidebarProvider>
          <TopBar />
        </SidebarProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mocks.roles = ["company_admin"];
  mocks.isSuperAdmin = false;
  mocks.plan = { pro: true, locked: false };
  mocks.signOut.mockReset();
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  queryClient?.clear();
});

describe("TopBar dynamic role label", () => {
  it("displays 'Company Admin' for company admin users", () => {
    mocks.roles = ["company_admin"];
    renderTopBar();
    expect(screen.getByText("Company Admin")).toBeInTheDocument();
  });

  it("displays 'Finance Officer' for finance officer users", () => {
    mocks.roles = ["finance_officer"];
    renderTopBar();
    expect(screen.getByText("Finance Officer")).toBeInTheDocument();
  });

  it("displays 'Staff User' for staff users", () => {
    mocks.roles = ["staff_user"];
    renderTopBar();
    expect(screen.getByText("Staff User")).toBeInTheDocument();
  });

  it("opens Setup from the gear for administrators on either plan, and Settings for everyone else", () => {
    for (const [role, locked, name, to] of [["company_admin", false, "Setup", "/app/crm/setup"], ["company_admin", true, "Setup", "/app/crm/setup"], ["staff_user", false, "Settings", "/app/settings"], ["staff_user", true, "Settings", "/app/settings"]] as const) {
      mocks.roles = [role];
      mocks.plan = { pro: !locked, locked };
      const { unmount } = renderTopBar();
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", to);
      unmount();
    }
  });

  it("keeps the calendar in sight on Basic, marked Pro, and gives the bell invoicing jobs", () => {
    mocks.plan = { pro: false, locked: true };
    renderTopBar();
    expect(screen.getByRole("link", { name: "Calendar, part of Pro" })).toHaveTextContent("Pro");
    expect(screen.getByRole("button", { name: /^Needs you/ })).toBeInTheDocument();
  });

  it("has no way into the super admin dashboard, which lives on its own address", () => {
    mocks.isSuperAdmin = true;
    mocks.roles = ["company_admin", "super_admin"];
    renderTopBar();
    render(<MemoryRouter><WorkspaceSwitcher /></MemoryRouter>);
    const trigger = screen.getByRole("button", { name: /Acme Nigeria Ltd/i });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByText("Tenant workspace")).toBeInTheDocument();
    expect(screen.queryByText(/super admin/i)).not.toBeInTheDocument();
  });
});
