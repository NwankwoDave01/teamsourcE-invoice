import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrmMergeDialog } from "@/components/crm/CrmMergeDialog";
import { CrmRecordMoreMenu } from "@/components/crm/CrmRecordMoreMenu";
import CrmAccounts from "@/pages/tenant/crm/CrmAccounts";
import CrmDuplicates from "@/pages/tenant/crm/CrmDuplicates";
import type { CrmRecordField } from "@/lib/crm/customFields";
import { buildCrmCsv, collectPages } from "@/lib/crm/exportRecords";
import { applyCrmFilterQuery, validateFilterConfig, type CrmFilterConfig } from "@/lib/crm/filterEngine";
import { sanitizeSortForModule, usesCustomFields, withCustomFields } from "@/lib/crm/filterRegistry";
import { differingFields, mergeFields, suggestChoices } from "@/lib/crm/mergeRecords";

const mocks = vi.hoisted(() => ({
  canCustomize: true,
  remove: vi.fn(), merge: vi.fn(), bulk: vi.fn(), page: vi.fn(), exported: vi.fn(),
  records: new Map<string, unknown>(),
}));
const idle = vi.hoisted(() => () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }));
const branch = vi.hoisted(() => ({ id: "f1", field_key: "branch", label: "Preferred branch", field_type: "select", options: ["Lagos", "Abuja"], is_required: false, position: 0, can_edit: true }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: ["company_admin"], crmProfiles: [] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { profiles: [], canCustomize: mocks.canCustomize, canManageSettings: true } }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useTeam: () => ({ data: { members: [{ user_id: "ada", display_name: "Ada", status: "Active" }] } }), useCreateCustomer: idle }));
vi.mock("@/hooks/useCrmAssignmentTargets", () => ({ useCrmAssignmentTargets: () => ({ data: [] }) }));
vi.mock("@/hooks/useCrmCustomFields", () => { const data = { installed: true, fields: [branch] }; return { useCrmRecordFields: () => ({ data }) }; });
vi.mock("@/hooks/useCrmCustomModules", () => ({ useDeleteCrmModuleRecords: idle }));
vi.mock("@/components/crm/CrmNavigation", () => ({ CrmNavigation: () => null }));
vi.mock("@/hooks/useCrmExport", () => ({ useCrmExport: () => ({ mutate: mocks.exported, isPending: false }) }));
vi.mock("@/hooks/useCrmEnterprise", () => ({ useUpsertCrmAccountProfile: idle, useBulkUpdateCrmAccounts: () => ({ mutateAsync: mocks.bulk, isPending: false }) }));
vi.mock("@/hooks/useCrmRecordCare", () => ({
  useDeleteCrmRecords: (moduleKey: string) => ({ mutateAsync: (ids: string[]) => mocks.remove(moduleKey, ids), isPending: false }),
  useCrmDuplicates: (moduleKey: string) => ({ data: moduleKey === "leads" ? { total: 1, groups: [{ reasons: ["email", "phone"], ids: ["old", "new"], size: 2 }] } : { total: 0, groups: [] } }),
  useCrmMergeRecords: () => ({ data: mocks.records }),
  useMergeCrmRecords: () => ({ mutate: mocks.merge, isPending: false }),
}));
vi.mock("@/hooks/useCrmPagedLists", () => {
  const rows = ["Acme", "Beta"].map((name, index) => ({ id: `acc${index}`, name, email: null, phone: null, tin: null, city: null, state: null, status: "Active", classification: "Standard", industry: null, website: null, account_owner_id: null, contact_count: 2, open_deal_count: 1, won_deal_count: 0, last_activity_at: null, created_at: "2026-12-01T09:00:00Z" }));
  return {
    useCrmAccountsPage: (options: unknown) => { mocks.page(options); return { data: { rows, totalCount: 2, pageCount: 1 }, isLoading: false, isError: false }; },
    useCrmAccountViewCounts: () => ({ data: { all: 2, "open-deals": 2 } }),
    useCrmGroupCounts: () => ({ data: undefined, isLoading: false, isError: false }),
  };
});

