import { useEffect, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { customFieldsSaveError, useCrmCustomFieldsForm } from "@/hooks/useCrmCustomFieldsForm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
import type { CrmContact } from "@/integrations/supabase/appSchema";
import type { CrmContactInput } from "@/hooks/useCrm";
import type { CrmAssignmentTarget } from "@/hooks/useCrmAssignmentTargets";

export function CrmContactFormDialog({
  open, onOpenChange, contact, members, currentUserId, canAssign, isPending, onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact: CrmContact | null;
  members: CrmAssignmentTarget[];
  currentUserId: string;
  canAssign: boolean;
  isPending: boolean;
  /** Resolves to the saved contact's id. */
  onSave: (input: CrmContactInput, contactId?: string) => Promise<string>;
}) {
  const [form, setForm] = useState({
    customer_id: "", full_name: "", job_title: "", department: "", email: "", phone: "",
    assigned_user_id: currentUserId, is_primary: false, is_active: true, notes: "",
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Set once a new contact exists, so saving again updates it instead of adding a second one.
  const [savedId, setSavedId] = useState<string>();
  const customFields = useCrmCustomFieldsForm({ moduleKey: "contacts", open, recordId: contact?.id });
  useEffect(() => {
    if (!open) return;
    setErrorMessage(null);
    setSavedId(undefined);
    setForm({
      customer_id: contact?.customer_id ?? "", full_name: contact?.full_name ?? "",
      job_title: contact?.job_title ?? "", department: contact?.department ?? "",
      email: contact?.email ?? "", phone: contact?.phone ?? "",
      assigned_user_id: contact?.assigned_user_id ?? currentUserId,
      is_primary: contact?.is_primary ?? false, is_active: contact?.is_active ?? true,
      notes: contact?.notes ?? "",
    });
  }, [open, contact, currentUserId]);

  const update = <K extends keyof typeof form,>(field: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [field]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    if (!form.customer_id || !form.full_name.trim()) {
      setErrorMessage("Choose an account and enter the contact's full name.");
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
        customer_id: form.customer_id,
        full_name: form.full_name.trim(),
        job_title: form.job_title.trim() || null,
        department: form.department.trim() || null,
        email: email || null,
        phone: form.phone.trim() || null,
        assigned_user_id: form.assigned_user_id || null,
        is_primary: form.is_primary,
        is_active: form.is_active,
        notes: form.notes.trim() || null,
      }, savedId ?? contact?.id);
      setSavedId(recordId);
      try {
        await customFields.save(recordId);
      } catch (error) {
        setErrorMessage(customFieldsSaveError("contact", error));
        return;
      }
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Contact could not be saved.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{contact ? "Edit contact" : "Add contact"}</DialogTitle>
          <DialogDescription>Contacts are people linked to an existing customer account. The account record remains the source of truth for the business.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label>Customer account <span aria-hidden="true">*</span></Label>
              <CrmAsyncRecordSelect recordType="customer" value={form.customer_id} onValueChange={(value) => update("customer_id", value)} disabled={Boolean(contact)} placeholder="Search customer accounts" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-contact-name">Full name <span aria-hidden="true">*</span></Label>
              <Input id="crm-contact-name" required maxLength={160} autoComplete="name" value={form.full_name} onChange={(event) => update("full_name", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-contact-title">Job title</Label>
              <Input id="crm-contact-title" maxLength={160} value={form.job_title} onChange={(event) => update("job_title", event.target.value)} placeholder="e.g. Procurement Manager" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-contact-department">Department</Label>
              <Input id="crm-contact-department" maxLength={120} value={form.department} onChange={(event) => update("department", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-contact-email">Email</Label>
              <Input id="crm-contact-email" type="email" maxLength={320} autoComplete="email" value={form.email} onChange={(event) => update("email", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-contact-phone">Phone</Label>
              <Input id="crm-contact-phone" type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={(event) => update("phone", event.target.value)} />
            </div>
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label>Contact owner</Label>
              {canAssign ? (
                <Select value={form.assigned_user_id || "unassigned"} onValueChange={(value) => update("assigned_user_id", value === "unassigned" ? "" : value)}>
                  <SelectTrigger aria-label="Contact owner"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectGroup>
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                    {members.map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}
                    {currentUserId && !members.some((member) => member.user_id === currentUserId) && <SelectItem value={currentUserId}>Me</SelectItem>}
                  </SelectGroup></SelectContent>
                </Select>
              ) : <Input readOnly value="Assigned to me" aria-label="Contact owner" />}
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 rounded border-input" checked={form.is_primary} onChange={(event) => update("is_primary", event.target.checked)} />Primary contact for this account</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 rounded border-input" checked={form.is_active} onChange={(event) => update("is_active", event.target.checked)} />Active contact</label>
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="crm-contact-notes">Notes</Label>
              <Textarea id="crm-contact-notes" rows={3} maxLength={10000} value={form.notes} onChange={(event) => update("notes", event.target.value)} />
            </div>
          </div>
          {customFields.section}
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isPending || customFields.isBusy || !form.customer_id}>
              {isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}
              {contact ? "Save changes" : "Create contact"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
