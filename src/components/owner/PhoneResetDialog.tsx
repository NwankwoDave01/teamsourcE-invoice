import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Problem } from "@/components/accounting/AccountingLook";
import { PhoneCode } from "@/components/owner/PhoneCode";
import { FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { phoneResetProblem, usePhoneReset } from "@/hooks/useOwner";
import type { OwnerPhoneRequest } from "@/integrations/supabase/appSchema";

type Target = { person: { id: string; name: string } } | { request: OwnerPhoneRequest };

/** Two super admins are needed: one asks here, and another one agrees here. */
export function PhoneResetDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const reset = usePhoneReset();
  const agreeing = "request" in target;
  const name = agreeing ? target.request.person : target.person.name;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!agreeing && reason.trim().length < 10) return setProblem("Say how you checked it is really them.");
    if (code.length !== 6) return setProblem("Type the 6 numbers from your own phone.");
    setProblem(null);
    try {
      await reset.mutateAsync(agreeing ? { action: "approve", requestId: target.request.id, code } : { action: "request", targetUserId: target.person.id, reason: reason.trim(), code });
      toast.success(agreeing ? `${name} can set up a new phone` : "Another super admin now has to agree");
      onClose();
    } catch (error) { setProblem(phoneResetProblem(error)); setCode(""); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !reset.isPending) onClose(); }}>
      <DialogContent className="max-h-[94svh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name} lost their phone</DialogTitle>
          <DialogDescription>{agreeing ? "If you agree, their old phone stops working and they are signed out everywhere. They set up a new phone when they next sign in."
            : "Call them first, on a number you already know. Another super admin then has to agree within 30 minutes."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          {agreeing ? <div className="rounded-lg border border-border bg-card px-4 py-3 text-sm"><p className="text-muted-foreground">{target.request.asked_by} asked, and checked this way:</p><p className="mt-1 break-words">{target.request.reason}</p></div>
            : <FormField label="How did you check it is them?">{(id) => <Textarea id={id} value={reason} minLength={10} maxLength={500} rows={2} onChange={(event) => setReason(event.target.value)} />}</FormField>}
          <FormField label="Your own phone code">{(id) => <PhoneCode id={id} value={code} onChange={setCode} disabled={reset.isPending} />}</FormField>
          <Problem text={problem} />
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={reset.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={reset.isPending}>{reset.isPending && <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />}{agreeing ? "Agree and reset" : "Ask another super admin"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
