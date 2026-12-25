import { useEffect, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { customFieldsSaveError, useCrmCustomFieldsForm } from "@/hooks/useCrmCustomFieldsForm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CrmAssignmentTarget } from "@/hooks/useCrmAssignmentTargets";
import type { CrmLead, CrmLeadStatus } from "@/integrations/supabase/appSchema";
import type { CrmLeadInput } from "@/hooks/useCrm";

const sources = ["Website", "Referral", "Direct outreach", "Partner", "Event", "Other"];
const statuses: CrmLeadStatus[] = ["New", "Contacted", "Qualified", "Unqualified"];

function localDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function CrmLeadFormDialog({
  open,
  onOpenChange,
  lead,
  members,
  currentUserId,
  canAssign,
  isPending,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead: CrmLead | null;
  members: CrmAssignmentTarget[];
  currentUserId: string;
  canAssign: boolean;
  isPending: boolean;
  /** Resolves to the saved lead's id. */
  onSave: (input: CrmLeadInput, leadId?: string) => Promise<string>;
}) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Set once a new lead exists, so saving again updates it instead of adding a second one.
  const [savedId, setSavedId] = useState<string>();
  const customFields = useCrmCustomFieldsForm({ moduleKey: "leads", open, recordId: lead?.id });
  const [form, setForm] = useState({
    full_name: "",
    business_name: "",
    email: "",
    phone: "",
    tin: "",
    source: "Other",
    assigned_user_id: currentUserId,
    status: "New" as CrmLeadStatus,
    notes: "",
    follow_up_at: "",
  });

  useEffect(() => {
    if (!open) return;
    setErrorMessage(null);
    setSavedId(undefined);
    setForm({
      full_name: lead?.full_name ?? "",
      business_name: lead?.business_name ?? "",
      email: lead?.email ?? "",
      phone: lead?.phone ?? "",
      tin: lead?.tin ?? "",
      source: lead?.source ?? "Other",
      assigned_user_id: lead?.assigned_user_id ?? currentUserId,
      status: lead?.status === "Converted" ? "Qualified" : lead?.status ?? "New",
      notes: lead?.notes ?? "",
      follow_up_at: localDateTime(lead?.follow_up_at),
    });
  }, [open, lead, currentUserId]);

  const update = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    if (!form.full_name.trim()) {
      setErrorMessage("Enter the lead contact name.");
      return;
    }
    const email = form.email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrorMessage("Enter a valid email address or leave the field blank.");
      return;
    }
    const customProblem = customFields.validate();
    if (customProblem) {
      setErrorMessage(customProblem);
      return;
    }
    try {
      const recordId = await onSave({
        full_name: form.full_name.trim(),
        business_name: form.business_name.trim() || null,
        email: email || null,
        phone: form.phone.trim() || null,
        tin: form.tin.trim() || null,
        source: form.source,
        assigned_user_id: form.assigned_user_id || null,
        status: form.status,
        notes: form.notes.trim() || null,
        follow_up_at: form.follow_up_at ? new Date(form.follow_up_at).toISOString() : null,
      }, savedId ?? lead?.id);
      setSavedId(recordId);
      try {
        await customFields.save(recordId);
      } catch (error) {
        setErrorMessage(customFieldsSaveError("lead", error));
        return;
      }
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Lead could not be saved.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{lead ? "Edit lead" : "Add lead"}</DialogTitle>
          <DialogDescription>Capture the contact and set a clear next step. Customers are created only through the conversion review.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-lead-name">Contact name <span aria-hidden="true">*</span></Label>
              <Input id="crm-lead-name" autoComplete="name" required maxLength={160} value={form.full_name} onChange={(event) => update("full_name", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-lead-business">Company / business</Label>
              <Input id="crm-lead-business" autoComplete="organization" maxLength={200} value={form.business_name} onChange={(event) => update("business_name", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-lead-email">Email</Label>
              <Input id="crm-lead-email" type="email" autoComplete="email" maxLength={320} value={form.email} onChange={(event) => update("email", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-lead-phone">Phone</Label>
              <Input id="crm-lead-phone" type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={(event) => update("phone", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-lead-tin">Tax ID / TIN</Label>
              <Input id="crm-lead-tin" maxLength={80} value={form.tin} onChange={(event) => update("tin", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label>Lead source</Label>
              <Select value={form.source} onValueChange={(value) => update("source", value)}>
                <SelectTrigger aria-label="Lead source"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{sources.map((source) => <SelectItem key={source} value={source}>{source}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label>Lead status</Label>
              <Select value={form.status} onValueChange={(value) => update("status", value)}>
                <SelectTrigger aria-label="Lead status"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{statuses.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-lead-followup">Follow-up date</Label>
              <Input id="crm-lead-followup" type="datetime-local" value={form.follow_up_at} onChange={(event) => update("follow_up_at", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label>Assigned staff member</Label>
              {canAssign ? (
                <Select value={form.assigned_user_id || "unassigned"} onValueChange={(value) => update("assigned_user_id", value === "unassigned" ? "" : value)}>
                  <SelectTrigger aria-label="Assigned staff member"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectGroup>
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                    {members.map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}
                    {!members.some((member) => member.user_id === currentUserId) && <SelectItem value={currentUserId}>Me</SelectItem>}
                  </SelectGroup></SelectContent>
                </Select>
              ) : <Input value="Assigned to me" readOnly aria-label="Assigned staff member" />}
            </div>
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="crm-lead-notes">Notes</Label>
              <Textarea id="crm-lead-notes" maxLength={10000} rows={4} value={form.notes} onChange={(event) => update("notes", event.target.value)} />
            </div>
          </div>
          {customFields.section}
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending || customFields.isBusy}>
              {isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}
              {lead ? "Save changes" : "Create lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
