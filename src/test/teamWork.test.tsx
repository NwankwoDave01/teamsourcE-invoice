import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useHandOverWork, useSetCrmLevel } from "@/hooks/useTeamWork";
import { crmChoice, crmChoices } from "@/lib/teamAccess";

const calls = vi.hoisted(() => [] as Array<[string, Record<string, unknown>]>);
const save = vi.hoisted(() => (name: string) => () => ({ mutateAsync: async (input: Record<string, unknown>) => { calls.push([name, input]); } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: async (name: string, input: Record<string, unknown>) => { calls.push([name, input]); return { data: 1, error: null }; } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ companyId: "co" }) }));
vi.mock("@/hooks/useCrmBulkActions", () => ({ useBulkAssignCrmDeals: save("deals"), useBulkUpdateCrmLeads: save("leads"), useBulkUpdateCrmContacts: save("contacts"), useBulkUpdateCrmActivities: save("activities") }));

beforeEach(() => { calls.length = 0; });

describe("handing over someone's work", () => {
  it("moves deals first, fifty records at a time, and changes only who looks after them", async () => {
    const { result } = renderHook(() => useHandOverWork(), { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });
    const leads = Array.from({ length: 70 }, (_, index) => `l${index}`);
    await act(() => result.current.mutateAsync({ work: { leads, contacts: [], deals: ["d1"], activities: ["a1"] }, to: "me" }));
    expect(calls.map(([name]) => name)).toEqual(["deals", "leads", "leads", "activities"]);
    expect(calls[0][1]).toEqual({ dealIds: ["d1"], ownerId: "me" });
    expect((calls[1][1].leadIds as string[]).length + (calls[2][1].leadIds as string[]).length).toBe(70);
    expect(calls[1][1]).toMatchObject({ status: null, updateAssignee: true, assignedUserId: "me" });
    expect(calls[3][1]).toMatchObject({ activityIds: ["a1"], markComplete: null, dueAt: null });
  });
});

describe("CRM access", () => {
  it("gives the new level before taking the old one away", async () => {
    const { result } = renderHook(() => useSetCrmLevel(), { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });
    await act(() => result.current.mutateAsync({ userId: "u", level: "crm_admin", held: ["crm_viewer", "crm_admin"] }));
    expect(calls.map(([name, input]) => [name, input._profile])).toEqual([["crm_assign_profile_bundle", "crm_admin"], ["crm_revoke_profile_bundle", "crm_viewer"]]);
    calls.length = 0;
    await act(() => result.current.mutateAsync({ userId: "u", level: "role" }));
    expect(calls).toHaveLength(5);
    expect(calls.every(([name]) => name === "crm_revoke_profile_bundle")).toBe(true);
  });
  it("shows the widest access held, and nothing to choose for a company admin", () => {
    expect(crmChoice("staff_user", ["sales_rep"])?.label).toBe("Own work only");
    expect(crmChoice("staff_user", ["crm_viewer", "sales_manager"])?.label).toBe("Sales manager");
    expect(crmChoice("finance_officer", [])?.label).toBe("View only");
    expect(crmChoices("company_admin")).toEqual([]);
  });
});
