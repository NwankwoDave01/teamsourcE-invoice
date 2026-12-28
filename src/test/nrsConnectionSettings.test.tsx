import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "@/pages/tenant/Settings";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn(), toastError: vi.fn(), roles: ["company_admin"], company: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-a", email: "a@example.invalid" }, companyId: "company-a", roles: mocks.roles }) }));
vi.mock("@/hooks/useCompanyData", () => ({
  useCurrentCompany: () => ({ data: mocks.company, isLoading: false }),
  useUpdateCompany: () => ({ mutateAsync: mocks.save, isPending: false }),
}));
vi.mock("@/hooks/useNrsMasterData", () => ({ useNrsMasterData: () => ({ data: [] }) }));
vi.mock("@/hooks/useAccountingSwitch", () => ({ useAccountingSwitch: () => ({ on: true }), useSetAccountingEnabled: () => ({}) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.toastError, warning: vi.fn() } }));

const keys = { environment: "sandbox", api_key_configured: true, api_secret_configured: true, crypto_configured: true, crypto_status: "format_valid" };
let client: QueryClient;
function open(tab = "?tab=nrs") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/app/settings${tab}`]}><Settings /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  mocks.roles = ["company_admin"];
  mocks.company = {
    id: "company-a", name: "Test company", tin: "1234", created_at: "2026-01-01", country_code: "NG", nrs_environment: "sandbox",
    nrs_business_id: "business-1", nrs_service_id: "ABCDEFGH", nrs_sandbox_base_url: "https://sandbox.einvoice.nrs.gov.ng", nrs_production_base_url: null,
  };
  mocks.save.mockReset().mockResolvedValue({});
  mocks.toastError.mockReset();
  mocks.invoke.mockReset().mockResolvedValue({ data: keys, error: null });
});
afterEach(() => { cleanup(); client.clear(); });

describe("settings page", () => {
  it("shows only the sections that work", () => {
    open();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Company", "NRS Integration", "Accounting"]);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByText(/APP|crypto(?!_keys)|metadata|Base URL/)).not.toBeInTheDocument();
  });
  it("says the setup is complete only when everything is saved", async () => {
    open();
    expect(await screen.findByText("Setup complete for test invoices")).toBeInTheDocument();
  });
  it("counts what is missing", async () => {
    mocks.company.nrs_service_id = "short";
    mocks.invoke.mockResolvedValue({ data: { ...keys, crypto_configured: false }, error: null });
    open();
    expect(await screen.findByText("2 things left to set up")).toBeInTheDocument();
  });
  it("does not call the setup complete when the keys cannot be read", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { message: "down" } });
    open();
    expect(await screen.findByText("Your NRS setup could not be checked")).toBeInTheDocument();
  });
  it("saves the NRS details without touching company details", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Business ID"), { target: { value: " business-2 " } });
    fireEvent.click(screen.getByRole("button", { name: "Save NRS details" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({
      id: "company-a", nrs_environment: "sandbox", nrs_business_id: "business-2", nrs_service_id: "ABCDEFGH",
      nrs_sandbox_base_url: "https://sandbox.einvoice.nrs.gov.ng", nrs_production_base_url: null,
    }));
  });
  it("opens Advanced instead of saving when the address in use is missing", async () => {
    mocks.company.nrs_sandbox_base_url = null;
    open();
    expect(await screen.findByText("1 thing left to set up")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Business ID"), { target: { value: "business-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NRS details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fill in the NRS addresses" }));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getByLabelText("NRS testing address")).toHaveValue("https://sandbox.einvoice.nrs.gov.ng");
  });
  it("never shows internal database errors", async () => {
    mocks.save.mockRejectedValue({ code: "42501", message: "permission denied for function can_manage_company" });
    open("");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(JSON.stringify(mocks.toastError.mock.calls)).not.toContain("can_manage_company");
  });
  it("lets staff look but not change or load keys", () => {
    mocks.roles = ["staff_user"];
    open("");
    expect(screen.getByLabelText("Business name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    cleanup();
    open();
    expect(screen.getByLabelText("Business ID")).toBeDisabled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
