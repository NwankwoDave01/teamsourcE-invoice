import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CrmActivities from "@/pages/tenant/crm/CrmActivities";
import { applyCrmFilterQuery, type CrmFilterConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { dueWords } from "@/lib/crm/when";

const HOUR = 3_600_000;
const mocks = vi.hoisted(() => ({ page: vi.fn(), calendar: vi.fn(), update: vi.fn(), rows: [] as unknown[] }));
const idle = vi.hoisted(() => () => ({ mutateAsync: vi.fn(), isPending: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: ["company_admin"], crmProfiles: [] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { profiles: [] } }) }));
vi.mock("@/hooks/useCrmAssignmentTargets", () => ({ useCrmAssignmentTargets: () => ({ data: [] }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useTeam: () => ({ data: { members: [] } }) }));
vi.mock("@/hooks/useCrm", () => ({ useCreateCrmActivity: idle, useUpdateCrmActivity: () => ({ mutateAsync: mocks.update, isPending: false }) }));
vi.mock("@/hooks/useCrmBulkActions", () => ({ useBulkUpdateCrmActivities: idle }));
vi.mock("@/hooks/useCrmPagedLists", () => ({
  useCrmActivitiesPage: (options: unknown) => { mocks.page(options); return { data: { rows: mocks.rows, totalCount: mocks.rows.length, pageCount: 1 }, isLoading: false, isError: false }; },
  useCrmActivityCalendar: (options: unknown) => { mocks.calendar(options); return { data: { rows: mocks.rows, totalCount: mocks.rows.length } }; },
}));
vi.mock("@/hooks/useCrmListPanels", () => ({ useActivitiesDue: () => ({ data: { late: 1, today: 0 } }) }));
vi.mock("@/hooks/useCrmEnterprise", () => ({ useCrmFacetCounts: () => ({ data: undefined }) }));
vi.mock("@/hooks/useCrmSavedViews", () => ({ useCrmSavedViews: () => ({ data: [] }), useCreateCrmSavedView: idle, useUpdateCrmSavedView: idle, useDeleteCrmSavedView: idle }));
vi.mock("@/hooks/useCrmSavedViewPreferences", () => ({ useCrmSavedViewFavorites: () => ({ data: [] }), useSetCrmSavedViewFavorite: idle }));
vi.mock("@/components/crm/CrmActivityFormDialog", () => ({ CrmActivityFormDialog: () => null }));

const activity = (id: string, subject: string, hours: number) => ({
  id, subject, activity_type: "Call", company_id: "co", assigned_user_id: "me", created_by: "me", lead_id: "l1", lead_name: "Bola Ade", lead_business_name: "Lagos Foods",
  details: null, priority: "normal", completed_at: null, due_at: new Date(Date.now() + hours * HOUR).toISOString(), created_at: "2026-12-01T09:00:00Z",
});
const open = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CrmActivities /></MemoryRouter></QueryClientProvider>);
const filters = () => (mocks.page.mock.lastCall?.[0] as { filters: CrmFilterConfig }).filters.conditions;

beforeEach(() => { localStorage.clear(); mocks.rows = [activity("a1", "Send quote", -50), activity("a2", "Site visit", 100)]; mocks.update.mockResolvedValue({}); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("activities page", () => {
  it("opens on what is still to do, late ones first under their own heading", () => {
    open();
    expect(mocks.page.mock.lastCall?.[0]).toMatchObject({ sort: { field: "due_at", direction: "asc" }, enabled: true });
    expect(filters()).toMatchObject([{ field: "completed_at", operator: "is_empty" }]);
    const list = within(screen.getByRole("region", { name: "Activity list" }));
    expect(list.getByText("Late")).toBeInTheDocument();
    expect(list.getByText("Later")).toBeInTheDocument();
  });

  it("marks the right one done", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Mark Site visit done" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ id: "a2", completed_at: expect.any(String) }));
  });

  it("shows finished activities on the calendar as before, and returns to the to-do list", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Calendar view" }));
    expect((mocks.calendar.mock.lastCall?.[0] as { filters: CrmFilterConfig }).filters.conditions).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(filters()).toMatchObject([{ field: "completed_at", operator: "is_empty" }]);
  });

  it("shows only late ones from the panel", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "and 1 late" }));
    expect(filters()).toMatchObject([{ field: "due_at", operator: "is_overdue" }]);
  });
});

describe("finished activities", () => {
  it("asks the database for rows that have a completion date", () => {
    const query = new Proxy({} as Record<string, unknown>, { get: (_target, name) => (...args: unknown[]) => { calls.push([name, ...args]); return query; } });
    const calls: unknown[] = [];
    const done = CRM_MODULE_REGISTRY.activities.standardViews.find((view) => view.id === "std:activities:done")!;
    applyCrmFilterQuery(query as never, CRM_MODULE_REGISTRY.activities, { filters: done.buildFilters(null) });
    expect(JSON.stringify(calls)).toMatch(/completed_at.*(not|null)/);
  });
});

describe("due words", () => {
  const now = new Date(2026, 11, 28, 12);
  it.each([
    [new Date(2026, 11, 26, 9), "late", "2 days late"],
    [new Date(2026, 11, 28, 9), "late", "Late today"],
    [new Date(2026, 11, 28, 14), "today", "Today, 2:00 pm"],
    [new Date(2026, 11, 29, 9, 30), "later", "Tomorrow, 9:30 am"],
    [new Date(2027, 0, 1, 9), "later", "Fri 1 Jan"],
  ])("says %s as %s", (date, state, label) => {
    expect(dueWords(date.toISOString(), now)).toEqual({ state, label });
  });
});
