import { CheckSquare, Mail, Phone, StickyNote, UsersRound, type LucideIcon } from "lucide-react";
import type { CrmActivitySearchRow, CrmActivityType } from "@/integrations/supabase/appSchema";

export const ACTIVITY_TYPES: Record<CrmActivityType, { icon: LucideIcon; className: string }> = {
  Call: { icon: Phone, className: "border-l-info bg-info/10" },
  Meeting: { icon: UsersRound, className: "border-l-primary bg-primary/10" },
  Task: { icon: CheckSquare, className: "border-l-warning bg-warning/10" },
  Email: { icon: Mail, className: "border-l-success bg-success/10" },
  Note: { icon: StickyNote, className: "border-l-muted-foreground bg-muted" },
};

type RelatedLinks = Pick<CrmActivitySearchRow, "deal_id" | "lead_id" | "contact_id" | "customer_id">;

/** The record an activity belongs to: the deal first, then the person, then the company. */
export const activityRecordUrl = (activity: RelatedLinks) => activity.deal_id ? `/app/crm/deals/${activity.deal_id}`
  : activity.lead_id ? `/app/crm/leads/${activity.lead_id}`
    : activity.contact_id ? `/app/crm/contacts/${activity.contact_id}` : `/app/crm/accounts/${activity.customer_id ?? ""}`;

export const activityRecordName = (activity: CrmActivitySearchRow) => activity.deal_id
  ? activity.deal_title || "Deal"
  : activity.lead_id ? activity.lead_business_name || activity.lead_name || "Lead"
    : activity.contact_id ? activity.contact_name || "Contact" : activity.customer_name || "Customer account";

export const isActivityOverdue = (activity: Pick<CrmActivitySearchRow, "completed_at" | "due_at">, now = new Date()) =>
  !activity.completed_at && activity.due_at !== null && new Date(activity.due_at) < now;

/** The value a date-and-time input expects, in this person's own time zone. */
export function toLocalInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const REMINDER_NONE = "none";
export const REMINDER_DEFAULT = "15";
/** The database accepts exactly these. */
export const REMINDER_OPTIONS = [
  { value: REMINDER_NONE, label: "No reminder" },
  { value: "0", label: "At the time" },
  { value: "5", label: "5 minutes before" },
  { value: "15", label: "15 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "120", label: "2 hours before" },
  { value: "1440", label: "1 day before" },
];
