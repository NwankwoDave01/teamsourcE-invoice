import { useEffect, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { DBCustomer } from "@/hooks/useCompanyData";
import type { CrmLead, CrmActivityType } from "@/integrations/supabase/appSchema";
import type { CrmActivityInput } from "@/hooks/useCrm";

const activityTypes: CrmActivityType[] = ["Call", "Email", "Meeting", "Note", "Task"];

export function CrmActivityFormDialog({
  open,
  onOpenChange,
  leads,
  customers,
  allowCustomerActivities,
  initialLeadId,
  isPending,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leads: CrmLead[];
  customers: DBCustomer[];
  allowCustomerActivities: boolean;
  initialLeadId?: string;
  isPending: boolean;
  onSave: (input: CrmActivityInput) => Promise<void>;
}) {
  const [activityType, setActivityType] = useState<CrmActivityType>("Call");
  const [subjectType, setSubjectType] = useState(initialLeadId ? "lead" : "lead");
  const [subjectId, setSubjectId] = useState(initialLeadId ?? "");
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSubjectType("lead");
    setSubjectId(initialLeadId ?? "");
    setSubject("");
    setDetails("");
    setDueAt("");
    setErrorMessage(null);
  }, [open, initialLeadId]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSubject("");
      setDetails("");
      setDueAt("");
      setErrorMessage(null);
    }
    onOpenChange(nextOpen);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!subject.trim() || !subjectId || (subjectType === "customer" && !allowCustomerActivities)) {
      setErrorMessage("Add a title and choose a permitted lead or customer.");
      return;
    }
    setErrorMessage(null);
    try {
      await onSave({
        lead_id: subjectType === "lead" ? subjectId : null,
        customer_id: subjectType === "customer" ? subjectId : null,
        activity_type: activityType,
        subject: subject.trim(),
        details: details.trim() || null,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        completed_at: activityType === "Task" ? null : new Date().toISOString(),
      });
      handleOpenChange(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Activity could not be saved.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Log an activity</DialogTitle>
          <DialogDescription>Keep the customer history together and make follow-ups visible to the team.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>Activity type</Label>
            <Select value={activityType} onValueChange={(value) => setActivityType(value as CrmActivityType)}>
              <SelectTrigger aria-label="Activity type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>{activityTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectGroup></SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label>Related to</Label>
              <Select value={subjectType} onValueChange={(value) => { setSubjectType(value); setSubjectId(""); }}>
                <SelectTrigger aria-label="Related record type"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>
                  <SelectItem value="lead">Lead</SelectItem>
                  {allowCustomerActivities && <SelectItem value="customer">Customer</SelectItem>}
                </SelectGroup></SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-activity-record">Record</Label>
              <Select value={subjectId} onValueChange={setSubjectId}>
                <SelectTrigger id="crm-activity-record"><SelectValue placeholder={`Select a ${subjectType}`} /></SelectTrigger>
                <SelectContent><SelectGroup>
                  {subjectType === "lead"
                    ? leads.filter((lead) => lead.status !== "Converted").map((lead) => <SelectItem key={lead.id} value={lead.id}>{lead.business_name || lead.full_name}</SelectItem>)
                    : customers.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>)}
                </SelectGroup></SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-activity-subject">Title</Label>
            <Input id="crm-activity-subject" required maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Follow up on proposal" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-activity-due">Follow-up date</Label>
            <Input id="crm-activity-due" type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-activity-details">Details</Label>
            <Textarea id="crm-activity-details" maxLength={10000} rows={4} value={details} onChange={(event) => setDetails(event.target.value)} />
          </div>
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending || !subjectId}>
              {isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}
              Save activity
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
