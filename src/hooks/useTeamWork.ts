import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useBulkAssignCrmDeals, useBulkUpdateCrmActivities, useBulkUpdateCrmContacts, useBulkUpdateCrmLeads } from "@/hooks/useCrmBulkActions";
import { supabase } from "@/integrations/supabase/client";
import { crmProfiles, type CrmLevel } from "@/lib/teamAccess";

export interface MemberWork { leads: string[]; contacts: string[]; deals: string[]; activities: string[] }

const ids = (result: { data: Array<{ id: string }> | null; error: unknown }) => {
  if (result.error) throw result.error;
  return (result.data ?? []).map((row) => row.id);
};

/** The unfinished CRM work a person looks after. Won deals, lost deals and customers stay as history. */
export function useMemberWork(userId: string | null) {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["team", companyId, "work", userId],
    enabled: Boolean(companyId && userId),
    staleTime: 0,
    queryFn: async (): Promise<MemberWork> => {
      const stages = ids(await supabase.from("crm_pipeline_stages").select("id").eq("company_id", companyId!).eq("is_won", false).eq("is_lost", false));
      const [leads, contacts, deals, activities] = await Promise.all([
        supabase.from("crm_leads").select("id").eq("company_id", companyId!).eq("assigned_user_id", userId!).neq("status", "Converted"),
        supabase.from("crm_contacts").select("id").eq("company_id", companyId!).eq("assigned_user_id", userId!),
        supabase.from("crm_deals").select("id").eq("company_id", companyId!).eq("owner_id", userId!).in("stage_id", stages),
        supabase.from("crm_activities").select("id").eq("company_id", companyId!).eq("assigned_user_id", userId!).is("completed_at", null),
      ]);
      return { leads: ids(leads), contacts: ids(contacts), deals: ids(deals), activities: ids(activities) };
    },
  });
}

async function inBatches(all: string[], save: (batch: string[]) => Promise<unknown>) {
  for (let start = 0; start < all.length; start += 50) await save(all.slice(start, start + 50));
}

/** Gives that work to someone else, with the same checks as doing it on the CRM lists. */
export function useHandOverWork() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const leads = useBulkUpdateCrmLeads();
  const contacts = useBulkUpdateCrmContacts();
  const deals = useBulkAssignCrmDeals();
  const activities = useBulkUpdateCrmActivities();
  return useMutation({
    mutationFn: async ({ work, to }: { work: MemberWork; to: string }) => {
      // Deals are the strictest about who may own them, so a refusal comes before anything has moved.
      await inBatches(work.deals, (dealIds) => deals.mutateAsync({ dealIds, ownerId: to }));
      await inBatches(work.leads, (leadIds) => leads.mutateAsync({ leadIds, status: null, updateAssignee: true, assignedUserId: to }));
      await inBatches(work.contacts, (contactIds) => contacts.mutateAsync({ contactIds, isActive: null, updateAssignee: true, assignedUserId: to }));
      await inBatches(work.activities, (activityIds) => activities.mutateAsync({ activityIds, markComplete: null, updateAssignee: true, assignedUserId: to, dueAt: null }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["team", companyId, "work"] }),
  });
}

/** The CRM access each person was given, on top of what their company role allows. */
export function useTeamCrmAccess(enabled: boolean) {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["team", companyId, "crm-access"],
    enabled: Boolean(companyId && enabled),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_list_members", { _company_id: companyId! });
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((row) => [row.user_id, row.crm_profiles])) as Record<string, string[]>;
    },
  });
}

/** Leaves a person with exactly one CRM level, or with only what their company role gives. */
export function useSetCrmLevel() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    // Without `held` every level is cleared, for when we could not check what the person has.
    mutationFn: async ({ userId, level, held }: { userId: string; level: CrmLevel; held?: string[] }) => {
      const person = { _company_id: companyId!, _user_id: userId };
      if (level !== "role") {
        const { error } = await supabase.rpc("crm_assign_profile_bundle", { ...person, _profile: level });
        if (error) throw error;
      }
      for (const profile of (held ?? crmProfiles).filter((item) => item !== level)) {
        const { error } = await supabase.rpc("crm_revoke_profile_bundle", { ...person, _profile: profile });
        if (error) throw error;
      }
    },
    onSettled: () => Promise.all([["team", companyId, "crm-access"], ["crm-setup-members", companyId], ["crm-profile-assignments", companyId]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}
