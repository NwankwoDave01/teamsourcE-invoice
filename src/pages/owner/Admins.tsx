import { useState, type FormEvent } from "react";
import { Loader2, ShieldCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { CARD, HuePill, PageLoading, Problem } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { ChangeLines, dateWords, ListCard, OwnerPage } from "@/components/owner/OwnerLook";
import { FormField } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAddAdmin, useOwnerAdmins, useRemoveAdmin } from "@/hooks/useOwner";
import type { OwnerAdmin } from "@/integrations/supabase/appSchema";
import { planError } from "@/lib/plan";
import { cn } from "@/lib/utils";

const HEAD = "whitespace-nowrap border-b border-border px-5 py-3 text-left text-sm font-medium text-muted-foreground";
const CELL = "border-b border-border px-5 py-3 text-sm";

export default function OwnerAdmins() {
  const query = useOwnerAdmins();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<OwnerAdmin | null>(null);
  const joined = query.data?.admins.filter((admin) => admin.joined).length ?? 0;
  return (
    <OwnerPage title="Super admins" actions={<Button className="gap-2" disabled={!query.data} onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" />Add a super admin</Button>}>
      {!query.data ? <div className={CARD}>{query.isError ? <LoadError subject="the super admins" onRetry={() => void query.refetch()} retrying={query.isFetching} /> : <PageLoading />}</div> : <>
        <div className={cn(CARD, "relative overflow-x-auto")}>
          <table className="w-full min-w-[44rem] border-separate border-spacing-0">
            <thead><tr>{["Person", "Two-step sign-in", "Last signed in"].map((label) => <th key={label} scope="col" className={HEAD}>{label}</th>)}<th scope="col" className={HEAD}><span className="sr-only">Remove</span></th></tr></thead>
            <tbody>{query.data.admins.map((admin) => (
              <tr key={admin.id}>
                <td className={CELL}><span className="flex items-center gap-3"><CrmAvatar name={admin.name} /><span className="min-w-0"><span className="block font-semibold">{admin.name}{admin.you && <span className="ml-2 font-normal text-muted-foreground">You</span>}</span><span className="block break-all text-muted-foreground">{admin.email}</span></span></span></td>
                <td className={CELL}>{admin.joined ? <HuePill hue="green" label="On" /> : <><HuePill hue="orange" label="Waiting to join" />{!admin.has_account && <span className="mt-1 block max-w-60 text-muted-foreground">Needs a TS-360 sign-in first</span>}</>}</td>
                <td className={cn(CELL, "text-muted-foreground")}>{admin.last_seen_at ? dateWords(admin.last_seen_at) : "Not yet"}</td>
                <td className={cn(CELL, "text-right")}>{!admin.you && (!admin.joined || joined > 1) && <Button size="sm" variant="outline" aria-label={`${admin.joined ? "Remove" : "Cancel"}: ${admin.name}`} onClick={() => setRemoving(admin)}>{admin.joined ? "Remove" : "Cancel"}</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className={cn(CARD, "flex gap-3 px-5 py-4 text-sm text-muted-foreground")}><ShieldCheck aria-hidden className="h-5 w-5 shrink-0 text-success" />Everyone here can change plans, prices and super admins. They all need two-step sign-in, and the last one can’t be removed.</p>
        <ListCard title="What was changed"><ChangeLines changes={query.data.changes} empty="Nothing has been changed yet." /></ListCard>
      </>}
      {adding && <AddDialog onClose={() => setAdding(false)} />}
      {removing && <RemoveDialog admin={removing} onClose={() => setRemoving(null)} />}
    </OwnerPage>
  );
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const add = useAddAdmin();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    try { await add.mutateAsync({ email: email.trim(), name: name.trim() }); toast.success(`${name.trim()} can now join`); onClose(); }
    catch (error) { setProblem(planError(error)); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !add.isPending) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add a super admin</DialogTitle><DialogDescription>They will be able to change every company’s plan, the prices and this list.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <FormField label="Name">{(id) => <Input id={id} required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />}</FormField>
          <FormField label="Email">{(id) => <Input id={id} type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />}</FormField>
          <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm">We don’t send them an email. Give them the link to this page yourself. They sign in with their usual TS-360 email and password. If they don’t have one yet, invite them from your company’s Team page first.</p>
          <Problem text={problem} />
          <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" disabled={add.isPending}>{add.isPending && <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />}Add super admin</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ admin, onClose }: { admin: OwnerAdmin; onClose: () => void }) {
  const remove = useRemoveAdmin();
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = async () => {
    setProblem(null);
    try { await remove.mutateAsync(admin.id); toast.success(`${admin.name} is no longer a super admin`); onClose(); }
    catch (error) { setProblem(planError(error)); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !remove.isPending) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{admin.joined ? `Remove ${admin.name}?` : `Cancel for ${admin.name}?`}</DialogTitle><DialogDescription>{admin.joined ? "They can’t open this dashboard any more, starting now. Their own company sign-in is not touched." : "They won’t be able to join. You can add them again later."}</DialogDescription></DialogHeader>
        <Problem text={problem} />
        <DialogFooter className="gap-2"><Button variant="outline" disabled={remove.isPending} onClick={onClose}>Keep them</Button><Button variant="destructive" disabled={remove.isPending} onClick={() => void confirm()}>{remove.isPending && <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />}{admin.joined ? "Remove" : "Cancel their place"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
