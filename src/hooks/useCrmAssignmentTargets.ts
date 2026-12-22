import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";

export type CrmAssignmentPermission = "crm.leads.assign" | "crm.contacts.assign" | "crm.deals.assign";
export type CrmAssignmentTarget = { user_id: string; display_name: string | null };

export function useCrmAssignmentTargets(permission: CrmAssignmentPermission, currentOwner: string | null = null, enabled = true) {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["crm-assignment-targets", companyId, permission, currentOwner],
    enabled: enabled && !!companyId,
    queryFn: async () => {
      if (!companyId) return [] as CrmAssignmentTarget[];
      const { data, error } = await supabase.rpc("crm_list_assignment_targets", {
        _company_id: companyId, _permission: permission, _current_owner: currentOwner,
      });
      if (error) throw error;
      return (data ?? []) as CrmAssignmentTarget[];
    },
  });
}
