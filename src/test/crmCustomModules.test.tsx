import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CrmCustomModules from "@/pages/tenant/crm/CrmCustomModules";
import CrmModuleRecordDetails from "@/pages/tenant/crm/CrmModuleRecordDetails";
import CrmModuleRecords from "@/pages/tenant/crm/CrmModuleRecords";
import type { CrmRecordField } from "@/lib/crm/customFields";
import { moduleDefinition, moduleKeyFromLabel, toServerFilter, type CrmCustomModule } from "@/lib/crm/customModules";
import type { CrmFilterCondition } from "@/lib/crm/filterEngine";
import { withGroupFilter } from "@/lib/crm/listViews";

const module: CrmCustomModule = { id: "m1", module_key: "projects", label: "Projects", singular_label: "Project", icon: "truck", position: 0, is_hidden: false, description: null };
const field = (field_key: string, label: string, field_type: CrmRecordField["field_type"], options: string[] = []): CrmRecordField => ({ id: field_key, field_key, label, field_type, is_required: false, options, position: 0, can_write: true });
const fields = [field("stage", "Stage", "select", ["Planned", "Active"]), field("budget", "Budget", "number"), field("starts", "Starts", "date"), field("insured", "Insured", "boolean")];
const record = { id: "r1", values: { title: "Lekki site", stage: "Planned", budget: 500 }, owner_id: "me", owner_name: "Ada", created_by_name: "Ada", created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-02T09:00:00Z", can_write: true };

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), insert: vi.fn(), tableError: null as unknown, modules: [] as unknown[], rows: [] as unknown[], canCustomize: true }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: ["company_admin"], crmProfiles: [] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { profiles: [], canReadCustomRecords: true, canCustomize: mocks.canCustomize } }) }));
vi.mock("@/integrations/supabase/client", () => {
  const table = (name: string) => {
    const query = {
      select: () => query, eq: () => query, order: () => query, limit: () => query,
      insert: (row: unknown) => { mocks.insert(name, row); return Promise.resolve({ error: null }); },
      then: (done: (value: unknown) => unknown) => Promise.resolve(name === "crm_custom_modules" ? { data: mocks.tableError ? null : mocks.modules, error: mocks.tableError } : { data: [], error: null }).then(done),
    };
    return query;
  };
  return { supabase: { from: table, rpc: mocks.rpc } };
});

