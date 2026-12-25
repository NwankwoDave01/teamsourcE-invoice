import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrmCustomFieldsCard } from "@/components/crm/CrmCustomFieldFacts";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmRecordFieldsManager } from "@/components/crm/CrmRecordFieldsManager";
import { useCrmCustomColumns } from "@/hooks/useCrmCustomFields";
import { changedValues, draftFromValues, fieldKeyFromLabel, formatFieldValue, isCustomColumnKey, validateDraft, type CrmRecordField } from "@/lib/crm/customFields";
import { sanitizeColumnsForModule } from "@/lib/crm/filterRegistry";
import type { CrmLead } from "@/integrations/supabase/appSchema";

type Result = { data?: unknown; error?: { code?: string; message: string } };
const db = vi.hoisted(() => ({
  rpc: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  rpcCalls: [] as Array<[string, Record<string, unknown>]>,
  tables: {} as Record<string, unknown[]>,
  writes: [] as Array<{ table: string; op: string; payload: unknown }>,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      db.rpcCalls.push([name, args]);
      return { data: null, error: null, ...(db.rpc[name]?.(args) as Result) };
    },
    from: (table: string) => {
      const query: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: db.tables[table] ?? [], error: null }).then(resolve) };
      for (const op of ["select", "order", "eq", "in"]) query[op] = () => query;
      for (const op of ["insert", "update", "upsert"]) query[op] = (payload: unknown) => { db.writes.push({ table, op, payload }); return query; };
      return query;
    },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: ["company_admin"] }) }));

const field = (key: string, type: CrmRecordField["field_type"], extra: Partial<CrmRecordField> = {}): CrmRecordField =>
  ({ id: key, field_key: key, label: key, field_type: type, is_required: false, options: [], position: 0, can_write: true, ...extra });
const branch = field("branch", "text", { label: "Preferred branch" });

let client: QueryClient;
const open = (ui: React.ReactNode) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
};
const saves = () => db.rpcCalls.filter(([name]) => name === "crm_save_record_custom_values").map(([, args]) => args);
const useFields = (fields: CrmRecordField[], values: Record<string, unknown> = {}) => {
  db.rpc.crm_list_record_fields = () => ({ data: fields });
  db.rpc.crm_get_record_custom_values = (args) => ({ data: (args._record_ids as string[]).map((id) => ({ record_id: id, values })) });
};

beforeEach(() => {
  db.rpc = {}; db.rpcCalls = []; db.tables = {}; db.writes = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals(); });

describe("custom field values", () => {
  const fields = [branch, field("seats", "number"), field("vip", "boolean"), field("start_on", "date")];

  it("turns form text into typed values and sends only what changed", () => {
    const before = draftFromValues(fields, { branch: "Lekki", seats: 3, vip: true });
    expect(before).toEqual({ branch: "Lekki", seats: "3", vip: "true", start_on: "" });
    expect(changedValues(fields, before, { ...before, seats: "0", vip: "false", branch: " " })).toEqual({ seats: 0, vip: false, branch: null });
    expect(changedValues([{ ...branch, can_write: false }], before, { ...before, branch: "x" })).toEqual({});
  });

  it("checks required and numeric fields, but only those the person can edit", () => {
    const required = { ...branch, is_required: true };
    expect(validateDraft([required], { branch: "  " })).toContain("Preferred branch");
    expect(validateDraft([{ ...required, can_write: false }], {})).toBeNull();
    expect(validateDraft([field("seats", "number", { is_required: true })], { seats: "0" })).toBeNull();
    expect(validateDraft([field("seats", "number")], { seats: "1e999" })).toContain("number");
  });

  it("shows No and 0 as values, and dates without a time-zone shift", () => {
    expect(formatFieldValue({ field_type: "boolean" }, false)).toBe("No");
    expect(formatFieldValue({ field_type: "number" }, 0)).toBe("0");
    expect(formatFieldValue({ field_type: "date" }, "2026-12-01")).toBe("Dec 1, 2026");
    expect(formatFieldValue({ field_type: "text" }, undefined)).toBe("");
  });

  it("makes a valid stored name from any label", () => {
    expect(fieldKeyFromLabel("Preferred branch")).toBe("preferred_branch");
    for (const label of ["Title", "2nd phone", "№", "X", "a".repeat(80), `${"a".repeat(39)} b`]) {
      const key = fieldKeyFromLabel(label);
      expect(key).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
      expect(key).not.toBe("title");
    }
  });

  it("keeps custom columns in saved views for leads, contacts and deals only", () => {
    expect(sanitizeColumnsForModule("leads", ["cf:branch", "cf:Bad key", "bogus"])).toEqual(["full_name", "cf:branch"]);
    expect(sanitizeColumnsForModule("activities", ["cf:branch"])).not.toContain("cf:branch");
    expect(isCustomColumnKey("cf:")).toBe(false);
  });
});

