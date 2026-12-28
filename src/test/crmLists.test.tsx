import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CrmLeads from "@/pages/tenant/crm/CrmLeads";
import { dragCard } from "./dragCard";
import { getActivityMarker } from "@/lib/crm/activityMarker";
import type { CrmFilterConfig } from "@/lib/crm/filterEngine";

const lead = {
  id: "l1", company_id: "co", full_name: "Bola Ade", business_name: "Lagos Foods", email: "bola@example.test", phone: null, tin: null,
  source: "Website", status: "New", assigned_user_id: "me", notes: null, follow_up_at: null, created_at: "2026-12-01T09:00:00Z",
  has_open_activity: false, has_overdue_activity: false, overdue_activity_count: 0, open_activity_count: 0, next_activity_due_at: null,
};
const mocks = vi.hoisted(() => ({
  roles: ["company_admin"] as string[],
  rows: [] as unknown[],
  page: vi.fn(),
  updateActivity: vi.fn(),
  move: vi.fn(),
  step: { state: "none", label: "Nothing planned" } as Record<string, unknown>,
  next: { id: "a1", subject: "Send quote", activity_type: "Email", due_at: "2099-01-01T09:00:00Z" } as unknown,
}));
const idle = vi.hoisted(() => () => ({ mutateAsync: vi.fn(), isPending: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: mocks.roles, crmProfiles: [] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { profiles: [] } }) }));
vi.mock("@/hooks/useCrmAssignmentTargets", () => ({ useCrmAssignmentTargets: () => ({ data: mocks.roles.includes("company_admin") ? [{ user_id: "me", display_name: "Me" }] : [] }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useTeam: () => ({ data: { members: [] } }) }));
vi.mock("@/hooks/useCrm", () => ({ useConvertCrmLead: idle, useCreateCrmLead: idle, useUpdateCrmLead: idle, useUpdateCrmActivity: () => ({ mutateAsync: mocks.updateActivity, isPending: false }) }));
vi.mock("@/hooks/useCrmBulkActions", () => ({ useBulkUpdateCrmLeads: () => ({ mutateAsync: mocks.move, isPending: false }) }));
vi.mock("@/hooks/useCrmPagedLists", () => ({
  useCrmLeadsPage: (options: { group?: { column: string; value: string | null } }) => {
    mocks.page(options);
    const rows = options.group ? (mocks.rows as Array<Record<string, unknown>>).filter((row) => row[options.group!.column] === options.group!.value) : mocks.rows;
    return { data: { rows, totalCount: rows.length, pageCount: 1 }, isLoading: false, isError: false };
  },
  useCrmGroupCounts: () => ({ data: { total: 5, counts: { New: 3, Contacted: 2 } }, isLoading: false, isError: false }),
}));
vi.mock("@/hooks/useCrmListPanels", () => ({
  useCrmRowNextSteps: () => () => mocks.step,
  useLongestWaitingLead: () => ({ data: null }),
}));
vi.mock("@/hooks/useCrmRecordDetails", () => ({
  useCrmLeadNextAction: () => ({ data: mocks.next }), useCrmLeadTimeline: () => ({ data: [] }), useCrmDealNextAction: vi.fn(), useCrmDealTimeline: vi.fn(),
}));
vi.mock("@/hooks/useCrmEnterprise", () => ({ useCrmFacetCounts: () => ({ data: { data: { system_views: { mine: 4, overdue_activity: 2 }, facets: { status: { New: 3, Contacted: 2, Unqualified: 1 } } } } }) }));
vi.mock("@/hooks/useCrmSavedViews", () => ({
  useCrmSavedViews: () => ({ data: [{ id: "v1", name: "Hot leads", visibility: "personal", created_by: "me", columns: ["full_name"], sort: { field: "created_at", direction: "desc" }, filters: { version: 1, match: "all", conditions: [{ field: "status", operator: "is", value: "Qualified" }] } }] }),
  useCreateCrmSavedView: idle, useUpdateCrmSavedView: idle, useDeleteCrmSavedView: idle,
}));
vi.mock("@/hooks/useCrmSavedViewPreferences", () => ({ useCrmSavedViewFavorites: () => ({ data: [] }), useSetCrmSavedViewFavorite: idle }));
vi.mock("@/components/crm/CrmLeadFormDialog", () => ({ CrmLeadFormDialog: () => null }));
vi.mock("@/components/crm/LeadConversionDialog", () => ({ LeadConversionDialog: () => null }));

const open = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CrmLeads /></MemoryRouter></QueryClientProvider>);
const appliedFilters = () => (mocks.page.mock.lastCall?.[0] as { filters: CrmFilterConfig }).filters.conditions;

