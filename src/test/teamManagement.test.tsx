import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Team from "@/pages/tenant/Team";
import { TenantSidebar } from "@/components/shell/TenantSidebar";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { SidebarProvider } from "@/components/ui/sidebar";
import { parseTeam, tenantRoles } from "@/lib/tenantAdmin";
import { useInviteTeamMember } from "@/hooks/useCompanyData";

const mocks = vi.hoisted(() => ({ work: { leads: [], contacts: [], deals: [], activities: [] } as Record<string, string[]>, handOver: vi.fn(), setCrm: vi.fn(), crm: {} as Record<string, string[]>, invoke: vi.fn(), roles: ["company_admin"], refreshMembership: vi.fn(), canManagePipelines: false }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "admin-a" }, companyId: "company-a", roles: mocks.roles, isSuperAdmin: false, refreshMembership: mocks.refreshMembership }) }));
vi.mock("@/hooks/useCrmCustomModules", () => ({ useCrmCustomModules: () => ({ modules: [], visibleModules: [] }) }));
vi.mock("@/hooks/useTeamWork", () => ({ useMemberWork: () => ({ data: mocks.work, isLoading: false, isError: false }), useHandOverWork: () => ({ mutateAsync: mocks.handOver, isPending: false }), useTeamCrmAccess: () => ({ data: mocks.crm, isLoading: false }), useSetCrmLevel: () => ({ mutateAsync: mocks.setCrm, isPending: false }) }));
vi.mock("@/hooks/useCrmAccess", () => ({ useCrmAccess: () => ({ data: { canManagePipelines: mocks.canManagePipelines } }) }));
const member = { id: "member-a", user_id: "user-a", status: "Active", last_active_at: null, created_at: "2026-10-01", email: "member@example.test", display_name: "Member A", role: "staff_user" };
const invitation = { id: "invite-a", email: "invitee@example.test", role: "finance_officer", status: "pending", created_at: "2026-10-20", expires_at: "2026-10-28" };
let client: QueryClient;
function openTeam() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><Team /></QueryClientProvider>);
}
function openSidebar() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/app/team"]}><SidebarProvider><TenantSidebar /></SidebarProvider></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.roles = ["company_admin"];
  mocks.canManagePipelines = false;
  mocks.invoke.mockReset();
  mocks.handOver.mockReset();
  mocks.setCrm.mockReset();
  mocks.crm = { "user-a": [] };
  mocks.work = { leads: [], contacts: [], deals: [], activities: [] };
  mocks.refreshMembership.mockReset();
  mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === "list" ? { ok: true, members: [member], invitations: [invitation] } : { ok: true }, error: null }));
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); client?.clear(); });
describe("tenant team management", () => {
  it("uses the authenticated company for list and invitation", async () => {
    openTeam();
    await screen.findByText("member@example.test");
    expect(mocks.invoke).toHaveBeenCalledWith("tenant-admin", { body: { action: "list", company_id: "company-a" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite someone" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.test" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "New teammate" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("tenant-admin", { body: { action: "invite", company_id: "company-a", email: "new@example.test", display_name: "New teammate", role: "staff_user" } }));
    await waitFor(() => expect(mocks.invoke.mock.calls.filter(([, { body }]) => body.action === "list")).toHaveLength(2));
  });
  it("does not list or expose team mutations to staff", () => {
    mocks.roles = ["staff_user"]; openTeam();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Invite someone" })).not.toBeInTheDocument();
  });
  it("shows Team navigation to company admins and hides it from staff", () => {
    openSidebar();
    expect(screen.getByRole("link", { name: "Team" })).toHaveAttribute("href", "/app/team");
    cleanup();

    mocks.roles = ["staff_user"];
    openSidebar();
    expect(screen.queryByRole("link", { name: "Team" })).not.toBeInTheDocument();
  });
  it("shows Pipelines navigation to a CRM pipeline manager without a Company Admin role", async () => {
    mocks.roles = ["staff_user"];
    mocks.canManagePipelines = true;
    render(<MemoryRouter><CrmNavigation /></MemoryRouter>);
    fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Pipelines" })).toHaveAttribute("href", "/app/crm/pipelines");
  });
  it("offers exactly the three supported tenant roles, never super_admin", () => {
    expect([...tenantRoles]).toEqual(["company_admin", "finance_officer", "staff_user"]);
  });
  it("changes an existing member role through set_role with the active company", async () => {
    openTeam(); await screen.findByText("member@example.test");
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Role for Member A" }), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /^Finance Officer/ }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("tenant-admin", { body: { action: "set_role", company_id: "company-a", user_id: "user-a", role: "finance_officer" } }));
  });
  const askToRemove = async () => {
    openTeam(); await screen.findByText("member@example.test");
    fireEvent.keyDown(screen.getByRole("button", { name: "More for Member A" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove from team" }));
  };
  const removals = () => mocks.invoke.mock.calls.filter(([, { body }]) => body.action === "remove_member");
  it("requires confirmation for member removal", async () => {
    await askToRemove();
    expect(removals()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Remove from team" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("tenant-admin", { body: { action: "remove_member", company_id: "company-a", user_id: "user-a" } }));
    expect(mocks.handOver).not.toHaveBeenCalled();
    expect(mocks.setCrm).toHaveBeenCalledWith({ userId: "user-a", level: "role", held: [] });
  });
  it("shows CRM access beside the role and changes it on its own", async () => {
    mocks.crm = { "user-a": ["crm_viewer"] };
    openTeam(); await screen.findByText("member@example.test");
    const picker = screen.getByRole("combobox", { name: "CRM access for Member A" });
    expect(picker).toHaveTextContent("Sees everything");
    fireEvent.keyDown(picker, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /^Sales manager/ }));
    await waitFor(() => expect(mocks.setCrm).toHaveBeenCalledWith({ userId: "user-a", level: "sales_manager", held: ["crm_viewer"] }));
    expect(mocks.invoke.mock.calls.some(([, { body }]) => body.action === "set_role")).toBe(false);
  });
  it("hands over open work before removing someone", async () => {
    mocks.work = { leads: ["l1", "l2"], contacts: [], deals: ["d1"], activities: [] };
    mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === "list" ? { ok: true, members: [member, { ...member, id: "m-admin", user_id: "admin-a", display_name: "Boss", email: "boss@example.test", role: "company_admin" }], invitations: [] } : { ok: true }, error: null }));
    mocks.handOver.mockImplementation(async () => { expect(removals()).toHaveLength(0); });
    await askToRemove();
    expect(screen.getByText("2 leads and 1 open deal")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hand over and remove" }));
    await waitFor(() => expect(removals()).toHaveLength(1));
    expect(mocks.handOver).toHaveBeenCalledWith({ work: mocks.work, to: "admin-a" });
  });
  it("keeps the person when their work could not be handed over", async () => {
    mocks.work = { leads: ["l1"], contacts: [], deals: [], activities: [] };
    mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === "list" ? { ok: true, members: [member, { ...member, id: "m-admin", user_id: "admin-a", display_name: "Boss", email: "boss@example.test" }], invitations: [] } : { ok: true }, error: null }));
    mocks.handOver.mockRejectedValue(new Error("Not allowed"));
    await askToRemove();
    fireEvent.click(screen.getByRole("button", { name: "Hand over and remove" }));
    expect(await screen.findByText(/Member A was not removed/)).toBeInTheDocument();
    expect(removals()).toHaveLength(0);
  });
  it("never shows people whose access was removed, nor lets you change or remove yourself", async () => {
    const gone = { ...member, id: "member-b", user_id: "user-b", status: "Disabled", email: "gone@example.test", display_name: "Gone" };
    mocks.invoke.mockImplementation(async () => ({ data: { ok: true, members: [{ ...member, user_id: "admin-a", role: "company_admin" }, gone], invitations: [] }, error: null }));
    openTeam(); await screen.findByText("member@example.test");
    expect(screen.queryByText("gone@example.test")).not.toBeInTheDocument();
    expect(screen.queryByText(/removed/i)).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Role for Member A" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "More for Member A" })).not.toBeInTheDocument();
  });
  it("revokes a pending invitation only after confirmation", async () => {
    openTeam(); await screen.findByText("invitee@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Cancel the invitation to invitee@example.test" }));
    expect(mocks.invoke.mock.calls.some(([, { body }]) => body.action === "revoke_invitation")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("tenant-admin", { body: { action: "revoke_invitation", company_id: "company-a", invitation_id: "invite-a" } }));
  });
  it("shows unconfirmed invite failures without closing the form", async () => {
    mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === "list" ? { ok: true, members: [member], invitations: [] } : { ok: false, error: "Invitation denied" }, error: null }));
    openTeam(); await screen.findByText("member@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Invite someone" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(screen.getAllByRole("alert").some((el) => el.textContent === "Invitation denied")).toBe(true));
    expect(screen.getByLabelText("Email")).toHaveValue("new@example.test");
  });
  it("rejects an incomplete list instead of showing an empty successful team", () => {
    expect(() => parseTeam({ ok: true, members: [] })).toThrow();
  });
  it("uses only allowed invite fields and the authenticated company", async () => {
    client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { result } = renderHook(() => useInviteTeamMember(), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    const input = { email: "new@example.test", display_name: "New", role: "staff_user" as const, company_id: "other-company", user_id: "other-user" };
    await act(async () => { await result.current.mutateAsync(input); });
    expect(mocks.invoke).toHaveBeenCalledWith("tenant-admin", { body: { action: "invite", company_id: "company-a", email: "new@example.test", display_name: "New", role: "staff_user" } });
  });
  it.each(["set_role", "remove_member", "revoke_invitation"])("shows %s failures without treating the change as successful", async (action) => {
    mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === "list" ? { ok: true, members: [member], invitations: [invitation] } : { ok: false, error: "Change denied" }, error: null }));
    if (action === "remove_member") {
      await askToRemove();
      fireEvent.click(screen.getByRole("button", { name: "Remove from team" }));
    } else { openTeam(); await screen.findByText("member@example.test"); }
    if (action === "set_role") {
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Role for Member A" }), { key: "ArrowDown" });
      fireEvent.click(await screen.findByRole("option", { name: /^Finance Officer/ }));
    } else if (action === "revoke_invitation") {
      fireEvent.click(screen.getByRole("button", { name: "Cancel the invitation to invitee@example.test" }));
      fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    }
    await waitFor(() => expect(screen.getAllByRole("alert").some((el) => el.textContent === "Change denied")).toBe(true));
    expect(mocks.invoke.mock.calls.filter(([, { body }]) => body.action === "list")).toHaveLength(1);
  });
});
