import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import CrmSetup from "@/pages/tenant/crm/CrmSetup";
import CrmAutomation from "@/pages/tenant/crm/CrmAutomation";
import PublicWebform from "@/pages/PublicWebform";

type Call = { table: string; op: string; payload?: unknown; columns?: string; filters: Array<[string, unknown]>; order?: string };
const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  rpcs: {} as Record<string, unknown>,
  calls: [] as unknown[],
  rpcCalls: [] as Array<[string, unknown]>,
  admin: true,
}));

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const call: Call = { table, op: "select", filters: [] };
    db.calls.push(call);
    let single = false;
    const query: Record<string, unknown> = {
      select: (columns: string) => { call.columns = columns; return query; },
      order: (column: string) => { call.order ??= column; return query; },
      limit: () => query,
      single: () => { single = true; return query; },
      maybeSingle: () => { single = true; return query; },
      then: (resolve: (value: unknown) => unknown) => {
        const rows = db.tables[table] ?? [];
        return Promise.resolve({ data: call.op === "insert" && single ? { id: "new-id" } : single ? rows[0] ?? null : rows, error: null }).then(resolve);
      },
    };
    for (const op of ["insert", "update", "upsert", "delete"]) query[op] = (payload: unknown) => { call.op = op; call.payload = payload; return query; };
    for (const op of ["eq", "neq", "in", "is"]) query[op] = (key: string, value: unknown) => { call.filters.push([`${op}:${key}`, value]); return query; };
    return query;
  };
  const rpc = async (name: string, args: unknown) => { db.rpcCalls.push([name, args]); return { data: db.rpcs[name] ?? null, error: null }; };
  return { supabase: { from, rpc } };
});
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: [db.admin ? "company_admin" : "staff_user"] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { canManageSharedViews: db.admin, canManageSettings: db.admin, canManageProfiles: db.admin, canCustomize: db.admin } }) }));
vi.mock("@/components/auth/TurnstileCaptcha", () => ({
  TurnstileCaptcha: ({ onTokenChange }: { onTokenChange: (token: string) => void }) => <button type="button" onClick={() => onTokenChange("captcha-ok")}>Solve CAPTCHA</button>,
}));

let client: QueryClient;
function open(ui: React.ReactNode, path = "/") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></QueryClientProvider>);
}
const writes = (table: string) => (db.calls as Call[]).filter((call) => call.table === table && call.op !== "select");
const reads = (table: string) => (db.calls as Call[]).filter((call) => call.table === table && call.op === "select");

beforeEach(() => { db.tables = {}; db.rpcs = { crm_list_members: [{ user_id: "u2", display_name: "Bola", company_role: "staff_user", crm_profiles: [] }] }; db.calls = []; db.rpcCalls = []; db.admin = true; });
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals(); });

