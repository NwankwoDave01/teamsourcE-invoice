import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUpsertCrmAccountProfile } from "@/hooks/useCrmEnterprise";
import type { CrmAccountProfile } from "@/integrations/supabase/appSchema";

const CLASSIFICATIONS: CrmAccountProfile["classification"][] = ["Standard", "SMB", "Mid-Market", "Enterprise", "Partner", "Government"];

/** Mount only while open, so the form always starts from the saved details. */
export function CrmAccountProfileDialog({ accountId, profile, onClose }: { accountId: string; profile: CrmAccountProfile | undefined; onClose: () => void }) {
  const upsertProfile = useUpsertCrmAccountProfile();
  const [industry, setIndustry] = useState(profile?.industry ?? "");
  const [website, setWebsite] = useState(profile?.website ?? "");
  const [classification, setClassification] = useState<CrmAccountProfile["classification"]>(profile?.classification ?? "Standard");

  const save = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await upsertProfile.mutateAsync({ customer_id: accountId, industry: industry.trim() || null, website: website.trim() || null, classification });
      toast.success("Account details updated");
      onClose();
    } catch {
      toast.error("Account details couldn’t be saved", { description: "Check your access and try again." });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Edit CRM details</DialogTitle><DialogDescription>These help your sales team only. Billing details stay as they are.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void save(event)}>
          <div className="space-y-2"><Label htmlFor="crm-account-industry">Industry</Label><Input id="crm-account-industry" value={industry} onChange={(event) => setIndustry(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="crm-account-website">Website</Label><Input id="crm-account-website" value={website} onChange={(event) => setWebsite(event.target.value)} /></div>
          <div className="space-y-2">
            <Label htmlFor="crm-account-classification">Classification</Label>
            <Select value={classification} onValueChange={(value) => setClassification(value as CrmAccountProfile["classification"])}>
              <SelectTrigger id="crm-account-classification"><SelectValue /></SelectTrigger>
              <SelectContent>{CLASSIFICATIONS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={upsertProfile.isPending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
