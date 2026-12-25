import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { useCrmContactActivitiesPage } from "@/hooks/useCrmContactDetails";
import { useCrmAccountActivities, useCrmNextActivity } from "@/hooks/useCrmNextActivity";
import { useCrmDealNextAction, useCrmDealTimeline, useCrmLeadNextAction, useCrmLeadTimeline } from "@/hooks/useCrmRecordDetails";
import type { CrmActivity, CrmContactSearchRow, CrmDealSearchRow, CrmLeadSearchRow } from "@/integrations/supabase/appSchema";
import { activityDateLabel } from "@/lib/crm/activityMarker";
import { useCrmCustomFacts } from "@/hooks/useCrmCustomFields";
import { CrmNextActivity, CrmRecordPreview, type CrmPreviewEvent } from "./CrmRecordPreview";

interface PreviewProps {
  onClose: () => void;
  ownerName: string;
  actions?: ReactNode;
}

const activityEvent = (activity: CrmActivity): CrmPreviewEvent => ({
  id: activity.id,
  title: activity.subject,
  detail: `${activity.activity_type}, ${activity.completed_at ? "completed" : "open"}`,
  at: activity.created_at,
});

export function LeadPreview({ lead, canComplete, ...props }: PreviewProps & { lead: CrmLeadSearchRow; canComplete: boolean }) {
  const next = useCrmLeadNextAction(lead.id);
  const customFacts = useCrmCustomFacts("leads", lead.id);
  const timeline = useCrmLeadTimeline(lead.id);
  const { markDone, isSaving } = useMarkActivityDone();
  return (
    <CrmRecordPreview
      open onClose={props.onClose} kind="Lead" title={lead.business_name || lead.full_name} href={`/app/crm/leads/${lead.id}`} actions={props.actions}
      badge={<Badge variant={lead.status === "Unqualified" ? "destructive" : lead.status === "Qualified" ? "default" : "secondary"}>{lead.status}</Badge>}
      facts={[
        { label: "Contact", value: lead.full_name },
        { label: "Email", value: lead.email },
        { label: "Phone", value: lead.phone },
        { label: "Owner", value: props.ownerName },
        { label: "Source", value: lead.source },
        { label: "Follow-up", value: lead.follow_up_at ? activityDateLabel(lead.follow_up_at) : null },
        ...customFacts,
      ]}
      next={<CrmNextActivity activity={next.data ?? null} isLoading={next.isLoading} isError={next.isError} isSaving={isSaving} onComplete={canComplete ? markDone : undefined} />}
      recent={{ isLoading: timeline.isLoading, isError: timeline.isError, events: (timeline.data ?? []).map(activityEvent) }}
    />
  );
}

export function ContactPreview({ contact, canComplete, ...props }: PreviewProps & { contact: CrmContactSearchRow; canComplete: (activity: CrmActivity) => boolean }) {
  const next = useCrmNextActivity("contact_id", contact.id);
  const customFacts = useCrmCustomFacts("contacts", contact.id);
  const activities = useCrmContactActivitiesPage(contact.id, 1, 10);
  const { markDone, isSaving } = useMarkActivityDone();
  return (
    <CrmRecordPreview
      open onClose={props.onClose} kind="Contact" title={contact.full_name} href={`/app/crm/contacts/${contact.id}`} actions={props.actions}
      badge={<Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge>}
      facts={[
        { label: "Account", value: contact.account_name },
        { label: "Job title", value: contact.job_title },
        { label: "Email", value: contact.email },
        { label: "Phone", value: contact.phone },
        { label: "Owner", value: props.ownerName },
        ...customFacts,
      ]}
      next={<CrmNextActivity activity={next.data ?? null} isLoading={next.isLoading} isError={next.isError} isSaving={isSaving} onComplete={next.data && canComplete(next.data) ? markDone : undefined} />}
      recent={{ isLoading: activities.isLoading, isError: activities.isError, events: (activities.data?.rows ?? []).map(activityEvent) }}
    />
  );
}

export function AccountPreview({ account, classification, industry, ...props }: PreviewProps & {
  account: { id: string; name: string; status: string; email: string | null; phone: string | null; city: string | null; state: string | null; tin: string | null };
  classification: string;
  industry: string | null | undefined;
}) {
  const next = useCrmNextActivity("customer_id", account.id);
  const activities = useCrmAccountActivities(account.id);
  return (
    <CrmRecordPreview
      open onClose={props.onClose} kind="Account" title={account.name} href={`/app/crm/accounts/${account.id}`} actions={props.actions}
      badge={<Badge variant={account.status === "Active" ? "secondary" : "outline"}>{account.status}</Badge>}
      facts={[
        { label: "Email", value: account.email },
        { label: "Phone", value: account.phone },
        { label: "Location", value: [account.city, account.state].filter(Boolean).join(", ") },
        { label: "TIN", value: account.tin },
        { label: "Industry", value: industry },
        { label: "Classification", value: classification },
        { label: "Owner", value: props.ownerName },
      ]}
      next={<CrmNextActivity activity={next.data ?? null} isLoading={next.isLoading} isError={next.isError} />}
      recent={{ isLoading: activities.isLoading, isError: activities.isError, events: (activities.data ?? []).map(activityEvent) }}
    />
  );
}

export function DealPreview({ deal, amount, closeDate, stageName, stageNames, canComplete, ...props }: PreviewProps & {
  deal: CrmDealSearchRow;
  amount: string;
  closeDate: string;
  stageName: string;
  stageNames: Map<string, string>;
  canComplete: boolean;
}) {
  const next = useCrmDealNextAction(deal.id);
  const customFacts = useCrmCustomFacts("deals", deal.id);
  const timeline = useCrmDealTimeline(deal.id);
  const { markDone, isSaving } = useMarkActivityDone();
  const events = (timeline.data ?? []).map<CrmPreviewEvent>((row) => row.event_type === "stage_change"
    ? { id: row.event_id, title: row.from_stage_id ? `Moved to ${stageNames.get(row.to_stage_id ?? "") ?? "another stage"}` : "Deal created", detail: row.change_reason, at: row.occurred_at }
    : { id: row.event_id, title: row.subject || "Activity", detail: `${row.activity_type ?? "Activity"}, ${row.completed_at ? "completed" : "open"}`, at: row.occurred_at });
  return (
    <CrmRecordPreview
      open onClose={props.onClose} kind="Deal" title={deal.title} href={`/app/crm/deals/${deal.id}`} actions={props.actions}
      badge={<Badge variant="secondary">{stageName}</Badge>}
      facts={[
        { label: "Amount", value: <span className="font-semibold tabular-nums">{amount}</span> },
        { label: "Account", value: deal.account_name },
        { label: "Contact", value: deal.contact_name },
        { label: "Owner", value: props.ownerName },
        { label: "Expected close", value: closeDate },
        { label: "Description", value: deal.description },
        ...customFacts,
      ]}
      next={<CrmNextActivity activity={next.data ?? null} isLoading={next.isLoading} isError={next.isError} isSaving={isSaving} onComplete={canComplete ? markDone : undefined} />}
      recent={{ isLoading: timeline.isLoading, isError: timeline.isError, events }}
    />
  );
}
