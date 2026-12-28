import { useQuery } from "@tanstack/react-query";
import { endOfDay } from "date-fns";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { activityRecordUrl } from "@/lib/crm/activities";

/** The saved reminder on an activity, and whether reminders exist in this database yet (phase 12). */
export function useCrmActivityReminder(activityId: string | undefined, enabled: boolean) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "reminder", activityId ?? null],
    enabled: Boolean(companyId && user && enabled),
    queryFn: async (): Promise<{ installed: boolean; minutes: number | null }> => {
      const base = supabase.from("crm_activities").select("remind_before_minutes").eq("company_id", companyId!);
      const { data, error } = await (activityId ? base.eq("id", activityId) : base).limit(1);
      if (error) {
        if (error.code === "42703") return { installed: false, minutes: null };
        throw error;
      }
      return { installed: true, minutes: activityId ? data[0]?.remind_before_minutes ?? null : null };
    },
  });
}

export interface CrmFollowUp {
  id: string;
  kind: "activity" | "lead";
  title: string;
  label: string;
  due: string;
  to: string;
}
const FOLLOW_UP_LIMIT = 20;

/** What this person still has to do today, late items first. It needs no reminder to have been set. */
export function useCrmMyFollowUps(enabled: boolean) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "my-follow-ups"],
    enabled: Boolean(companyId && user && enabled),
    refetchInterval: 5 * 60_000,
    retry: false,
    queryFn: async (): Promise<{ items: CrmFollowUp[]; hasMore: boolean }> => {
      const until = endOfDay(new Date()).toISOString();
      const [activities, leads] = await Promise.all([
        supabase.from("crm_activities").select("id,subject,activity_type,due_at,deal_id,lead_id,contact_id,customer_id")
          .eq("company_id", companyId!).eq("assigned_user_id", user!.id).is("completed_at", null).lte("due_at", until)
          .order("due_at", { ascending: true }).limit(FOLLOW_UP_LIMIT + 1),
        supabase.from("crm_leads").select("id,full_name,business_name,follow_up_at")
          .eq("company_id", companyId!).eq("assigned_user_id", user!.id).in("status", ["New", "Contacted", "Qualified"]).lte("follow_up_at", until)
          .order("follow_up_at", { ascending: true }).limit(FOLLOW_UP_LIMIT + 1),
      ]);
      if (activities.error) throw activities.error;
      if (leads.error) throw leads.error;
      const items: CrmFollowUp[] = [
        ...activities.data.map((row) => ({ id: row.id, kind: "activity" as const, title: row.subject, label: row.activity_type, due: row.due_at!, to: activityRecordUrl(row) })),
        ...leads.data.map((row) => ({ id: row.id, kind: "lead" as const, title: `Follow up with ${row.business_name || row.full_name}`, label: "Lead", due: row.follow_up_at!, to: `/app/crm/leads/${row.id}` })),
      ].sort((a, b) => a.due.localeCompare(b.due));
      return { items: items.slice(0, FOLLOW_UP_LIMIT), hasMore: items.length > FOLLOW_UP_LIMIT };
    },
  });
}
