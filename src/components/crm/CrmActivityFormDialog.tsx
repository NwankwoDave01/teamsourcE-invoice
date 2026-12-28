import { useEffect, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
import { useCrmLookupOption } from "@/hooks/useCrmLookups";
import { useCrmActivityReminder } from "@/hooks/useCrmReminders";
import type { CrmActivitySearchRow, CrmActivityType } from "@/integrations/supabase/appSchema";
import { activityRecordName, REMINDER_DEFAULT, REMINDER_NONE, REMINDER_OPTIONS, toLocalInput } from "@/lib/crm/activities";
import type { CrmActivityInput } from "@/hooks/useCrm";

const activityTypes: CrmActivityType[] = ["Call", "Email", "Meeting", "Note", "Task"];
type SubjectType = "lead" | "customer" | "contact";

export function CrmActivityFormDialog({
  open, onOpenChange, allowLeadActivities, allowCustomerActivities, allowContactActivities,
  initialLeadId, initialContactId, initialDueAt, activity, currentUserId, isPending, onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allowLeadActivities: boolean;
  allowCustomerActivities: boolean;
  allowContactActivities: boolean;
  initialLeadId?: string;
  initialContactId?: string;
  /** Starts the form at this time, for example a slot picked on the calendar. */
  initialDueAt?: string;
  /** An existing activity to change. The record it belongs to stays the same. */
  activity?: CrmActivitySearchRow | null;
  currentUserId: string;
  isPending: boolean;
  onSave: (input: CrmActivityInput, activityId?: string) => Promise<void>;
}) {
  const [activityType, setActivityType] = useState<CrmActivityType>("Call");
  const [subjectType, setSubjectType] = useState<SubjectType>(initialContactId ? "contact" : "lead");
  const [subjectId, setSubjectId] = useState(initialContactId ?? initialLeadId ?? "");
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [dueAt, setDueAt] = useState("");
  // Null until this person picks something else than the saved or usual reminder.
  const [reminder, setReminder] = useState<string | null>(null);
  const reminderQuery = useCrmActivityReminder(activity?.id, open);
  const savedReminder = activity ? String(reminderQuery.data?.minutes ?? REMINDER_NONE) : REMINDER_DEFAULT;
  const reminderValue = reminder ?? savedReminder;
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const selectedContactQuery = useCrmLookupOption("contact", subjectType === "contact" ? subjectId : "", open);
  const selectedContact = selectedContactQuery.data;

  useEffect(() => {
    if (!open) return;
    const nextType: SubjectType = initialContactId && allowContactActivities ? "contact" : initialLeadId && allowLeadActivities ? "lead" : allowLeadActivities ? "lead" : allowContactActivities ? "contact" : "customer";
    setSubjectType(nextType);
    setSubjectId(nextType === "contact" ? initialContactId ?? "" : nextType === "lead" ? initialLeadId ?? "" : "");
    setErrorMessage(null); setReminder(null);
    setActivityType(activity?.activity_type ?? "Call");
    setSubject(activity?.subject ?? ""); setDetails(activity?.details ?? ""); setDueAt(toLocalInput(activity ? activity.due_at : initialDueAt));
  }, [open, activity, initialDueAt, initialLeadId, initialContactId, allowLeadActivities, allowContactActivities]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) { setSubject(""); setDetails(""); setDueAt(""); setErrorMessage(null); }
    onOpenChange(nextOpen);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Left out where the database has no reminders yet, or when an existing one was not touched.
    const reminderInput = reminderQuery.data?.installed && (!activity || reminder !== null)
      ? { remind_before_minutes: reminderValue === REMINDER_NONE || !dueAt ? null : Number(reminderValue) } : {};
    if (activity) {
      if (!subject.trim()) { setErrorMessage("Add an activity title."); return; }
      setErrorMessage(null);
      try {
        await onSave({
          deal_id: activity.deal_id, lead_id: activity.lead_id, customer_id: activity.customer_id, contact_id: activity.contact_id,
          assigned_user_id: activity.assigned_user_id, completed_at: activity.completed_at,
          activity_type: activityType, subject: subject.trim(), details: details.trim() || null,
          // An untouched time keeps its seconds.
          due_at: dueAt === toLocalInput(activity.due_at) ? activity.due_at : dueAt ? new Date(dueAt).toISOString() : null,
          ...reminderInput,
        }, activity.id);
        handleOpenChange(false);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Activity could not be saved.");
      }
      return;
    }
    if (!subject.trim() || !subjectId) {
      setErrorMessage("Add an activity title and choose the related record.");
      return;
    }
    if (subjectType === "lead" && !allowLeadActivities) { setErrorMessage("You do not have permission to log lead activities."); return; }
    if (subjectType === "customer" && !allowCustomerActivities) {
      setErrorMessage("You do not have permission to log account-level activities."); return;
    }
    if (subjectType === "contact" && !allowContactActivities) {
      setErrorMessage("You do not have permission to log contact activities."); return;
    }
    if (subjectType === "contact" && selectedContactQuery.isLoading) {
      setErrorMessage("The selected contact is still being checked. Please try again in a moment."); return;
    }
    if (subjectType === "contact" && !selectedContact) {
      setErrorMessage("The selected contact is no longer available. Search for it again."); return;
    }
    setErrorMessage(null);
    try {
      await onSave({
        deal_id: null,
        lead_id: subjectType === "lead" ? subjectId : null,
        customer_id: subjectType === "customer" ? subjectId : selectedContact?.customerId ?? null,
        contact_id: subjectType === "contact" ? subjectId : null,
        assigned_user_id: currentUserId || null,
        activity_type: activityType,
        subject: subject.trim(),
        details: details.trim() || null,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        completed_at: null,
        ...reminderInput,
      });
      handleOpenChange(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Activity could not be saved.");
    }
  };

  const selectedRecordType = subjectType === "customer" ? "customer" : subjectType;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{activity ? "Edit activity" : "Log an activity"}</DialogTitle><DialogDescription>{activity ? `For ${activityRecordName(activity)}` : "Record the interaction and keep the next step on the right lead, account or person."}</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2"><Label>Activity type</Label><Select value={activityType} onValueChange={(value) => setActivityType(value as CrmActivityType)}><SelectTrigger aria-label="Activity type"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{activityTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup></SelectContent></Select></div>
          {!activity && <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2"><Label>Related to</Label><Select value={subjectType} onValueChange={(value) => { setSubjectType(value as SubjectType); setSubjectId(""); }}><SelectTrigger aria-label="Related record type"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{allowLeadActivities && <SelectItem value="lead">Lead</SelectItem>}{allowCustomerActivities && <SelectItem value="customer">Customer account</SelectItem>}{allowContactActivities && <SelectItem value="contact">Contact</SelectItem>}</SelectGroup></SelectContent></Select></div>
            <div className="flex flex-col gap-2"><Label>Record</Label><CrmAsyncRecordSelect recordType={selectedRecordType} value={subjectId} onValueChange={setSubjectId} placeholder={`Search ${subjectType}s`} /></div>
          </div>}
          <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-subject">Title</Label><Input id="crm-activity-subject" required maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Follow up on proposal" /></div>
          <div className="grid gap-4 sm:grid-cols-[3fr_2fr]">
            <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-due">Date and time</Label><Input id="crm-activity-due" type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></div>
            {dueAt && reminderQuery.data?.installed && (
              <div className="flex flex-col gap-2"><Label>Remind {activity?.assigned_user_id && activity.assigned_user_id !== currentUserId ? "the owner" : "me"}</Label>
                <Select value={reminderValue} onValueChange={setReminder}>
                  <SelectTrigger aria-label="Reminder"><SelectValue /></SelectTrigger>
                  <SelectContent>{REMINDER_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-details">Details</Label><Textarea id="crm-activity-details" maxLength={10000} rows={4} value={details} onChange={(event) => setDetails(event.target.value)} /></div>
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button><Button type="submit" disabled={isPending || (!activity && !subjectId) || (subjectType === "contact" && selectedContactQuery.isLoading)}>{isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}Save activity</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