describe("custom fields in the lead form", () => {
  const lead = { id: "l1", full_name: "Ada", source: "Other", status: "New", assigned_user_id: "me" } as CrmLead;
  const form = (onSave: (input: unknown, id?: string) => Promise<string>, current: CrmLead | null = null, onOpenChange = vi.fn()) => {
    open(<CrmLeadFormDialog open onOpenChange={onOpenChange} lead={current} members={[]} currentUserId="me" canAssign={false} isPending={false} onSave={onSave} />);
    return onOpenChange;
  };

  it("retries on the lead it already created instead of adding a copy", async () => {
    useFields([branch]);
    let failures = 1;
    db.rpc.crm_save_record_custom_values = () => failures-- > 0 ? { error: { message: "Connection lost" } } : { data: {} };
    const onSave = vi.fn(async (_input: unknown, id?: string) => id ?? "new-lead");
    const onOpenChange = form(onSave);
    fireEvent.change(await screen.findByLabelText("Preferred branch"), { target: { value: "Lekki" } });
    fireEvent.change(screen.getByLabelText(/Contact name/), { target: { value: "Ada" } });
    fireEvent.click(screen.getByRole("button", { name: "Create lead" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The lead was saved, but “More details” was not. Connection lost.");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Preferred branch")).toHaveValue("Lekki");
    await waitFor(() => expect(screen.getByRole("button", { name: "Create lead" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Create lead" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSave.mock.calls.map(([, id]) => id)).toEqual([undefined, "new-lead"]);
    expect(saves().at(-1)).toMatchObject({ _module_key: "leads", _record_id: "new-lead", _values: { branch: "Lekki" } });
  });

  it("stops before saving anything when a required field is empty", async () => {
    useFields([{ ...branch, is_required: true }]);
    const onSave = vi.fn(async () => "l1");
    form(onSave, lead);
    await screen.findByLabelText(/Preferred branch/);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter Preferred branch");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows view-only fields without letting them change", async () => {
    useFields([{ ...branch, can_write: false }], { branch: "Lekki" });
    form(vi.fn(async () => "l1"), lead);
    expect(await screen.findByLabelText("Preferred branch")).toBeDisabled();
    expect(screen.getByLabelText("Preferred branch")).toHaveValue("Lekki");
  });

  it("never clears stored values it could not load", async () => {
    useFields([branch]);
    db.rpc.crm_get_record_custom_values = () => ({ error: { message: "offline" } });
    const onOpenChange = form(vi.fn(async () => "l1"), lead);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(saves()).toHaveLength(0);
  });

  it("works as before when the database update is not applied yet", async () => {
    db.rpc.crm_list_record_fields = () => ({ error: { code: "PGRST202", message: "Could not find the function" } });
    const onSave = vi.fn(async () => "l1");
    const onOpenChange = form(onSave, lead);
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled());
    expect(screen.queryByText("More details")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe("custom fields on pages and lists", () => {
  it("lists every field on the record page and nothing when there are none", async () => {
    useFields([branch, field("vip", "boolean", { label: "VIP" })], { vip: false });
    open(<CrmCustomFieldsCard moduleKey="deals" recordId="d1" />);
    expect(await screen.findByText("No")).toBeInTheDocument();
    expect(screen.getByText("Preferred branch").nextSibling).toHaveTextContent("—");
    cleanup();
    useFields([]);
    const { container } = open(<CrmCustomFieldsCard moduleKey="deals" recordId="d1" />);
    await waitFor(() => expect(db.rpcCalls.length).toBeGreaterThan(2));
    expect(container).toBeEmptyDOMElement();
  });

  it("offers custom columns, loads values only when one is shown, and ignores archived ones", async () => {
    useFields([branch], { branch: "Lekki" });
    const ids = ["l1"];
    function List({ columns }: { columns: string[] }) {
      const custom = useCrmCustomColumns("leads", ids, columns);
      return <><p>offered: {custom.columns.map((column) => column.label).join()}</p>{custom.visible.map((item) => <p key={item.id}>cell: {custom.cell("l1", item)}</p>)}</>;
    }
    open(<List columns={["full_name", "cf:archived"]} />);
    expect(await screen.findByText("offered: Preferred branch")).toBeInTheDocument();
    expect(db.rpcCalls.some(([name]) => name === "crm_get_record_custom_values")).toBe(false);
    cleanup();
    open(<List columns={["cf:branch"]} />);
    expect(await screen.findByText("cell: Lekki")).toBeInTheDocument();
  });
});

describe("Setup: fields on leads, contacts and deals", () => {
  const row = (key: string, extra = {}) => ({ id: key, module_key: "leads", field_key: key, label: key, field_type: "text", is_required: false, is_archived: false, options: [], position: 0, ...extra });

  it("adds a field to leads and contacts together", async () => {
    useFields([]);
    open(<CrmRecordFieldsManager />);
    await screen.findByText(/No extra fields on leads yet/);
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Field name"), { target: { value: "Preferred branch" } });
    fireEvent.click(dialog.getByRole("checkbox", { name: /Also add it to contacts/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Add field" }));
    await waitFor(() => expect(db.writes).toHaveLength(1));
    const base = { company_id: "co", field_key: "preferred_branch", label: "Preferred branch", field_type: "text", is_required: false, options: [], position: 0 };
    expect(db.writes[0]).toEqual({ table: "crm_custom_fields", op: "insert", payload: [{ ...base, module_key: "leads" }, { ...base, module_key: "contacts" }] });
  });

  it("reorders fields, says what is copied on conversion, and restores archived ones", async () => {
    useFields([]);
    db.tables.crm_custom_fields = [row("branch"), row("seats", { position: 1 }), row("old", { is_archived: true, position: 2 }), row("contact_branch", { module_key: "contacts", field_key: "branch" })];
    open(<CrmRecordFieldsManager />);
    expect((await screen.findByText("branch")).nextSibling).toHaveTextContent("Copied to the contact");
    expect(screen.getByText("seats").nextSibling).not.toHaveTextContent("Copied");
    fireEvent.click(screen.getByRole("button", { name: "Move branch down" }));
    await waitFor(() => expect(db.writes.map((write) => write.payload)).toEqual([{ position: 0 }, { position: 1 }]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Restore" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(db.rpcCalls).toContainEqual(["crm_restore_custom_field", { _company_id: "co", _module_key: "leads", _field_key: "old" }]));
  });

  it("explains when the database update is missing", async () => {
    db.rpc.crm_list_record_fields = () => ({ error: { code: "PGRST202", message: "missing" } });
    open(<CrmRecordFieldsManager />);
    expect(await screen.findByText(/isn’t switched on yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add field" })).toBeDisabled();
  });
});
