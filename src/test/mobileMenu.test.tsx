import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TenantSidebar } from "@/components/shell/TenantSidebar";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ roles: ["company_admin"], isSuperAdmin: true }) }));
vi.mock("@/hooks/usePlan", () => ({ usePlan: () => ({ pro: true, locked: false }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useCurrentCompany: () => ({ data: undefined }) }));
vi.mock("@/hooks/useCrmCustomModules", () => ({ useCrmCustomModules: () => ({ modules: [], visibleModules: [] }) }));
vi.mock("@/hooks/useAccountingSwitch", () => ({ useAccountingSwitch: () => ({ on: true }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: undefined }) }));

const desktopWidth = window.innerWidth;

describe("phone menu", () => {
  beforeEach(() => { window.innerWidth = 390; });
  afterEach(() => {
    cleanup();
    window.innerWidth = desktopWidth;
  });

  it("closes when a link is tapped", async () => {
    render(<MemoryRouter><SidebarProvider><TenantSidebar /><SidebarTrigger /></SidebarProvider></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    fireEvent.click(await screen.findByRole("link", { name: "Invoices" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