beforeEach(() => { localStorage.clear(); mocks.roles = ["company_admin"]; mocks.rows = [lead]; mocks.step = { state: "none", label: "Nothing planned" }; mocks.updateActivity.mockResolvedValue({}); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("CRM list views", () => {
  const all = () => screen.getByRole("button", { name: /^All/ });

  it("applies a built-in view from its tab and goes back to all of them", () => {
    open();
    expect(all()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /^Mine/ }));
    expect(appliedFilters()).toMatchObject([{ field: "assigned_user_id", value: "me" }]);
    expect(screen.getByRole("button", { name: /^Mine/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Filters 1 active/ })).toBeInTheDocument();
    fireEvent.click(all());
    expect(appliedFilters()).toEqual([]);
    expect(all()).toHaveAttribute("aria-pressed", "true");
  });

  it("shows just the leads behind a tile on the panel, and all of them again on a second press", () => {
    open();
    const panel = within(screen.getByRole("region", { name: "At a glance" }));
    fireEvent.click(panel.getByRole("button", { name: /^Contacted/ }));
    expect(appliedFilters()).toMatchObject([{ field: "status", operator: "is", value: "Contacted" }]);
    expect(panel.getByRole("button", { name: /^Contacted/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(panel.getByRole("button", { name: /^Contacted/ }));
    expect(appliedFilters()).toEqual([]);
    fireEvent.click(panel.getByRole("button", { name: "Show late follow-ups" }));
    expect(screen.getByRole("button", { name: /^Late/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("marks the named next step done from its row, and offers to plan one when there is none", async () => {
    open();
    expect(screen.getByRole("link", { name: "Plan a next step for Lagos Foods" })).toHaveAttribute("href", "/app/crm/activities?lead=l1");
    cleanup();
    mocks.step = { state: "late", label: "2 days late", id: "a7", subject: "Call back" };
    open();
    fireEvent.click(screen.getByRole("button", { name: "Mark Call back as done for Lagos Foods" }));
    await waitFor(() => expect(mocks.updateActivity).toHaveBeenCalledWith({ id: "a7", completed_at: expect.any(String) }));
  });

  it("opens saved views from the Views menu", async () => {
    open();
    fireEvent.keyDown(screen.getByRole("button", { name: "Views" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Hot leads" }));
    expect(appliedFilters()).toMatchObject([{ field: "status", value: "Qualified" }]);
    expect(await screen.findByRole("button", { name: "Hot leads" })).toBeInTheDocument();
  });

  it("does not call a filtered list empty", () => {
    mocks.rows = [];
    open();
    expect(screen.getByRole("heading", { name: "No leads yet" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Mine/ }));
    expect(screen.getByRole("heading", { name: "No leads match this view" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByRole("heading", { name: "No leads yet" })).toBeInTheDocument();
  });
});

describe("view switcher", () => {
  const choose = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  // The click that ends a drag is ignored for a moment; let that pass before the next test.
  afterEach(() => new Promise((resolve) => { setTimeout(resolve, 60); }));

  it("remembers the chosen view", () => {
    open();
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute("aria-pressed", "true");
    choose("Table view");
    expect(screen.getByRole("table", { name: "Leads table" })).toBeInTheDocument();
    cleanup();
    open();
    expect(screen.getByRole("button", { name: "Table view" })).toHaveAttribute("aria-pressed", "true");
  });

  it("sorts from a column heading and turns around on the second click", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /^Came from/ }));
    expect(mocks.page.mock.lastCall?.[0]).toMatchObject({ sort: { field: "source", direction: "asc" } });
    expect(screen.getByRole("columnheader", { name: /^Came from/ })).toHaveAttribute("aria-sort", "ascending");
    fireEvent.click(screen.getByRole("button", { name: /^Came from/ }));
    expect(mocks.page.mock.lastCall?.[0]).toMatchObject({ sort: { field: "source", direction: "desc" } });
  });

  const column = (name: string) => screen.getByRole("region", { name: `Stage: ${name}` });
  const cards = (name: string) => within(column(name)).queryAllByRole("link").map((link) => link.textContent);

  it("moves a card to another column at once and saves only the stage", async () => {
    let finish = (_value: unknown) => {};
    mocks.move.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    open();
    choose("Board view");
    dragCard(within(column("New")).getByText("Lagos Foods"), column("Contacted"));
    expect(cards("New")).toEqual([]);
    expect(cards("Contacted")).toEqual(["Lagos Foods"]);
    expect(mocks.move).toHaveBeenCalledWith({ leadIds: ["l1"], status: "Contacted", updateAssignee: false, assignedUserId: null });
    await act(async () => finish({}));
  });

  it("puts the card back when the move can't be saved", async () => {
    mocks.move.mockRejectedValue(new Error("No access"));
    open();
    choose("Board view");
    dragCard(within(column("New")).getByText("Lagos Foods"), column("Contacted"));
    await waitFor(() => expect(cards("New")).toEqual(["Lagos Foods"]));
    expect(cards("Contacted")).toEqual([]);
  });

  it("never lets a card be dropped on Customers, which has its own steps", () => {
    open();
    choose("Board view");
    dragCard(screen.getByText("Lagos Foods"), column("Customers"));
    expect(mocks.move).not.toHaveBeenCalled();
    expect(cards("New")).toEqual(["Lagos Foods"]);
  });

  it("opens the list behind a chart bar", () => {
    open();
    choose("Chart view");
    fireEvent.click(screen.getByRole("button", { name: /^New.*Show them$/ }));
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute("aria-pressed", "true");
    expect(appliedFilters()).toMatchObject([{ field: "status", operator: "is", value: "New" }]);
  });

  it("shows the first record beside the list in split view", () => {
    open();
    choose("Split view");
    expect(screen.getByRole("link", { name: "Open full record" })).toHaveAttribute("href", "/app/crm/leads/l1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("record preview", () => {
  it("opens from the row, marks the next activity done and closes", async () => {
    open();
    fireEvent.click(screen.getByText("Website"));
    const preview = await screen.findByRole("dialog", { name: "Lagos Foods" });
    expect(within(preview).getByRole("link", { name: "Open full record" })).toHaveAttribute("href", "/app/crm/leads/l1");
    fireEvent.click(within(preview).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(mocks.updateActivity).toHaveBeenCalledWith({ id: "a1", completed_at: expect.any(String) }));
    fireEvent.click(within(preview).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("stays closed when a control in the row is used", () => {
    open();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Lagos Foods" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("offers no actions on someone else's lead to staff", async () => {
    mocks.roles = ["staff_user"];
    mocks.rows = [{ ...lead, assigned_user_id: "other" }];
    open();
    fireEvent.click(screen.getByText("Website"));
    const preview = await screen.findByRole("dialog", { name: "Lagos Foods" });
    for (const name of ["Edit", "Make a customer", "Mark done"]) expect(within(preview).queryByRole("button", { name })).not.toBeInTheDocument();
  });
});

describe("activity marker", () => {
  const now = new Date(2026, 11, 25, 10, 0);
  const none = { has_open_activity: false, has_overdue_activity: false, overdue_activity_count: 0, next_activity_due_at: null };
  it.each([
    ["nothing planned", none, "none", "Nothing planned"],
    ["open without a date", { ...none, has_open_activity: true }, "undated", "No due date"],
    ["later today", { ...none, has_open_activity: true, next_activity_due_at: new Date(2026, 11, 25, 15, 30).toISOString() }, "today", "Today, 3:30 pm"],
    ["another day", { ...none, has_open_activity: true, next_activity_due_at: new Date(2027, 0, 4, 9).toISOString() }, "scheduled", "Mon 4 Jan"],
    ["overdue before anything upcoming", { ...none, has_open_activity: true, has_overdue_activity: true, overdue_activity_count: 2, next_activity_due_at: new Date(2026, 11, 26).toISOString() }, "overdue", "2 late"],
  ])("shows %s", (_name, summary, state, label) => {
    expect(getActivityMarker(summary, now)).toEqual({ state, label });
  });
});
