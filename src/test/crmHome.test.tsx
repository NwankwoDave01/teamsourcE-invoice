import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CrmDashboard from "@/pages/tenant/crm/CrmDashboard";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";

const kpis = { new_leads: 3, prev_new_leads: 1, open_deals_count: 2, open_deals_value: 1234567890, prev_open_deals_value: null, won_deals_count: 0, won_deals_value: 0, prev_won_deals_value: 0, activities_due: 4, prev_activities_due: null, overdue_activities: 1, total_contacts: 5, total_accounts: 6 };
const mocks = vi.hoisted(() => ({ summary: {} as Record<string, unknown>, fallback: {} as Record<string, unknown>, done: vi.fn() }));
const idle = vi.hoisted(() => () => ({ mutateAsync: vi.fn(), isPending: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me", display_name: "Bola Ade" }, companyId: "co", roles: ["company_admin"], crmProfiles: [] }) }));
vi.mock("@/hooks/useCrmCustomModules", () => ({ useCrmCustomModules: () => ({ modules: [], visibleModules: [] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { profiles: [] } }) }));
vi.mock("@/hooks/useCrmMetrics", () => ({ useCrmDashboardMetrics: () => ({ refetch: vi.fn(), ...mocks.fallback }) }));
vi.mock("@/hooks/useCrmEnterprise", () => ({
  useCrmDashboardSummary: () => ({ refetch: vi.fn(), ...mocks.summary }),
  useCrmNotes: () => ({ data: { rows: [], migrationPending: true } }), useCreateCrmNote: idle, useUpdateCrmNote: idle, useDeleteCrmNote: idle,
}));
vi.mock("@/hooks/useCrmNextActivity", () => ({ useMyCrmActivities: () => ({ data: [{ id: "a1", subject: "Call back", activity_type: "Call", due_at: "2020-01-01T09:00:00Z", lead_id: "l1", lead_business_name: "Lagos Foods" }] }) }));
vi.mock("@/hooks/useCrm", () => ({ useUpdateCrmActivity: () => ({ mutateAsync: mocks.done, isPending: false }) }));
vi.mock("@/components/crm/CrmApprovalPanel", () => ({ CrmApprovalPanel: () => null }));

const open = () => render(<MemoryRouter><CrmDashboard /></MemoryRouter>);
beforeEach(() => {
  mocks.summary = { data: { data: { kpis, pipeline_stages: [], deal_trend: [], recent_records: [], my_activities: [] }, migrationPending: false } };
  mocks.fallback = { data: { openLeadsCount: 7, dueFollowupsCount: 1, convertedLeadsCount: 2, statusCounts: {}, upcomingActivities: [] } };
  mocks.done.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("CRM home", () => {
  it("lets people finish their own activities", async () => {
    open();
    expect(screen.getByText(/Overdue/, { selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lagos Foods" })).toHaveAttribute("href", "/app/crm/leads/l1");
    fireEvent.click(screen.getByRole("button", { name: "Mark done: Call back" }));
    await waitFor(() => expect(mocks.done).toHaveBeenCalledWith({ id: "a1", completed_at: expect.any(String) }));
  });

  it("shows full amounts and leaves out the trend chart until there is data", () => {
    open();
    expect(within(screen.getByRole("region", { name: "CRM figures" })).getByText(/1,234,567,890/)).toBeInTheDocument();
    expect(screen.queryByText("Deal trend")).not.toBeInTheDocument();
  });

  it("says when figures failed instead of showing zeros", () => {
    mocks.summary = { data: undefined, isError: true };
    mocks.fallback = { data: undefined, isError: true };
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load CRM figures");
    expect(screen.queryByRole("region", { name: "CRM figures" })).not.toBeInTheDocument();
  });

  it("shows the lead figures it does have, without developer wording", () => {
    mocks.summary = { data: { data: null, migrationPending: true } };
    const { container } = open();
    expect(screen.getByText("Open leads")).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/migration|phase/i);
    render(<CrmNotesPanel link={{ leadId: "l1" }} />);
    expect(screen.getByText("Notes aren’t available yet. Ask your administrator.")).toBeInTheDocument();
  });
});
