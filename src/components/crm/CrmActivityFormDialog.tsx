import { useEffect, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { DBCustomer } from "@/hooks/useCompanyData";
import type { CrmContact, CrmLead, CrmActivityType } from "@/integrations/supabase/appSchema";
import type { CrmActivityInput } from "@/hooks/useCrm";

const activityTypes: CrmActivityType[] = ["Call", "Email", "Meeting", "Note", "Task"];
type SubjectType = "lead" | "customer" | "contact";

export function CrmActivityFormDialog({
  open, onOpenChange, leads, customers, contacts, allowCustomerActivities,
  allowContactActivities, initialLeadId, initialContactId, currentUserId, isPending, onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leads: CrmLead[];
  customers: DBCustomer[];
  contacts: CrmContact[];
  allowCustomerActivities: boolean;
  allowContactActivities: boolean;
  initialLeadId?: string;
  initialContactId?: string;
  currentUserId: string;
  isPending: boolean;
  onSave: (input: CrmActivityInput) => Promise<void>;
}) {
  const [activityType, setActivityType] = useState<CrmActivityType>("Call");
  const [subjectType, setSubjectType] = useState<SubjectType>(initialContactId ? "contact" : "lead");
  const [subjectId, setSubjectId] = useState(initialContactId ?? initialLeadId ?? "");
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const nextType: SubjectType = initialContactId ? "contact" : "lead";
    setSubjectType(nextType);
    setSubjectId(initialContactId ?? initialLeadId ?? "");
    setSubject(""); setDetails(""); setDueAt(""); setErrorMessage(null);
  }, [open, initialLeadId, initialContactId]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) { setSubject(""); setDetails(""); setDueAt(""); setErrorMessage(null); }
    onOpenChange(nextOpen);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!subject.trim() || !subjectId) {
      setErrorMessage("Add an activity title and choose the related record.");
      return;
    }
    if (subjectType === "customer" && !allowCustomerActivities) {
      setErrorMessage("You do not have permission to log account-level activities."); return;
    }
    if (subjectType === "contact" && !allowContactActivities) {
      setErrorMessage("You do not have permission to log contact activities."); return;
    }
    const selectedContact = subjectType === "contact" ? contacts.find((contact) => contact.id === subjectId) : undefined;
    if (subjectType === "contact" && !selectedContact) {
      setErrorMessage("The selected contact is no longer available. Refresh and try again."); return;
    }
    setErrorMessage(null);
    try {
      await onSave({
        lead_id: subjectType === "lead" ? subjectId : null,
        customer_id: subjectType === "customer" ? subjectId : selectedContact?.customer_id ?? null,
        contact_id: selectedContact?.id ?? null,
        assigned_user_id: currentUserId || null,
        activity_type: activityType,
        subject: subject.trim(),
        details: details.trim() || null,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        // Calls, emails and meetings may be scheduled. Keep them open until the owner completes them.
        completed_at: null,
      });
      handleOpenChange(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Activity could not be saved.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Log an activity</DialogTitle><DialogDescription>Record the interaction and keep the next step on the right lead, account or person.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2"><Label>Activity type</Label><Select value={activityType} onValueChange={(value) => setActivityType(value as CrmActivityType)}><SelectTrigger aria-label="Activity type"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{activityTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup></SelectContent></Select></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2"><Label>Related to</Label><Select value={subjectType} onValueChange={(value) => { setSubjectType(value as SubjectType); setSubjectId(""); }}><SelectTrigger aria-label="Related record type"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="lead">Lead</SelectItem>{allowCustomerActivities && <SelectItem value="customer">Customer account</SelectItem>}{allowContactActivities && <SelectItem value="contact">Contact</SelectItem>}</SelectGroup></SelectContent></Select></div>
            <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-record">Record</Label><Select value={subjectId} onValueChange={setSubjectId}><SelectTrigger id="crm-activity-record"><SelectValue placeholder={`Select a ${subjectType}`} /></SelectTrigger><SelectContent><SelectGroup>
              {subjectType === "lead" ? leads.filter((lead) => lead.status !== "Converted").map((lead) => <SelectItem key={lead.id} value={lead.id}>{lead.business_name || lead.full_name}</SelectItem>)
                : subjectType === "customer" ? customers.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>)
                  : contacts.filter((contact) => contact.is_active).map((contact) => { const account = customers.find((item) => item.id === contact.customer_id); return <SelectItem key={contact.id} value={contact.id}>{contact.full_name}{account ? ` â€” ${account.name}` : ""}</SelectItem>; })}
            </SelectGroup></SelectContent></Select></div>
          </div>
          <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-subject">Title</Label><Input id="crm-activity-subject" required maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Follow up on proposal" /></div>
          <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-due">Date and time</Label><Input id="crm-activity-due" type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></div>
          <div className="flex flex-col gap-2"><Label htmlFor="crm-activity-details">Details</Label><Textarea id="crm-activity-details" maxLength={10000} rows={4} value={details} onChange={(event) => setDetails(event.target.value)} /></div>
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button><Button type="submit" disabled={isPending || !subjectId}>{isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}Save activity</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
