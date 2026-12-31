import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "@/pages/tenant/Settings";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn(), toastError: vi.fn(), roles: ["company_admin"], company: {} as Record<string, unknown>, trial: vi.fn(), plan: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-a", email: "a@example.invalid" }, companyId: "company-a", roles: mocks.roles }) }));
vi.mock("@/hooks/useCompanyData", () => ({
  useCurrentCompany: () => ({ data: mocks.company, isLoading: false }),
  useUpdateCompany: () => ({ mutateAsync: mocks.save, isPending: false }),
}));
vi.mock("@/hooks/useNrsMasterData", () => ({ useNrsMasterData: () => ({ data: [] }) }));
vi.mock("@/hooks/useAccountingSwitch", () => ({ useAccountingSwitch: () => ({ on: true }), useSetAccountingEnabled: () => ({}) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: undefined }) }));
vi.mock("@/hooks/usePlan", () => ({ usePlan: () => mocks.plan, usePlanPrices: () => ({ data: null }), useStartTrial: () => ({ mutateAsync: mocks.trial, isPending: false }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.toastError, warning: vi.fn() } }));

const keys = { environment: "sandbox", api_key_configured: true, api_secret_configured: true, crypto_configured: true, crypto_status: "format_valid" };
let client: QueryClient;
function open(tab = "?tab=nrs") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/app/settings${tab}`]}><Settings /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  mocks.plan = { pro: true, locked: false, state: { pro: true, plan: "pro", renews_on: null, trial_ends_at: null, trial_used: false } };
  mocks.trial.mockReset().mockResolvedValue(undefined);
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

const menu = () => within(screen.getByRole("navigation", { name: "Settings" })).getAllByRole("link").map((link) => (link.querySelector("span span") ?? link).textContent);

describe("settings page", () => {
  it("shows only the sections that work", () => {
    open();
    expect(menu()).toEqual(["Company", "NRS", "Accounting", "Your sign-in", "Your plan", "Team and access", "Sales setup", "Accounting setup"]);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByText(/APP|crypto(?!_keys)|metadata|Base URL/)).not.toBeInTheDocument();
  });
  it("says the setup is complete only when everything is saved", async () => {
    open();
    expect(await screen.findByText("You are ready to send test invoices")).toBeInTheDocument();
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
  it("switches to live only after a clear yes, and never with unsaved changes", async () => {
    mocks.company.nrs_production_base_url = "https://einvoice.nrs.gov.ng";
    open();
    fireEvent.change(screen.getByLabelText("Business ID"), { target: { value: "business-2" } });
    expect(screen.getByRole("button", { name: "Switch to live" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch to live" }));
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Switch to live" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ nrs_environment: "production", nrs_business_id: "business-1" })));
  });
  it("keeps the sales and accounting settings in sight on Basic, but only describes them", () => {
    mocks.plan = { pro: false, locked: true, state: { pro: false, plan: "basic", renews_on: null, trial_ends_at: null, trial_used: false } };
    open("?tab=sales-setup");
    expect(menu()).toEqual(["Company", "NRS", "AccountingPro", "Your sign-in", "Your plan", "Team and access", "Sales setupPro", "Accounting setupPro"]);
    expect(screen.getByText("Pipelines")).toBeInTheDocument();
    expect(screen.getAllByRole("link").some((link) => link.getAttribute("href")?.startsWith("/app/crm"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Try Pro free for 14 days" }));
    expect(mocks.trial).toHaveBeenCalledTimes(1);
  });
  it("leaves the trial to a company admin", () => {
    mocks.roles = ["staff_user"];
    mocks.plan = { pro: false, locked: true, state: { pro: false, plan: "basic", renews_on: null, trial_ends_at: null, trial_used: false } };
    open("?tab=plan");
    expect(screen.queryByRole("button", { name: "Try Pro free for 14 days" })).not.toBeInTheDocument();
    expect(screen.getByText("Ask your company admin about Pro.")).toBeInTheDocument();
  });
  it("never shows internal database errors", async () => {
    mocks.save.mockRejectedValue({ code: "42501", message: "permission denied for function can_manage_company" });
    open("");
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("City"), { target: { value: "Ikeja" } });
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
