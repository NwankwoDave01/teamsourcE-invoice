import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanGate } from "@/components/plan/PlanGate";
import { usePlan } from "@/hooks/usePlan";
import { nextRenewal, planError, planName, planOf, trialDaysLeft } from "@/lib/plan";
import AdminCompanies from "@/pages/admin/Companies";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), plans: [] as unknown[], roles: ["company_admin"] }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  rpc: mocks.rpc,
  from: (table: string) => {
    const answer = { data: table === "company_plans" ? mocks.plans : table === "plan_prices" ? { basic_setup: 50000, basic_year: 120000, pro_month: 25000, pro_year: 250000, shown_to_customers: false } : [], error: null };
    const chain: Record<string, unknown> = { then: (done: (value: unknown) => unknown) => Promise.resolve(answer).then(done), maybeSingle: async () => answer };
    for (const step of ["select", "eq", "order", "limit"]) chain[step] = () => chain;
    return chain;
  },
} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ companyId: "co", roles: mocks.roles, refreshMembership: vi.fn() }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useAllCompanies: () => ({ data: [
  { id: "a", name: "Adeola Ventures", tin: "1", status: "Active", company_members: [{ count: 6 }], invoices: [{ count: 142 }] },
  { id: "b", name: "Bright Foods", tin: "2", status: "Active", company_members: [{ count: 1 }], invoices: [{ count: 3 }] },
] }) }));

const basic = { pro: false, plan: "basic", renews_on: null, trial_ends_at: null, trial_used: false };
const wrap = (children: React.ReactNode, at = "/app/crm/deals") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[at]}>{children}</MemoryRouter></QueryClientProvider>);
const gate = (at?: string) => wrap(<main><Routes><Route element={<PlanGate part="Sales" />}><Route path="/app/crm/*" element={<p>The real page</p>} /></Route><Route path="/app/settings" element={<p>Settings page</p>} /></Routes></main>, at);

beforeEach(() => { mocks.rpc.mockReset(); mocks.plans = []; mocks.roles = ["company_admin"]; });
afterEach(cleanup);

describe("plan rules", () => {
  const noon = new Date("2027-01-10T12:00:00Z");
  const row = { plan: "basic" as const, renews_on: null, trial_started_at: null, trial_ends_at: null };
  it("follows the same rule as the database", () => {
    expect(planName(planOf(row, noon), noon)).toBe("Basic");
    expect(planName(planOf({ ...row, plan: "pro" }, noon), noon)).toBe("Pro");
    expect(planName(planOf({ ...row, plan: "pro", renews_on: "2027-01-10" }, noon), noon)).toBe("Pro");
    expect(planName(planOf({ ...row, plan: "pro", renews_on: "2027-01-09" }, noon), noon)).toBe("Basic");
    const trial = planOf({ ...row, trial_started_at: "x", trial_ends_at: "2027-01-12T11:00:00Z" }, noon);
    expect([planName(trial, noon), trialDaysLeft(trial, noon)]).toEqual(["Trying Pro", 2]);
    // Midnight comes an hour earlier in Lagos than in London.
    expect(planOf({ ...row, plan: "pro", renews_on: "2027-01-10" }, new Date("2027-01-10T23:30:00Z")).pro).toBe(false);
  });
  it("adds paid time to what is left, and keeps to the end of short months", () => {
    expect(nextRenewal("2027-06-30", 12, noon)).toBe("2028-06-30");
    expect(nextRenewal("2026-06-30", 12, noon)).toBe("2028-01-10");
    expect(nextRenewal("2027-01-31", 1, noon)).toBe("2027-02-28");
  });
  it("never shows a technical message", () => {
    expect(planError({ message: "The free trial has already been used" })).toBe("The free trial has already been used.");
    expect(planError({ message: "permission denied for function x" })).not.toContain("function");
  });
});

describe("Pro pages", () => {
  it("open as normal on Pro, and before plans exist in the database", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...basic, pro: true, plan: "pro" }, error: null });
    gate();
    expect(await screen.findByText("The real page")).toBeInTheDocument();
    cleanup();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    gate();
    expect(await screen.findByText("The real page")).toBeInTheDocument();
  });
  it("say what the page does on Basic, without opening it", async () => {
    mocks.rpc.mockResolvedValue({ data: basic, error: null });
    gate();
    expect((await screen.findAllByText("Drag each deal from first talk to won.")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Try Pro free for 14 days" })).toBeInTheDocument();
    expect(screen.queryByText("The real page")).not.toBeInTheDocument();
  });
  it("keep Setup's arrangement on Basic, open what invoicing needs and lock the rest", async () => {
    mocks.rpc.mockResolvedValue({ data: basic, error: null });
    gate("/app/crm/setup");
    expect(await screen.findByRole("heading", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Sales and Accounting setup come with Pro", "General", "Security Control", "Channels", "Customization", "Automation", "Process Management", "Data Administration", "Developer Hub", "Invoicing and Accounting"]);
    expect(within(screen.getByRole("main")).getAllByRole("link").map((link) => link.textContent)).toEqual(["See your plan", "Users", "Company settings", "Company audit log", "NRS Integration"]);
    for (const locked of ["Pipelines and stages", "Workflow rules", "Import", "Accounting setup"]) expect(screen.getByText(locked)).toBeInTheDocument();
    expect(mocks.rpc.mock.calls.every(([name]) => name === "company_plan_state")).toBe(true);
  });
  it("send people who are not administrators from Setup to Settings on Basic", async () => {
    mocks.roles = ["staff_user"];
    mocks.rpc.mockResolvedValue({ data: basic, error: null });
    gate("/app/crm/setup");
    expect(await screen.findByText("Settings page")).toBeInTheDocument();
  });
  it("stay shut, with a way to try again, when the plan can't be read", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "500", message: "down" } });
    gate();
    expect(await screen.findByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
    expect(screen.queryByText("The real page")).not.toBeInTheDocument();
  });
  it("mark nothing while the plan is still being read", () => {
    mocks.rpc.mockReturnValue(new Promise(() => {}));
    const Seen = () => <p>{JSON.stringify([usePlan().pro, usePlan().locked])}</p>;
    wrap(<Seen />);
    expect(screen.getByText("[false,false]")).toBeInTheDocument();
  });
});

describe("the software owner's companies", () => {
  it("counts each plan and records a payment only once, however often it is pressed", async () => {
    mocks.plans = [
      { company_id: "a", plan: "pro", renews_on: null, trial_started_at: null, trial_ends_at: null, chosen_at: null },
      { company_id: "b", plan: "basic", renews_on: null, trial_started_at: "x", trial_ends_at: "2020-01-01", chosen_at: "2027-01-01" },
    ];
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } }).mockResolvedValue({ data: null, error: null });
    wrap(<AdminCompanies />);
    expect(await screen.findByText("Not chosen yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change plan: Bright Foods" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByRole("radio", { name: "Trial" })).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("checkbox"));
    fireEvent.click(dialog.getByRole("button", { name: "Record and save" }));
    expect(await dialog.findByText("Enter how much they paid.")).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText("Amount paid (₦)"), { target: { value: "₦250,000" } });
    fireEvent.click(dialog.getByRole("button", { name: "Record and save" }));
    expect(await dialog.findByText(/That didn’t work/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Record and save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const [first, second] = mocks.rpc.mock.calls;
    expect(first).toEqual(["owner_record_plan_payment", expect.objectContaining({ p_company_id: "b", p_plan: "pro", p_amount: 250000 })]);
    expect(second[1].p_id).toBe(first[1].p_id);
  });
});