const calls = (name: string) => mocks.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
const open = (path: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/crm/custom-modules" element={<CrmCustomModules />} />
        <Route path="/app/crm/modules/:moduleKey" element={<CrmModuleRecords />} />
        <Route path="/app/crm/modules/:moduleKey/:recordId" element={<CrmModuleRecordDetails />} />
        <Route path="/app/crm/setup" element={<p>Setup screen</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(() => {
  localStorage.clear();
  mocks.tableError = null;
  mocks.modules = [module];
  mocks.rows = [record];
  mocks.canCustomize = true;
  mocks.rpc.mockImplementation((name: string) => Promise.resolve({
    error: null,
    data: name === "crm_list_custom_fields" ? fields
      : name === "crm_query_custom_records" ? { total: mocks.rows.length, rows: mocks.rows, groups: { Planned: 1 } }
        : name === "crm_list_custom_record_owners" ? [{ user_id: "me", display_name: "Ada" }, { user_id: "rep", display_name: "Bayo" }]
          : name === "crm_save_custom_record" ? "r1" : 1,
  }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("custom module list", () => {
  it("shows the module's own fields as columns and sorts by them", async () => {
    open("/app/crm/modules/projects");
    expect(await screen.findByRole("link", { name: "Lekki site" })).toHaveAttribute("href", "/app/crm/modules/projects/r1");
    fireEvent.click(screen.getByRole("button", { name: /^Budget/ }));
    await waitFor(() => expect(calls("crm_query_custom_records").at(-1)).toMatchObject({ _sort_field: "budget", _sort_desc: false }));
  });

  it("adds a record with only the fields that were filled in", async () => {
    open("/app/crm/modules/projects?create=1");
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Enter a name for this project.");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Project name/ }), { target: { value: " Ikeja depot " } });
    fireEvent.change(within(dialog).getByLabelText(/^Budget/), { target: { value: "250" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add project" }));
    await waitFor(() => expect(calls("crm_save_custom_record")).toEqual([{ _company_id: "co", _module_key: "projects", _record_id: null, _values: { title: "Ikeja depot", budget: 250 } }]));
  });

  it("changes only the grouped field when a card is dragged", async () => {
    open("/app/crm/modules/projects");
    await screen.findByRole("link", { name: "Lekki site" });
    mocks.rpc.mockImplementation((name: string, args: { _filters?: { conditions: Array<{ value?: string }> } }) => {
      const mine = args._filters?.conditions[0]?.value === "Planned";
      return Promise.resolve({ error: null, data: name === "crm_query_custom_records" ? { total: mine ? 1 : 0, rows: mine ? [record] : [], groups: { Planned: 1 } } : name === "crm_save_custom_record" ? "r1" : [] });
    });
    fireEvent.click(screen.getByRole("button", { name: "Kanban view" }));
    const card = (await screen.findByText("Lekki site")).closest("[draggable=true]")!;
    const dataTransfer = { setData: vi.fn(), getData: () => "r1", effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(card, { dataTransfer });
    const active = screen.getByRole("region", { name: "Stage: Active" });
    fireEvent.dragOver(active, { dataTransfer });
    fireEvent.drop(active, { dataTransfer });
    await waitFor(() => expect(calls("crm_save_custom_record")).toEqual([{ _company_id: "co", _module_key: "projects", _record_id: "r1", _values: { stage: "Active" } }]));
  });

  it("offers deleting only to people who can customize the CRM", async () => {
    mocks.canCustomize = false;
    open("/app/crm/modules/projects");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Lekki site" }));
    expect(screen.getByText(/1 selected/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    cleanup();
    mocks.canCustomize = true;
    open("/app/crm/modules/projects");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Lekki site" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Delete 1 project?" })).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("crm_delete_custom_records")).toEqual([{ _company_id: "co", _module_key: "projects", _record_ids: ["r1"] }]));
  });

  it("explains a module that isn't there", async () => {
    open("/app/crm/modules/nothing");
    expect(await screen.findByText(/This module doesn’t exist/)).toBeInTheDocument();
  });

  it("says so when the database update isn't live yet", async () => {
    mocks.tableError = { code: "42703", message: "column does not exist" };
    open("/app/crm/modules/projects");
    expect(await screen.findByText(/isn’t switched on yet/)).toBeInTheDocument();
    cleanup();
    open("/app/crm/custom-modules");
    expect(await screen.findByText(/isn’t switched on yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New module" })).not.toBeInTheDocument();
  });
});

describe("custom module record page", () => {
  it("shows every field and who owns it", async () => {
    open("/app/crm/modules/projects/r1");
    expect(await screen.findByRole("heading", { level: 1, name: "Lekki site" })).toBeInTheDocument();
    expect(screen.getByText("Planned")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit project" })).toBeInTheDocument();
  });

  it("hides editing from people who can only look", async () => {
    mocks.canCustomize = false;
    mocks.rows = [{ ...record, can_write: false }];
    open("/app/crm/modules/projects/r1");
    await screen.findByRole("heading", { level: 1, name: "Lekki site" });
    expect(screen.queryByRole("button", { name: "Edit project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });

  it("says when a record can't be opened", async () => {
    mocks.rows = [];
    open("/app/crm/modules/projects/r9");
    expect(await screen.findByText(/could not be found/)).toBeInTheDocument();
  });
});

describe("creating a module", () => {
  it("creates it and goes on to its fields", async () => {
    open("/app/crm/custom-modules");
    fireEvent.click(await screen.findByRole("button", { name: "New module" }));
    fireEvent.change(screen.getByLabelText("Name in the menu"), { target: { value: "projects" } });
    fireEvent.click(screen.getByRole("button", { name: "Create module" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already have a module");
    fireEvent.change(screen.getByLabelText("Name in the menu"), { target: { value: "Company vehicles" } });
    fireEvent.click(screen.getByRole("button", { name: "Truck" }));
    fireEvent.click(screen.getByRole("button", { name: "Create module" }));
    expect(await screen.findByText("Setup screen")).toBeInTheDocument();
    expect(mocks.insert).toHaveBeenCalledWith("crm_custom_modules", expect.objectContaining({ company_id: "co", module_key: "company_vehicles", label: "Company vehicles", icon: "truck", position: 1 }));
  });

  it("makes safe, unique keys", () => {
    expect(moduleKeyFromLabel("Projects", ["projects"])).toBe("projects_2");
    expect(moduleKeyFromLabel("Leads", [])).toBe("module_leads");
    expect(moduleKeyFromLabel("2026 Tenders", [])).toBe("module_2026_tenders");
    expect(moduleKeyFromLabel("合同", [])).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
    expect(moduleKeyFromLabel("x".repeat(80), [])).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
  });
});

describe("filters sent to the database", () => {
  const definition = moduleDefinition(module, fields);
  const now = new Date("2026-12-26T10:00:00Z");
  const send = (...conditions: CrmFilterCondition[]) => toServerFilter({ version: 1, match: "all", conditions }, definition.fields, undefined, now, "Africa/Lagos")?.conditions;

  it("translates each kind of field", () => {
    expect(send({ field: "title", operator: "contains", value: " Lekki " })).toEqual([{ field: "title", op: "contains", value: "Lekki" }]);
    expect(send({ field: "stage", operator: "is_any_of", value: ["Planned", "Active"] })).toEqual([{ field: "stage", op: "in", value: ["Planned", "Active"] }]);
    expect(send({ field: "budget", operator: "between", value: { from: 1, to: 9 } })).toEqual([{ field: "budget", op: "gte", value: 1 }, { field: "budget", op: "lte", value: 9 }]);
    expect(send({ field: "insured", operator: "is_false" })).toEqual([{ field: "insured", op: "eq", value: "false" }]);
    expect(send({ field: "stage", operator: "is_empty" })).toEqual([{ field: "stage", op: "empty", value: undefined }]);
  });

  it("compares calendar days as days and record times as Lagos time", () => {
    expect(send({ field: "starts", operator: "today" })).toEqual([{ field: "starts", op: "eq", value: "2026-12-26" }]);
    expect(send({ field: "starts", operator: "between", value: { from: "2026-12-01", to: "2026-12-31" } })).toEqual([{ field: "starts", op: "gte", value: "2026-12-01" }, { field: "starts", op: "lte", value: "2026-12-31" }]);
    expect(send({ field: "starts", operator: "after", value: "2026-12-26" })).toEqual([{ field: "starts", op: "gt", value: "2026-12-26" }]);
    expect(send({ field: "@created_at", operator: "today" })?.[0]).toEqual({ field: "@created_at", op: "gte", value: "2026-12-25T23:00:00.000Z" });
  });

  it("keeps a board column separate from an Any filter", () => {
    const filters = { version: 1 as const, match: "any" as const, conditions: [{ field: "budget", operator: "between" as const, value: { from: 1, to: 9 } }] };
    expect(toServerFilter(filters, definition.fields, { key: "stage", value: null }, now)).toEqual({
      match: "all",
      conditions: [{ field: "stage", op: "empty" }],
      groups: [{ match: "any", conditions: [], groups: [{ match: "all", groups: [], conditions: [{ field: "budget", op: "gte", value: 1 }, { field: "budget", op: "lte", value: 9 }] }] }],
    });
  });

  it("narrows to a chart bar without losing the filters already on", () => {
    const stage = definition.fields.find((item) => item.key === "stage")!;
    const next = withGroupFilter({ version: 1, match: "all", conditions: [{ field: "budget", operator: "gt", value: 5 }] }, stage, "Active");
    expect(JSON.stringify(next)).toContain('"budget"');
    expect(JSON.stringify(next)).toContain('"Active"');
  });
});

describe("custom module workspace migration", () => {
  const folder = resolve(process.cwd(), "supabase/migrations");
  const migration = readFileSync(resolve(folder, readdirSync(folder).find((name) => name.endsWith("_crm_phase10_custom_module_workspace.sql"))!), "utf8");

  it("only adds, and touches nothing outside the CRM", () => {
    expect(migration).not.toMatch(/DROP TABLE|DROP COLUMN|TRUNCATE/i);
    expect(migration).not.toMatch(/(?:ALTER TABLE|INSERT INTO|UPDATE|DELETE FROM) public\.(?!crm_)/i);
  });

  it("gives signed-out visitors no way to call the new functions", () => {
    for (const name of ["crm_query_custom_records", "crm_list_custom_record_owners", "crm_assign_custom_records", "crm_delete_custom_records"]) {
      expect(migration).toMatch(new RegExp(`REVOKE[\\s\\S]*?public\\.${name}\\([\\s\\S]*?FROM PUBLIC, anon`));
    }
    expect(migration).not.toMatch(/GRANT[^;]*TO [^;]*anon/i);
  });
});