describe("CRM approvals panel", () => {
  const request = { id: "r1", company_id: "co", entity_type: "deal", entity_id: "d1", requested_by: "u2", approver_user_id: "me", requested_amount: 5000, requested_currency: "NGN", reason: "Big one", status: "pending", created_at: "2026-12-25T10:00:00Z" };
  const record = { entityType: "deal" as const, entityId: "d1" };

  it("lets the approver decide through the audited function", async () => {
    db.tables.crm_approval_requests = [request];
    open(<CrmApprovalPanel record={record} />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(db.rpcCalls).toContainEqual(["crm_decide_approval_request", { _request_id: "r1", _decision: "approved", _note: null }]));
    expect(writes("crm_approval_requests")).toHaveLength(0);
  });

  it("offers no decision to the requester, even an administrator", async () => {
    db.tables.crm_approval_requests = [{ ...request, requested_by: "me", approver_user_id: null }];
    open(<CrmApprovalPanel record={record} canRequest />);
    expect(await screen.findByText("pending")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request approval" })).not.toBeInTheDocument();
  });

  it("requests approval without choosing the approver, amount or status", async () => {
    db.admin = false;
    open(<CrmApprovalPanel record={record} canRequest />);
    fireEvent.change(await screen.findByLabelText("Reason for approval"), { target: { value: "Over my limit" } });
    fireEvent.click(screen.getByRole("button", { name: "Request approval" }));
    await waitFor(() => expect(writes("crm_approval_requests")).toHaveLength(1));
    expect(writes("crm_approval_requests")[0].payload).toEqual({ company_id: "co", entity_type: "deal", entity_id: "d1", requested_by: "me", reason: "Over my limit" });
  });
});

describe("CRM setup: home", () => {
  it("lists every category, searches them and opens one setting at a time", async () => {
    db.tables.crm_recycle_bin = [];
    open(<CrmSetup />);
    for (const title of ["General", "Security Control", "Channels", "Customization", "Automation", "Process Management", "Data Administration", "Developer Hub"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    fireEvent.change(screen.getByRole("textbox", { name: "Search Setup" }), { target: { value: "csv upload" } });
    expect(screen.queryByRole("link", { name: "Webforms" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Import" }));
    expect(await screen.findByText("CSV Import Wizard")).toBeInTheDocument();
    expect(screen.queryByText("Data Retention Policies")).not.toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Setup" })).getByRole("link", { name: "Import" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Back to all settings" }));
    expect(screen.getByRole("heading", { name: "Customization" })).toBeInTheDocument();
  });

  it("hides settings the person cannot use", () => {
    db.admin = false;
    open(<CrmSetup />);
    expect(screen.getByRole("link", { name: "Workflow rules" })).toHaveAttribute("href", "/app/crm/automation?tab=workflows");
    for (const name of ["Users", "Pipelines and stages", "Accounting setup"]) expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
  });

  it("lists approval processes and switches one off", async () => {
    db.tables.crm_approval_processes = [{ id: "p1", name: "Big deals", module_key: "deals", approver_user_id: "u2", threshold_amount: 500000, is_active: true }];
    open(<CrmSetup />, "/?section=process&panel=processes");
    expect(await screen.findByText(/Deals of 500,000 or more · Approved by Bola/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Use approval process Big deals" }));
    await waitFor(() => expect(writes("crm_approval_processes")[0]).toMatchObject({ op: "update", payload: { is_active: false }, filters: [["eq:company_id", "co"], ["eq:id", "p1"]] }));
  });
});

describe("CRM setup: developer hub", () => {
  it("registers a webhook and shows its signing secret once", async () => {
    db.rpcs.crm_rotate_webhook_secret = "whsec_shown_once";
    db.tables.crm_webhook_deliveries = [{ id: "d", event_type: "lead.created", status: "failed", attempts: 6, error_message: "Endpoint answered HTTP 500", created_at: "2026-12-25T10:00:00Z" }];
    open(<CrmSetup />, "/?section=developer");
    fireEvent.change(await screen.findByPlaceholderText("Webhook name"), { target: { value: "ERP" } });
    fireEvent.change(screen.getByPlaceholderText("https://example.com/crm-hook"), { target: { value: "https://erp.example.com/in" } });
    fireEvent.click(screen.getByLabelText("deal.stage_changed"));
    fireEvent.click(screen.getByRole("button", { name: "Register webhook" }));
    expect(await screen.findByText("whsec_shown_once")).toBeInTheDocument();
    expect(writes("crm_webhooks")[0].payload).toMatchObject({ target_url: "https://erp.example.com/in", event_types: ["lead.created", "deal.stage_changed"] });
    expect(db.rpcCalls).toContainEqual(["crm_rotate_webhook_secret", { _webhook_id: "new-id" }]);
    expect(await screen.findByText(/6 attempts · Endpoint answered HTTP 500/)).toBeInTheDocument();
    for (const table of ["crm_webhooks", "crm_api_tokens"]) expect(reads(table).every((call) => call.columns !== "*")).toBe(true);
  });

  it("refuses an internal webhook address before saving", async () => {
    open(<CrmSetup />, "/?section=developer");
    fireEvent.change(await screen.findByPlaceholderText("Webhook name"), { target: { value: "Bad" } });
    fireEvent.change(screen.getByPlaceholderText("https://example.com/crm-hook"), { target: { value: "https://127.1/in" } });
    fireEvent.click(screen.getByRole("button", { name: "Register webhook" }));
    await waitFor(() => expect(writes("crm_webhooks")).toHaveLength(0));
  });
});

describe("CRM setup: webforms, import, recycle bin and retention", () => {
  it("publishes a webform and links to its public page", async () => {
    const form = { id: "f1", name: "Contact us", default_source: "Website", require_captcha: true, submissions_count: 3 };
    db.tables.crm_webforms = [{ ...form, is_active: false }, { ...form, id: "f2", name: "Live form", is_active: true }];
    open(<CrmSetup />, "/?section=webforms");
    fireEvent.click(await screen.findByRole("switch", { name: "Accept submissions for Contact us" }));
    await waitFor(() => expect(writes("crm_webforms")[0]).toMatchObject({ op: "update", payload: { is_active: true }, filters: [["eq:company_id", "co"], ["eq:id", "f1"]] }));
    expect(screen.getByRole("link", { name: "Open form" })).toHaveAttribute("href", "/forms/f2");
  });

  it("imports the parsed CSV and lists the rows that failed", async () => {
    db.rpcs.crm_import_records = { total: 2, imported: 1, failed: 1, errors: [{ row: 2, error: "Full name is required" }] };
    open(<CrmSetup />, "/?section=data");
    await screen.findByText("CSV Import Wizard");
    const file = new File([""], "leads.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => 'Full Name,Company,Email\n"Obi, Ada",Acme,ada@example.test\n,Beta,b@example.test\n' });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "Import 2 rows" }));
    expect(await screen.findByText("Full name is required")).toBeInTheDocument();
    expect(db.rpcCalls).toContainEqual(["crm_import_records", { _company_id: "co", _module_key: "leads", _file_name: "leads.csv", _rows: [
      { full_name: "Obi, Ada", business_name: "Acme", email: "ada@example.test" }, { business_name: "Beta", email: "b@example.test" }] }]);
  });

  it("restores a deleted note and saves a retention rule", async () => {
    db.tables.crm_recycle_bin = [{ id: "b1", label: "Old note", module_key: "notes", deleted_at: "2026-12-01", restored_at: null }];
    open(<CrmSetup />, "/?section=data");
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    await waitFor(() => expect(db.rpcCalls).toContainEqual(["crm_restore_recycle_bin_item", { _item_id: "b1" }]));
    fireEvent.change(screen.getByLabelText("Days to keep: Recycle bin"), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("switch", { name: "Apply retention: Recycle bin" }));
    await waitFor(() => expect(writes("crm_retention_policies")[0].payload).toEqual({ company_id: "co", module_key: "recycle_bin", retain_days: 60, auto_archive: true }));
  });
});

describe("CRM automation", () => {
  it("lists assignment rules in the order they are applied", async () => {
    db.tables.crm_assignment_rules = [{ id: "a", name: "Website first", module_key: "leads", assign_to_user_id: "u2", priority: 10, is_active: true }];
    open(<CrmAutomation />);
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /Assignment Rules/ }), { button: 0 });
    const row = (await screen.findByText("Website first")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Bola")).toBeInTheDocument();
    expect(reads("crm_assignment_rules")[0].order).toBe("priority");
  });
});

describe("public webform page", () => {
  const show = () => open(<Routes><Route path="/forms/:id" element={<PublicWebform />} /></Routes>, "/forms/f2");
  const respond = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

  it("needs the CAPTCHA, sends the answers and confirms", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond({ name: "Contact us", fields: ["full_name", "email"], require_captcha: true }))
      .mockResolvedValueOnce(respond({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    show();
    fireEvent.change(await screen.findByLabelText("Full name *"), { target: { value: "Ada" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.test" } });
    expect(screen.queryByLabelText("Phone")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Solve CAPTCHA" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/received your details/)).toBeInTheDocument();
    expect(fetchMock.mock.calls[1][0]).toBe("/api/crm/webform?id=f2");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ values: { full_name: "Ada", email: "ada@example.test" }, captchaToken: "captcha-ok" });
  });

  it("shows the server's message and says when a form is closed", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(respond({ name: "Contact us", fields: ["full_name"], require_captcha: false }))
      .mockResolvedValueOnce(respond({ error: "Too many submissions. Please try again later." }, 429)));
    show();
    fireEvent.change(await screen.findByLabelText("Full name *"), { target: { value: "Ada" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many submissions");
    cleanup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond({ error: "x" }, 404)));
    show();
    expect(await screen.findByText("This form is not available.")).toBeInTheDocument();
  });
});
