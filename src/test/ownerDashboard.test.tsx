import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OwnerGate } from "@/components/owner/OwnerGate";
import { isOwnerSite } from "@/lib/ownerSite";
import { planToday } from "@/lib/plan";
import Admins from "@/pages/owner/Admins";
import Companies from "@/pages/owner/Companies";
import Company from "@/pages/owner/Company";
import Home from "@/pages/owner/Home";
import Prices from "@/pages/owner/Prices";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), auth: {} as Record<string, unknown>, answers: {} as Record<string, unknown>, verify: vi.fn(), signOut: vi.fn(async () => undefined), refresh: vi.fn(async () => null) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/lib/authSession", () => ({
  mfaListFactors: async () => [{ id: "phone", status: "verified", friendly_name: null }], mfaChallenge: async () => "challenge", mfaVerify: mocks.verify, mfaEnroll: vi.fn(), signInWithPassword: vi.fn(),
}));

const day = (days: number) => { const date = new Date(`${planToday()}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
const company = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, tin: `TIN-${id}`, status: "Active", created_at: "2026-01-05T10:00:00Z", people: 2, invoices: 10, signed: 4, plan: "basic", renews_on: null, trial_started_at: null, trial_ends_at: null, chosen_at: "2026-02-01", ...more });
const person = (id: string, more: Record<string, unknown> = {}) => ({ id, user_id: `u-${id}`, name: id, email: `${id}@example.com`, you: false, joined: true, last_seen_at: new Date().toISOString(), has_account: true, ...more });

const open = (at = "/") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[at]}><Routes><Route element={<OwnerGate />}>
    <Route index element={<Home />} /><Route path="companies" element={<Companies />} /><Route path="companies/:id" element={<Company />} /><Route path="prices" element={<Prices />} /><Route path="super-admins" element={<Admins />} />
  </Route></Routes></MemoryRouter></QueryClientProvider>);
const changes = () => mocks.rpc.mock.calls.filter(([name]) => /^owner_(set|record|save|add|remove)/.test(name));

beforeEach(() => {
  mocks.auth = { user: { id: "u-dave", email: "dave@example.com" }, mfa: { aal2: true }, mfaRequired: false, loading: false, authError: null, signOut: mocks.signOut, refreshSession: mocks.refresh, signOutReason: null, logoutError: null };
  mocks.verify.mockReset().mockResolvedValue({});
  mocks.answers = {
    owner_me: { owner: true, needs_code: false, id: "dave", name: "Dave N", email: "dave@example.com" },
    owner_companies: [
      company("a", "Adeola Ventures", { plan: "pro", renews_on: day(100) }),
      company("k", "Kano Leather", { renews_on: day(-5) }),
      company("n", "Northern Grains", { renews_on: day(9) }),
      company("z", "Zenith Foods", { trial_started_at: "x", trial_ends_at: new Date(Date.now() + 2.5 * 86_400_000).toISOString() }),
    ],
    owner_money: { year: 2027, months: Array.from({ length: 12 }, (_, index) => ({ basic: index === 0 ? 170000 : 0, pro: index === 0 ? 25000 : 0 })), latest: [{ id: "1", company_id: "a", company: "Adeola Ventures", plan: "pro", term: "month", amount: 25000, paid_on: "2027-01-04", covers_until: "2027-02-04" }] },
    owner_prices: { basic_setup: 50000, basic_year: 120000, pro_month: 25000, pro_year: 250000, shown_to_customers: false },
    owner_admins: { admins: [person("dave", { you: true })], changes: [] },
    owner_phone_requests: [],
    owner_company: { people: [{ id: "u-x", name: "Tunde Ojo", role: "finance_officer", phone_code: true }], payments: [], changes: [] },
  };
  mocks.rpc.mockReset().mockImplementation(async (name: string) => ({ data: mocks.answers[name] ?? null, error: null }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: true }))));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.elementFromPoint = () => null;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("who gets in", () => {
  it("opens only on its own address", () => {
    expect(isOwnerSite("admin.teamsource.net")).toBe(true);
    for (const host of ["e-invoicing.teamsource.net", "teamsource.net", "localhost", "my-admin.example.com"]) expect(isOwnerSite(host)).toBe(false);
  });
  it("asks for a sign-in, then the phone code, and reads nothing before both", async () => {
    mocks.auth = { ...mocks.auth, user: null, mfa: null };
    const { unmount } = open("/companies");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    unmount();
    mocks.auth = { ...mocks.auth, user: { id: "u-dave", email: "dave@example.com" }, mfa: { aal2: false }, mfaRequired: true };
    open("/companies");
    fireEvent.change(await screen.findByLabelText("The 6 numbers from your phone"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(mocks.verify).toHaveBeenCalledWith("phone", "challenge", "123456"));
    expect(mocks.refresh).toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("turns away anyone who is not a super admin", async () => {
    mocks.answers.owner_me = { owner: false };
    open("/companies");
    expect(await screen.findByRole("heading", { name: "This email can’t open this page" })).toBeInTheDocument();
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["owner_me"]);
    fireEvent.click(screen.getByRole("button", { name: "Use another email" }));
    expect(mocks.signOut).toHaveBeenCalled();
  });
});

describe("home", () => {
  it("adds up the year and lists what needs doing, latest payments beside it", async () => {
    open();
    const needs = within((await screen.findByRole("heading", { name: "Needs you" })).closest("section")!);
    expect(needs.getAllByRole("link").map((link) => link.textContent)).toEqual(["Kano Leather", "Zenith Foods", "Northern Grains"]);
    expect(needs.getByText("Pro trial ends in 3 days")).toBeInTheDocument();
    expect(needs.getByRole("button", { name: "Move to Pro: Zenith Foods" })).toBeInTheDocument();
    expect(needs.getByRole("button", { name: "Record payment: Kano Leather" })).toBeInTheDocument();
    expect(await screen.findByText(/^Pro, one month\./)).toBeInTheDocument();
    expect(screen.getAllByText("₦195,000").length).toBeGreaterThan(0);
  });
});

describe("companies and payments", () => {
  it("counts each tab and finds late payments", async () => {
    open("/companies");
    fireEvent.click(await screen.findByRole("button", { name: /^Payment due/ }));
    expect(screen.getByRole("link", { name: "Kano Leather" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Zenith Foods" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Payment was due/)).toBeInTheDocument();
  });
  it("fills in the price, and records a payment once however often it is pressed", async () => {
    open("/companies");
    fireEvent.click(await screen.findByRole("button", { name: "Move to Pro: Zenith Foods" }));
    const dialog = within(screen.getByRole("dialog"));
    const amount = await dialog.findByLabelText("Amount paid (₦)");
    expect(amount).toHaveValue("250,000");
    expect(dialog.queryByRole("radio", { name: "Pro trial" })).not.toBeInTheDocument();
    fireEvent.change(amount, { target: { value: "" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save and move to Pro" }));
    expect(await dialog.findByText("Enter how much they paid.")).toBeInTheDocument();
    expect(changes()).toHaveLength(0);
    fireEvent.change(amount, { target: { value: "₦200,000" } });
    const normal = mocks.rpc.getMockImplementation()!;
    let failed = false;
    mocks.rpc.mockImplementation(async (name: string) => name === "owner_record_plan_payment" && !failed ? ((failed = true), { data: null, error: { message: "offline" } }) : normal(name));
    fireEvent.click(dialog.getByRole("button", { name: "Save and move to Pro" }));
    expect(await dialog.findByText(/That didn’t work/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Save and move to Pro" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const [first, second] = changes();
    expect(first).toEqual(["owner_record_plan_payment", expect.objectContaining({ p_company_id: "z", p_plan: "pro", p_amount: 200000, p_term: "year" })]);
    expect(second[1].p_id).toBe(first[1].p_id);
  });
  it("suggests set-up and the first year for a Basic company that never paid, and adds a late one from today", async () => {
    mocks.answers.owner_companies = [company("m", "Musa Farms")];
    open("/companies");
    fireEvent.click(await screen.findByRole("button", { name: "Change plan: Musa Farms" }));
    fireEvent.click(await screen.findByRole("switch", { name: "They have paid" }));
    expect(screen.getByLabelText("Amount paid (₦)")).toHaveValue("170,000");
    fireEvent.click(screen.getByRole("radio", { name: "Pro" }));
    expect(screen.getByLabelText("Amount paid (₦)")).toHaveValue("250,000");
  });
});

describe("a lost phone", () => {
  it("offers the reset only when two other super admins could do it", async () => {
    const { unmount } = open("/companies/a");
    expect(await screen.findByText("Tunde Ojo")).toBeInTheDocument();
    expect(screen.getByText("You see how many invoices they have, not what is in them.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Lost phone/ })).not.toBeInTheDocument();
    unmount();
    mocks.answers.owner_admins = { admins: [person("dave", { you: true }), person("gm"), person("md", { joined: false, user_id: null })], changes: [] };
    open("/companies/a");
    fireEvent.click(await screen.findByRole("button", { name: "Lost phone: Tunde Ojo" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("How did you check it is them?"), { target: { value: "Called his usual number" } });
    fireEvent.change(dialog.getByLabelText("Your own phone code"), { target: { value: "123456" } });
    fireEvent.click(dialog.getByRole("button", { name: "Ask another super admin" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const bodies = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toContainEqual({ action: "request", targetUserId: "u-x", reason: "Called his usual number" });
  });
  it("lets someone else agree, never the person who asked", async () => {
    const request = { id: "r1", user_id: "u-x", person: "Tunde Ojo", asked_by: "GM", mine: false, about_me: false, reason: "Called him", expires_at: day(1) };
    mocks.answers.owner_phone_requests = [request, { ...request, id: "r2", person: "Ada Obi", mine: true }];
    open();
    expect(await screen.findByText("Waiting for another super admin to agree")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Look at it" })).toHaveLength(1);
  });
  it("shows no button while the reset is switched off", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: false }))));
    mocks.answers.owner_admins = { admins: [person("dave", { you: true }), person("gm")], changes: [] };
    open("/companies/a");
    expect(await screen.findByText("Tunde Ojo")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Lost phone/ })).not.toBeInTheDocument();
  });
});

describe("prices and super admins", () => {
  it("shows what customers will see before saving", async () => {
    open("/prices");
    expect(await screen.findByText("Contact us for pricing")).toBeInTheDocument();
    expect(screen.getByText("Saves ₦50,000 against paying monthly")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save prices" })).toBeDisabled();
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByText("₦25,000 a month")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save prices" }));
    await waitFor(() => expect(changes()).toEqual([["owner_save_plan_prices", { p_basic_setup: 50000, p_basic_year: 120000, p_pro_month: 25000, p_pro_year: 250000, p_shown: true }]]));
  });
  it("adds by email, and never offers to remove yourself", async () => {
    mocks.answers.owner_admins = { admins: [person("dave", { you: true }), person("md", { joined: false, user_id: null, last_seen_at: null, has_account: false })], changes: [{ id: 1, at: new Date().toISOString(), by: "Dave", kind: "admin", what: "Added md" }] };
    open("/super-admins");
    expect(await screen.findByText("Waiting to join")).toBeInTheDocument();
    expect(screen.getByText("Needs a TS-360 sign-in first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove: dave" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add a super admin" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "The GM" } });
    fireEvent.change(dialog.getByLabelText("Email"), { target: { value: "gm@example.com" } });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "This email is already on the list" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add super admin" }));
    expect(await dialog.findByText("This email is already on the list.")).toBeInTheDocument();
  });
});