const field = (overrides: Partial<CrmRecordField>) => ({ ...branch, ...overrides }) as CrmRecordField;
const open = (element: JSX.Element) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{element}</MemoryRouter></QueryClientProvider>);
const lead = (id: string, created: string, more: object) => ({ id, created_at: created, full_name: "Bola Ade", business_name: "Lagos Foods", email: null, phone: null, tin: null, source: "Website", status: "New", assigned_user_id: "me", follow_up_at: null, notes: null, values: {}, ...more });

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  mocks.canCustomize = true;
  mocks.remove.mockResolvedValue(1);
  mocks.bulk.mockResolvedValue(2);
  mocks.records = new Map([
    ["old", lead("old", "2026-10-01", { email: "old@example.test", values: { branch: "Lagos" } })],
    ["new", lead("new", "2026-11-01", { email: "new@example.test", phone: "0803", values: { branch: "Abuja" } })],
  ]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("filters on the company's own fields", () => {
  const definition = withCustomFields("leads", [field({}), field({ id: "f2", field_key: "staff", label: "Staff", field_type: "number", options: [] }), field({ id: "f3", field_key: "vip", label: "VIP", field_type: "boolean", options: [] })]);
  const run = (filters: CrmFilterConfig, sort?: { field: string; direction: "asc" | "desc" }) => {
    const calls: Array<[string, ...unknown[]]> = [];
    const query: Record<string, unknown> = {};
    for (const method of ["eq", "neq", "ilike", "not", "gt", "gte", "lt", "lte", "in", "is", "or", "order"]) query[method] = (...args: unknown[]) => { calls.push([method, ...args]); return query; };
    applyCrmFilterQuery(query, definition, { filters, sort });
    return calls;
  };
  const all = (...conditions: CrmFilterConfig["conditions"]): CrmFilterConfig => ({ version: 1, match: "all", conditions });

  it("matches yes/no and list values as text, and counts records without a value as “not”", () => {
    expect(run(all({ field: "cf:branch", operator: "is", value: "Lagos" }))[0]).toEqual(["or", 'cf->>branch.eq."Lagos"']);
    expect(run(all({ field: "cf:vip", operator: "is_true" }))[0]).toEqual(["or", "cf->>vip.eq.true"]);
    expect(run(all({ field: "cf:branch", operator: "is_not", value: "Lagos" }))[0]).toEqual(["or", 'cf->>branch.is.null,cf->>branch.neq."Lagos"']);
  });

  it("sorts numbers as numbers, with empty ones last", () => {
    expect(run(all(), { field: "cf:staff", direction: "desc" })[0]).toEqual(["order", "cf->staff", { ascending: false, nullsFirst: false }]);
  });

  it("only uses the wider list when one of those fields is involved, and forgets removed fields", () => {
    expect(usesCustomFields(all({ field: "status", operator: "is", value: "New" }), { field: "created_at", direction: "desc" })).toBe(false);
    expect(usesCustomFields({ ...all(), groups: [{ match: "any", conditions: [{ field: "cf:branch", operator: "is_empty" }] }] })).toBe(true);
    expect(validateFilterConfig(all({ field: "cf:gone", operator: "is", value: "x" }), definition.fields).valid).toBe(false);
    expect(sanitizeSortForModule("leads", { field: "cf:gone", direction: "asc" }, definition)).toEqual(definition.defaultSort);
  });
});

describe("export", () => {
  it("reads every page, even when the server returns fewer rows than asked, and skips repeats", async () => {
    const everything = Array.from({ length: 1205 }, (_, index) => ({ id: String(index) }));
    const load = vi.fn(async (from: number) => ({ rows: from === 500 ? [everything[499], ...everything.slice(501, 1000)] : everything.slice(from, from + 500), total: from === 0 ? 1205 : null }));
    const rows = await collectPages(load);
    expect(load.mock.calls.map(([from]) => from)).toEqual([0, 500, 1000]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(rows).toHaveLength(1204);
  });

  it("stops instead of saving part of the list when a page fails", async () => {
    await expect(collectPages(async (from) => { if (from) throw new Error("Lost connection"); return { rows: [{ id: "1" }], total: 5 }; })).rejects.toThrow("Lost connection");
  });

  it("writes names instead of ids and adds the company's own fields", () => {
    const csv = buildCrmCsv("leads", [{ ...lead("l1", "2026-10-01", {}), score: 5, cf: { branch: "Abuja" } } as never], { user: () => "Ada", pipeline: () => "", stage: () => "" }, [field({})]);
    const [heading, row] = csv.split(/\r?\n/);
    expect(heading).toMatch(/Owner.*Preferred branch$/);
    expect(row).toMatch(/Ada.*Abuja$/);
  });
});

describe("merging", () => {
  it("fills gaps in the kept record from the copies", () => {
    const records = [...mocks.records.values()] as Parameters<typeof suggestChoices>[0];
    const fields = mergeFields("leads", [field({})]);
    expect(differingFields(records, fields).map((item) => item.key)).toEqual(["email", "phone", "cf:branch"]);
    expect(suggestChoices(records, fields, "old")).toEqual({ email: "old", phone: "new", "cf:branch": "old" });
    expect(suggestChoices(records, fields, "new")).toEqual({ email: "new", phone: "new", "cf:branch": "new" });
  });

  it("sends the kept record and the chosen answers", () => {
    open(<CrmMergeDialog moduleKey="leads" ids={["old", "new"]} ownerName={() => "Me"} onClose={vi.fn()} onMerged={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Preferred branch: Abuja" }));
    fireEvent.click(screen.getByRole("button", { name: "Merge 2 leads" }));
    expect(mocks.merge.mock.calls[0][0]).toEqual({ keepId: "old", mergeIds: ["new"], choices: { email: "old", phone: "new", "cf:branch": "new" } });
  });

  it("starts again when another record is kept", () => {
    open(<CrmMergeDialog moduleKey="leads" ids={["old", "new"]} ownerName={() => "Me"} onClose={vi.fn()} onMerged={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: /^Keep Lagos Foods, created Nov/ }));
    fireEvent.click(screen.getByRole("button", { name: "Merge 2 leads" }));
    expect(mocks.merge.mock.calls[0][0]).toEqual({ keepId: "new", mergeIds: ["old"], choices: { email: "new", phone: "new", "cf:branch": "new" } });
  });

  it("lists duplicates with the reason, for administrators only", () => {
    open(<CrmDuplicates />);
    expect(screen.getByText("Same email and phone")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Contacts/ }));
    expect(screen.getByRole("heading", { name: "No duplicate contacts found" })).toBeInTheDocument();
    cleanup();
    mocks.canCustomize = false;
    open(<CrmDuplicates />);
    expect(screen.queryByRole("button", { name: "Review and merge" })).not.toBeInTheDocument();
  });
});

describe("deleting from a record page", () => {
  const page = () => open(<Routes><Route path="/" element={<CrmRecordMoreMenu moduleKey="contacts" id="c1" name="Bola Ade" />} /><Route path="/app/crm/contacts" element={<p>Contacts list</p>} /></Routes>);
  const askToDelete = async () => {
    fireEvent.keyDown(screen.getByRole("button", { name: "More" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByText(/Deals stay, without this contact/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  };

  it("asks first, then returns to the list", async () => {
    page();
    await askToDelete();
    expect(await screen.findByText("Contacts list")).toBeInTheDocument();
    expect(mocks.remove).toHaveBeenCalledWith("contacts", ["c1"]);
  });

  it("stays on the page when the record can't be deleted", async () => {
    mocks.remove.mockRejectedValue(new Error("This contact came from a converted lead"));
    page();
    await askToDelete();
    await waitFor(() => expect(mocks.remove).toHaveBeenCalled());
    expect(screen.queryByText("Contacts list")).not.toBeInTheDocument();
  });

  it("is hidden from people who may not delete", () => {
    mocks.canCustomize = false;
    page();
    expect(screen.queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });
});

describe("accounts list", () => {
  const lastPage = () => mocks.page.mock.lastCall?.[0] as { filters: CrmFilterConfig };

  it("applies a ready-made view and exports exactly that list", async () => {
    open(<CrmAccounts />);
    fireEvent.click(screen.getByRole("button", { name: /^With open deals/ }));
    expect(lastPage().filters.conditions).toMatchObject([{ field: "open_deal_count", operator: "gt", value: 0 }]);
    fireEvent.keyDown(screen.getByRole("button", { name: "More list actions" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export this list" }));
    expect(mocks.exported).toHaveBeenCalledWith({ moduleKey: "accounts", search: "", filters: lastPage().filters, sort: { field: "name", direction: "asc" } });
  });

  it("changes one sales detail on the selected accounts and nothing else", async () => {
    open(<CrmAccounts />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select up to 50 accounts on this page" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Bulk account classification" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Enterprise" }));
    fireEvent.click(await screen.findByRole("button", { name: "Update classification" }));
    await waitFor(() => expect(mocks.bulk).toHaveBeenCalledWith({ ids: ["acc0", "acc1"], change: { classification: "Enterprise" } }));
  });
});
