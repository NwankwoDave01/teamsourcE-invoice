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
      if (!companyId || !user) {
        return {
          canAccess: false,
          canManageProfiles: false,
          canCustomize: false,
          canManagePipelines: false,
          canReadCustomRecords: false,
          canManageSharedViews: false,
          canManageSettings: false,
          isCrmAdmin: false,
          profiles: [] as string[],
        };
      }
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
      const isCompanyAdmin = roles.includes("company_admin");
      const canManageProfiles = Boolean(profiles.data) || isCompanyAdmin;
      const canCustomize = Boolean(customize.data) || isCompanyAdmin;
      const canManagePipelines = Boolean(pipelines.data) || isCompanyAdmin;
      const isCrmAdmin = isCompanyAdmin || crmProfiles.includes("crm_admin") || canManageProfiles || canCustomize;
      const canManageSharedViews = isCompanyAdmin || canManageProfiles || canCustomize;
      const canManageSettings = isCompanyAdmin || canManageProfiles || canCustomize || canManagePipelines;
      return {
        canAccess: Boolean(access.data) || roles.some((role) => ["company_admin", "finance_officer", "staff_user"].includes(role)),
        canManageProfiles,
        canCustomize,
        canManagePipelines,
        canReadCustomRecords: Boolean(customRecords.data),
        canManageSharedViews,
        canManageSettings,
        isCrmAdmin,
        profiles: crmProfiles,
      };
    },
  });
}
