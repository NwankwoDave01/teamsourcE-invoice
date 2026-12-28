import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmActivitySearchRow, CrmActivitySummary, CrmContactSearchRow } from "@/integrations/supabase/appSchema";
import { getActivityMarker } from "@/lib/crm/activityMarker";
import { dueWords, type DueState } from "@/lib/crm/when";

type RecordColumn = "lead_id" | "contact_id" | "deal_id";
export interface CrmRowStep { state: DueState | "none"; label: string; /** Known when the activity itself was found. */ id?: string; subject?: string }

/** What comes next on each row of a list: the most urgent open activity, named, with exactly how late it is. */
export function useCrmRowNextSteps(column: RecordColumn, ids: string[], enabled = true) {
  const { companyId, user } = useAuth();
  const query = useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "row-next", column, ids],
    enabled: Boolean(companyId && user && enabled && ids.length > 0),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_activities").select("id,lead_id,contact_id,deal_id,subject,due_at")
        .eq("company_id", companyId!).in(column, ids)
        .is("completed_at", null).not("due_at", "is", null)
        .order("due_at", { ascending: true }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
  });
  const first = useMemo(() => {
    const byRecord = new Map<string, { id: string; subject: string; due_at: string }>();
    for (const row of query.data ?? []) {
      const record = row[column];
      if (record && row.due_at && !byRecord.has(record)) byRecord.set(record, { id: row.id, subject: row.subject, due_at: row.due_at });
    }
    return byRecord;
  }, [query.data, column]);
  // The list row already knows the outline, so there is something to show before (or without) the detail.
  return (row: CrmActivitySummary & { id: string }): CrmRowStep => {
    const next = row.has_open_activity ? first.get(row.id) : undefined;
    if (next) return { ...dueWords(next.due_at), id: next.id, subject: next.subject };
    const marker = getActivityMarker(row);
    return { state: marker.state === "overdue" ? "late" : marker.state === "today" ? "today" : marker.state === "scheduled" ? "later" : "none", label: marker.label };
  };
}

/** The lead whose follow-up has been waiting longest. */
export function useLongestWaitingLead(enabled: boolean) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "longest-waiting-lead"],
    enabled: Boolean(companyId && user && enabled),
    queryFn: async (): Promise<Pick<CrmActivitySearchRow, "lead_id" | "lead_name" | "lead_business_name" | "due_at"> | null> => {
      const { data, error } = await supabase.from("crm_activities_search").select("lead_id,lead_name,lead_business_name,due_at")
        .eq("company_id", companyId!).not("lead_id", "is", null).is("completed_at", null).lt("due_at", new Date().toISOString())
        .order("due_at", { ascending: true }).limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export type ContactToReach = Pick<CrmContactSearchRow, "id" | "full_name" | "account_name" | "email" | "phone" | keyof CrmActivitySummary>;

/** The active contacts who most need a call or message: late follow-ups first, then those with nothing planned who were left longest. */
export function useContactsToReach(enabled: boolean) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-contacts", companyId, user?.id, "to-reach"],
    enabled: Boolean(companyId && user && enabled),
    queryFn: async () => {
      const active = () => supabase.from("crm_contacts_search").select("*", { count: "exact" }).eq("company_id", companyId!).eq("is_active", true);
      const [late, none, all] = await Promise.all([
        active().gt("overdue_activity_count", 0).order("next_activity_due_at", { ascending: true }).limit(3),
        active().eq("open_activity_count", 0).order("last_activity_at", { ascending: true, nullsFirst: true }).limit(3),
        supabase.from("crm_contacts_search").select("id", { count: "exact", head: true }).eq("company_id", companyId!).eq("is_active", true),
      ]);
      const failed = late.error ?? none.error ?? all.error;
      if (failed) throw failed;
      const people = [...(late.data ?? []), ...(none.data ?? [])].slice(0, 3) as ContactToReach[];
      return { people, late: late.count ?? 0, none: none.count ?? 0, total: all.count ?? 0 };
    },
  });
}

/** The person's open activities: how many are late and how many remain today. */
export function useActivitiesDue(enabled: boolean, dayEnd: string) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "due-counts", dayEnd],
    enabled: Boolean(companyId && user && enabled),
    queryFn: async () => {
      const open = () => supabase.from("crm_activities_search").select("id", { count: "exact", head: true }).eq("company_id", companyId!).is("completed_at", null);
      const now = new Date().toISOString();
      const [late, today] = await Promise.all([open().lt("due_at", now), open().gte("due_at", now).lte("due_at", dayEnd)]);
      if (late.error ?? today.error) throw late.error ?? today.error;
      return { late: late.count ?? 0, today: today.count ?? 0 };
    },
  });
}
