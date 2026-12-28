import { format } from "date-fns";
import type { CrmActivitySummary } from "@/integrations/supabase/appSchema";
import { dueWords } from "@/lib/crm/when";

export type ActivityMarkerState = "overdue" | "today" | "scheduled" | "undated" | "none";
export type ActivityMarker = { state: ActivityMarkerState; label: string };

/**
 * What is next on a record, from the summary its list row already carries.
 * `next_activity_due_at` only covers activities still to come, so overdue is checked first.
 */
export function getActivityMarker(
  summary: Pick<CrmActivitySummary, "has_open_activity" | "has_overdue_activity" | "overdue_activity_count" | "next_activity_due_at">,
  now = new Date(),
): ActivityMarker {
  if (summary.has_overdue_activity) {
    const count = Number(summary.overdue_activity_count) || 1;
    return { state: "overdue", label: count > 1 ? `${count} late` : "Late" };
  }
  if (summary.next_activity_due_at && !Number.isNaN(Date.parse(summary.next_activity_due_at))) {
    const { state, label } = dueWords(summary.next_activity_due_at, now);
    return { state: state === "late" ? "overdue" : state === "today" ? "today" : "scheduled", label };
  }
  if (summary.has_open_activity) return { state: "undated", label: "No due date" };
  return { state: "none", label: "Nothing planned" };
}

export function activityDateLabel(value: string | null) {
  if (!value) return "No due date";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "No due date" : format(date, "MMM d, yyyy · h:mm a");
}
