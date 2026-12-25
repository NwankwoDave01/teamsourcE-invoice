import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import type { CrmActivity } from "@/integrations/supabase/appSchema";

/** Whether to offer "Mark done" on an activity. The server still decides. */
export function useCanCompleteCrmActivity() {
  const { user, roles } = useAuth();
  const profiles = useCrmAccess().data?.profiles ?? [];
  return (activity: Pick<CrmActivity, "assigned_user_id" | "created_by">) => roles.includes("company_admin")
    || profiles.some((profile) => ["crm_admin", "sales_manager"].includes(profile))
    || (Boolean(user) && activity.assigned_user_id === user?.id)
    || (roles.includes("finance_officer") && activity.created_by === user?.id);
}
