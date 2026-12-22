import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";

export function useCrmAccess(enabled = true) {
  const { companyId, user, roles, crmProfiles = [] } = useAuth();
  return useQuery({
    queryKey: ["crm-access", companyId, user?.id, crmProfiles],
    enabled: enabled && !!companyId && !!user,
    staleTime: 30_000,
    queryFn: async () => {
      if (!companyId || !user) return { canAccess: false, canManageProfiles: false, canCustomize: false, canManagePipelines: false, canReadCustomRecords: false, profiles: [] as string[] };
      const [access, profiles, customize, pipelines, customRecords] = await Promise.all([
        supabase.rpc("crm_has_permission", { _company_id: companyId, _permission: "crm.access", _record_user_id: user.id }),
        supabase.rpc("crm_has_permission", { _company_id: companyId, _permission: "crm.profiles.manage", _record_user_id: null }),
        supabase.rpc("crm_has_permission", { _company_id: companyId, _permission: "crm.customize", _record_user_id: null }),
        supabase.rpc("crm_has_permission", { _company_id: companyId, _permission: "crm.pipelines.manage", _record_user_id: null }),
        supabase.rpc("crm_has_permission", { _company_id: companyId, _permission: "crm.custom_records.read", _record_user_id: user.id }),
      ]);
      if (access.error) throw access.error;
      if (profiles.error) throw profiles.error;
      if (customize.error) throw customize.error;
      if (pipelines.error) throw pipelines.error;
      if (customRecords.error) throw customRecords.error;
      return {
        canAccess: Boolean(access.data) || roles.some((role) => ["company_admin", "finance_officer", "staff_user"].includes(role)),
        canManageProfiles: Boolean(profiles.data) || roles.includes("company_admin"),
        canCustomize: Boolean(customize.data) || roles.includes("company_admin"),
        canManagePipelines: Boolean(pipelines.data) || roles.includes("company_admin"),
        canReadCustomRecords: Boolean(customRecords.data),
        profiles: crmProfiles,
      };
    },
  });
}
