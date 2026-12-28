import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CrmDealDetails from "@/pages/tenant/crm/CrmDealDetails";
import { CrmAccountProfileDialog } from "@/components/crm/CrmAccountProfileDialog";

const mocks = vi.hoisted(() => ({ roles: ["company_admin"] as string[], move: vi.fn(), done: vi.fn(), saveProfile: vi.fn(), requirements: [] as unknown[] }));
const idle = vi.hoisted(() => () => ({ mutateAsync: vi.fn(), isPending: false }));
const stage = vi.hoisted(() => (id: string, name: string, extra = {}) => ({ id, name, pipeline_id: "p", probability: 50, is_won: false, is_lost: false, is_active: true, ...extra }));
const stages = vi.hoisted(() => () => [stage("s1", "Qualify"), stage("s2", "Proposal"), stage("s3", "Negotiate"), stage("won", "Won", { is_won: true }), stage("lost", "Lost", { is_lost: true })]);

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: mocks.roles, crmProfiles: [] }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { profiles: [] } }) }));
vi.mock("@/hooks/useCrmAssignmentTargets", () => ({ useCrmAssignmentTargets: () => ({ data: [] }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useTeam: () => ({ data: { members: [] } }) }));
vi.mock("@/hooks/useCrm", () => ({ useCreateCrmActivity: idle, useUpdateCrmActivity: () => ({ mutateAsync: mocks.done, isPending: false }) }));
vi.mock("@/hooks/useCrmRecordDetails", () => ({
  useCrmDealDetail: () => ({ data: { id: "d1", title: "Office refit", pipeline_id: "p", stage_id: "s2", account_id: "a1", account_name: "Lagos Foods", contact_id: null, owner_id: "someone", amount: 5000, currency: "NGN", expected_close_date: null, description: null, created_at: "2026-12-01T09:00:00Z" } }),
  useCrmDealTimeline: () => ({ data: [
    { event_id: "e1", event_type: "stage_change", from_stage_id: "s1", to_stage_id: "s2", change_reason: null, occurred_at: "2026-12-02T09:00:00Z" },
    { event_id: "e2", event_type: "activity", subject: "Intro call", activity_type: "Call", details: null, due_at: null, completed_at: null, occurred_at: "2026-12-03T09:00:00Z" },
  ] }),
  useCrmDealNextAction: () => ({ data: { id: "act", subject: "Send quote", activity_type: "Email", due_at: "2020-01-01T09:00:00Z" } }),
}));
vi.mock("@/hooks/useCrmDeals", () => ({
  useCrmPipelineStages: () => ({ data: stages() }), useCrmPipelines: () => ({ data: [{ id: "p", name: "Sales" }] }),
  useCrmPipelineStageRequirements: () => ({ data: mocks.requirements }), useMoveCrmDealStage: () => ({ mutateAsync: mocks.move, isPending: false }), useUpdateCrmDeal: idle,
}));
vi.mock("@/hooks/useCrmEnterprise", () => ({ useCrmNotes: () => ({ data: { rows: [{ id: "n1" }] } }), useCrmAttachments: () => ({ data: { rows: [] } }), useUpsertCrmAccountProfile: () => ({ mutateAsync: mocks.saveProfile, isPending: false }) }));
vi.mock("@/components/crm/CrmApprovalPanel", () => ({ CrmApprovalPanel: () => null }));
vi.mock("@/components/crm/CrmNotesPanel", () => ({ CrmNotesPanel: () => null }));
vi.mock("@/components/crm/CrmAttachmentsPanel", () => ({ CrmAttachmentsPanel: () => null }));

const open = () => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/deals/d1"]}><Routes><Route path="/deals/:id" element={<CrmDealDetails />} /></Routes></MemoryRouter></QueryClientProvider>,
);
const bar = () => within(screen.getByRole("list", { name: "Deal stage" }));

beforeEach(() => { mocks.roles = ["company_admin"]; mocks.requirements = []; mocks.move.mockResolvedValue({}); mocks.done.mockResolvedValue({}); mocks.saveProfile.mockResolvedValue({}); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("deal page", () => {
  it("marks the current stage and moves straight to a stage without rules", async () => {
    open();
    expect(bar().getAllByRole("listitem").find((item) => item.getAttribute("aria-current") === "step")).toHaveTextContent("Proposal");
    fireEvent.click(bar().getByRole("button", { name: "Move to Negotiate" }));
    await waitFor(() => expect(mocks.move).toHaveBeenCalledWith({ dealId: "d1", stageId: "s3" }));
  });

  it("asks for the checklist before moving to a stage with rules", async () => {
    mocks.requirements = [{ stage_id: "s3", required_fields: [], checklist_items: [{ key: "quote", label: "Quote approved" }] }];
    open();
    fireEvent.click(bar().getByRole("button", { name: "Move to Negotiate" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Quote approved");
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it("asks for a reason before marking a deal lost", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Mark as Lost" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it("shows stages and activities without controls to someone who can't manage the deal", () => {
    mocks.roles = ["staff_user"];
    open();
    expect(bar().queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Move this deal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit deal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark done" })).not.toBeInTheDocument();
  });

  it("combines activities and stage changes, with the next activity ready to complete", async () => {
    open();
    const timeline = screen.getByRole("list", { name: "Record timeline" });
    expect(timeline).toHaveTextContent("Intro call");
    expect(timeline).toHaveTextContent("Moved from Qualify to Proposal");
    expect(screen.queryByRole("tab", { name: "Emails" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Notes 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(mocks.done).toHaveBeenCalledWith({ id: "act", completed_at: expect.any(String) }));
  });
});

describe("deal page buttons", () => {
  it("moves on to the next stage in one press", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Move to Negotiate" , description: "" }));
    await waitFor(() => expect(mocks.move).toHaveBeenCalledWith({ dealId: "d1", stageId: "s3" }));
  });
});

describe("account CRM details", () => {
  it("keeps the saved classification when only the industry changes", async () => {
    render(<CrmAccountProfileDialog accountId="a1" profile={{ industry: "Retail", website: "lagosfoods.test", classification: "Enterprise" } as never} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Industry"), { target: { value: "Food" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.saveProfile).toHaveBeenCalledWith({ customer_id: "a1", industry: "Food", website: "lagosfoods.test", classification: "Enterprise" }));
  });
});
