import { useState } from "react";
import { Loader2, MailPlus, MoreHorizontal, Plus, Search, Send, Settings, Users, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useInviteTeamMember, useRemoveTeamMember, useRevokeTeamInvitation, useSetTeamRole, useTeam } from "@/hooks/useCompanyData";
import { useHandOverWork, useMemberWork, useSetCrmLevel, useTeamCrmAccess, type MemberWork } from "@/hooks/useTeamWork";
import { ProTag } from "@/components/plan/ProTag";
import { usePlan } from "@/hooks/usePlan";
import { currentPeople } from "@/lib/crm/listViews";
import { dayCount } from "@/lib/crm/when";
import { teamRoleLabels, tenantRoles, type TeamInvitation, type TeamMember, type TenantRole } from "@/lib/tenantAdmin";
import { crmChoice, crmChoices, roleCan, type CrmLevel } from "@/lib/teamAccess";
import { cn } from "@/lib/utils";

const isTenantRole = (role: string): role is TenantRole => tenantRoles.some((item) => item === role);
const nameOf = (person: Pick<TeamMember, "display_name" | "email">) => person.display_name || person.email || "Team member";
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : "That didn’t work. Refresh the page and try again.";

function inviteEnds(invitation: TeamInvitation, now = Date.now()) {
  const ends = invitation.expires_at ? Date.parse(invitation.expires_at) : NaN;
  if (Number.isNaN(ends)) return { expired: false, words: "Waiting for them to accept" };
  if (ends <= now) return { expired: true, words: "This invitation has run out" };
  const days = Math.floor((ends - now) / 86_400_000);
  return { expired: false, words: days < 1 ? "Runs out in less than a day" : `Runs out in ${dayCount(days)}` };
}

const count = (list: string[], one: string, many: string) => list.length > 0 ? [`${list.length} ${list.length === 1 ? one : many}`] : [];
function workWords(work: MemberWork) {
  const parts = [...count(work.leads, "lead", "leads"), ...count(work.contacts, "contact", "contacts"), ...count(work.deals, "open deal", "open deals"), ...count(work.activities, "planned activity", "planned activities")];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "";
}

export default function Team() {
  const { companyId, user, roles, isSuperAdmin } = useAuth();
  // Reset dialogs and form state when the authenticated tenant changes.
  return <TeamContent key={`${user?.id}:${companyId}`} userId={user?.id ?? null} canManage={!!companyId && (isSuperAdmin || roles.includes("company_admin"))} />;
}

function TeamContent({ canManage, userId }: { canManage: boolean; userId: string | null }) {
  const team = useTeam();
  const setRole = useSetTeamRole();
  // Sales access is part of Pro, so on Basic it is marked and nothing is asked about it.
  const { pro, locked } = usePlan();
  const crm = useTeamCrmAccess(canManage && pro);
  const setCrm = useSetCrmLevel();
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [cancelling, setCancelling] = useState<TeamInvitation | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = setRole.isPending || setCrm.isPending || team.isFetching;

  // Someone whose access was removed is no longer part of the team, so the page never lists them.
  const everyone = currentPeople(team.data?.members).slice().sort((a, b) => Number(b.user_id === userId) - Number(a.user_id === userId) || nameOf(a).localeCompare(nameOf(b)));
  const people = everyone.filter((person) => `${person.email ?? ""} ${person.display_name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const invitations = team.data?.invitations ?? [];

  const changeRole = async (person: TeamMember, next: TenantRole, undo = true) => {
    const before = person.role;
    setError(null);
    try {
      await setRole.mutateAsync({ user_id: person.user_id, role: next });
      toast.success(`${nameOf(person)} is now ${teamRoleLabels[next]}`, undo && isTenantRole(before) ? { action: { label: "Undo", onClick: () => void changeRole({ ...person, role: next }, before, false) } } : undefined);
    } catch (cause) { setError(messageOf(cause)); }
  };

  const changeCrm = async (person: TeamMember, level: CrmLevel) => {
    const label = crmChoices(person.role).find((choice) => choice.level === level)?.label;
    setError(null);
    try {
      await setCrm.mutateAsync({ userId: person.user_id, level, held: crm.data?.[person.user_id] });
      toast.success(`${nameOf(person)}’s CRM access is now “${label}”`);
    } catch (cause) { setError(messageOf(cause)); }
  };
  const canDo: Array<{ icon: LucideIcon; label: string; who: TeamMember[] }> = [
    { icon: Send, label: "Can send invoices to NRS", who: everyone.filter((person) => person.role === "company_admin" || person.role === "finance_officer") },
    // Without the CRM answer this list could leave someone out, so it is not shown at all.
    ...(pro && crm.data ? [{ icon: Users, label: "Can manage all of CRM", who: everyone.filter((person) => person.role === "company_admin" || crm.data[person.user_id]?.includes("crm_admin")) }] : []),
    { icon: Settings, label: "Can change settings and access", who: everyone.filter((person) => person.role === "company_admin") },
  ];

  if (!canManage) {
    return <div><PageHeader title="Team" /><p className="p-6 text-sm text-muted-foreground">Only a company admin can see and manage the team.</p></div>;
  }
  return (
    <div>
      <PageHeader title="Team" description="The people who can sign in to your company, and what each of them can open and change." actions={<Button size="sm" className="gap-1.5" onClick={() => setInviting(true)}><Plus className="h-4 w-4" />Invite someone</Button>} />
      <div className="space-y-4 p-6">
        {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p>}
        {team.isError ? (
          <div role="alert" className="space-y-3 rounded-2xl border border-border bg-card p-6 text-sm"><p className="text-destructive">{team.error.message}</p><Button variant="outline" size="sm" onClick={() => void team.refetch()}>Try again</Button></div>
        ) : team.isLoading ? (
          <p className="flex items-center p-6 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading your team…</p>
        ) : <>
          <section aria-label="Who can do what" className="panel-in grid gap-2.5 rounded-2xl bg-gradient-brand p-4 text-white shadow-elegant-lg md:grid-flow-col md:auto-cols-fr">
            {canDo.map(({ icon: Icon, label, who }) => (
              <div key={label} className="min-w-0 rounded-xl bg-white/10 px-4 py-3">
                <h2 className="flex items-center gap-2 text-sm font-medium"><Icon aria-hidden className="h-4 w-4 shrink-0" />{label}</h2>
                <p className="mt-2 flex min-w-0 items-center gap-2.5 font-semibold" title={who.map(nameOf).join(", ")}>
                  <span className="flex shrink-0 -space-x-1">{who.slice(0, 4).map((person) => <CrmAvatar key={person.id} name={nameOf(person)} small className="ring-2 ring-white" />)}</span>
                  <span className="truncate">{who.length === 0 ? "Nobody" : who.length === 1 ? who[0].user_id === userId ? "Only you" : nameOf(who[0]) : `${who.length} people`}</span>
                </p>
              </div>
            ))}
          </section>

          <section aria-labelledby="team-people" className="rounded-2xl border border-border bg-card shadow-elegant-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <h2 id="team-people" className="font-semibold">People <span className="ml-1 text-sm font-normal text-muted-foreground">{everyone.length}</span></h2>
              {everyone.length > 5 && <div className="relative w-full sm:w-64"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search people" placeholder="Search by name or email" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 pl-9" /></div>}
            </div>
            {people.length === 0 && <p className="border-t border-border px-5 py-8 text-center text-sm text-muted-foreground">Nobody matches “{search}”.</p>}
            {people.length > 0 && <div aria-hidden className={cn(ROW, "hidden border-t border-border bg-muted/40 py-2 text-xs font-medium text-muted-foreground lg:grid")}><span>Person</span><span>{locked ? "Invoices" : "Invoices and accounts"}</span><span className="flex items-center gap-2">CRM{locked && <ProTag />}</span></div>}
            <ul>{people.map((person) => {
              const self = person.user_id === userId;
              const choices = crmChoices(person.role);
              const held = crm.data?.[person.user_id];
              const current = held && crmChoice(person.role, held);
              return (
                <li key={person.id} className={cn(ROW, "grid items-center gap-y-2 border-t border-border py-3")}>
                  <div className="flex min-w-0 items-center gap-3 pr-10 lg:pr-0"><CrmAvatar name={nameOf(person)} className="h-10 w-10 text-sm" /><div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-semibold"><span className="truncate">{nameOf(person)}</span>{self && <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">You</span>}</p>
                    {person.email && person.display_name && <p className="truncate text-sm text-muted-foreground" title={person.email}>{person.email}</p>}
                  </div></div>
                  {isTenantRole(person.role)
                    ? <Picker options={ROLE_OPTIONS} value={person.role} onChange={(next) => void changeRole(person, next)} disabled={busy || self} title={self ? "Another company admin can change your role" : undefined} label={`Role for ${nameOf(person)}`} className="h-9" />
                    : <span className="text-sm text-muted-foreground">{teamRoleLabels[person.role] ?? "Team member"}</span>}
                  <div className="min-w-0 text-sm">
                    {locked ? <span className="text-muted-foreground lg:px-3">Part of Pro</span>
                      : person.role === "company_admin" ? <span className="text-muted-foreground lg:px-3">All of CRM</span>
                      : choices.length === 0 ? null
                      : crm.isLoading ? <span className="text-muted-foreground lg:px-3">Checking…</span>
                      : !current ? <span className="text-muted-foreground lg:px-3">Couldn’t check. Refresh to try again.</span>
                      : <Picker value={current.level} options={choices.map(({ level, label, can }) => ({ value: level, label, can }))} onChange={(next) => void changeCrm(person, next)} disabled={busy || self} label={`CRM access for ${nameOf(person)}`} className="h-9" />}
                    {current?.level === "sales_manager" && <Link to="/app/crm/setup?section=users&panel=teams" className="mt-1 inline-block text-xs font-medium text-primary hover:underline lg:px-3">Choose their sales team</Link>}
                  </div>
                  {!self && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="absolute right-3 top-3.5 h-9 w-9 lg:static" disabled={busy} aria-label={`More for ${nameOf(person)}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end"><DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setRemoving(person)}>Remove from team</DropdownMenuItem></DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              );
            })}</ul>
          </section>

          {invitations.length > 0 && (
            <section aria-labelledby="team-waiting" className="rounded-2xl border border-border bg-card shadow-elegant-sm">
              <h2 id="team-waiting" className="px-5 pb-2 pt-4 font-semibold">Waiting to join <span className="ml-1 text-sm font-normal text-muted-foreground">{invitations.length}</span></h2>
              <ul>{invitations.map((invitation) => {
                const ends = inviteEnds(invitation);
                return (
                  <li key={invitation.id} className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
                    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-800"><MailPlus className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1"><p className="break-all text-sm font-semibold">{invitation.email}</p><p className="text-sm text-muted-foreground">{teamRoleLabels[invitation.role] ?? "Team member"} · <span className={cn(ends.expired && "font-medium text-destructive")}>{ends.words}</span></p></div>
                    <Button variant="outline" size="sm" disabled={busy} aria-label={`Cancel the invitation to ${invitation.email}`} onClick={() => setCancelling(invitation)}>Cancel invitation</Button>
                  </li>
                );
              })}</ul>
            </section>
          )}
        </>}
      </div>
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      {removing && <RemoveDialog sales={!locked} person={removing} held={crm.data?.[removing.user_id]} others={everyone.filter((person) => person.user_id !== removing.user_id)} userId={userId} onClose={() => setRemoving(null)} />}
      {cancelling && <CancelInvitationDialog invitation={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

const ROW = "relative gap-x-4 px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_minmax(0,14rem)_2.25rem]";

interface PickerProps<T extends string> { value: T; options: Array<{ value: T; label: string; can: string }>; onChange: (value: T) => void; disabled?: boolean; label: string; title?: string; className?: string }
/** A list where every choice says in words what it lets the person do. */
function Picker<T extends string>({ value, options, onChange, disabled, label, title, className }: PickerProps<T>) {
  return (
    <Select value={value} onValueChange={(next) => { const picked = options.find((option) => option.value === next); if (picked && next !== value) onChange(picked.value); }} disabled={disabled}>
      <SelectTrigger aria-label={label} title={title} className={className}><SelectValue>{options.find((option) => option.value === value)?.label}</SelectValue></SelectTrigger>
      <SelectContent className="max-w-[min(22rem,calc(100vw-2rem))]">{options.map((option) => <SelectItem key={option.value} value={option.value} className="py-2"><span className="block font-medium">{option.label}</span><span className="block text-xs opacity-80">{option.can}</span></SelectItem>)}</SelectContent>
    </Select>
  );
}
const ROLE_OPTIONS: PickerProps<TenantRole>["options"] = tenantRoles.map((role) => ({ value: role, label: teamRoleLabels[role], can: roleCan[role] }));

const DIALOG = "max-w-[calc(100%-2rem)] sm:max-w-lg";
const Problem = ({ text }: { text: string | null }) => text ? <p role="alert" className="text-sm text-destructive">{text}</p> : null;

function InviteDialog({ onClose }: { onClose: () => void }) {
  const invite = useInviteTeamMember();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<TenantRole>("staff_user");
  const [error, setError] = useState<string | null>(null);
  const busy = invite.isPending;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className={DIALOG}>
        <DialogHeader><DialogTitle>Invite someone</DialogTitle><DialogDescription>We email them a link to join. Someone who already has a sign-in is added straight away.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={async (event) => {
          event.preventDefault(); setError(null);
          try {
            await invite.mutateAsync({ email: email.trim(), display_name: name.trim(), role });
            toast.success(`${name.trim() || email.trim()} has been invited`);
            onClose();
          } catch (cause) { setError(messageOf(cause)); }
        }}>
          <div className="space-y-2"><Label htmlFor="team-email">Email</Label><Input id="team-email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} /></div>
          <div className="space-y-2"><Label htmlFor="team-name">Name</Label><Input id="team-name" value={name} onChange={(event) => setName(event.target.value)} disabled={busy} /></div>
          <div className="space-y-2"><Label>Role</Label><Picker options={ROLE_OPTIONS} value={role} onChange={(next) => setRole(next)} disabled={busy} label="Role" className="w-full" /><p className="text-sm text-muted-foreground">{roleCan[role]}{role !== "company_admin" && " You can set their CRM access here once they join."}</p></div>
          <Problem text={error} />
          <DialogFooter><Button variant="outline" type="button" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send invitation</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ sales, person, held, others, userId, onClose }: { sales: boolean; person: TeamMember; held?: string[]; others: TeamMember[]; userId: string | null; onClose: () => void }) {
  const remove = useRemoveTeamMember();
  const handOver = useHandOverWork();
  const setCrm = useSetCrmLevel();
  const work = useMemberWork(sales ? person.user_id : null);
  const [to, setTo] = useState(others.find((other) => other.user_id === userId)?.user_id ?? others[0]?.user_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const words = work.data ? workWords(work.data) : "";
  const busy = remove.isPending || handOver.isPending || setCrm.isPending;
  const name = nameOf(person);
  const confirm = async () => {
    setError(null);
    try {
      if (work.data && words) await handOver.mutateAsync({ work: work.data, to });
    } catch (cause) { setError(`${name} was not removed, because their work could not all be handed over. ${messageOf(cause)}`); return; }
    try {
      // Cleared first, so someone invited back later never gets their old CRM access with it.
      if (sales) await setCrm.mutateAsync({ userId: person.user_id, level: "role", held });
      await remove.mutateAsync({ user_id: person.user_id });
      toast.success(`${name} has been removed`);
      onClose();
    } catch (cause) { setError(messageOf(cause)); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className={DIALOG}>
        <DialogHeader><DialogTitle>Remove {name} from your team?</DialogTitle><DialogDescription>They lose access to this company and are taken off your team list. What they did before stays in your records.</DialogDescription></DialogHeader>
        {work.isLoading && <p className="flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking what they look after…</p>}
        {work.isError && <p className="text-sm text-muted-foreground">We couldn’t check which leads and deals they look after. You can still remove them.</p>}
        {words && <div className="space-y-2 rounded-xl bg-muted/50 p-4"><p className="text-sm">{name} looks after <b className="font-semibold">{words}</b>.</p>
          <Label>Give their work to</Label>
          <Select value={to} onValueChange={setTo} disabled={busy}><SelectTrigger aria-label="Give their work to"><SelectValue /></SelectTrigger><SelectContent>{others.map((other) => <SelectItem key={other.user_id} value={other.user_id}>{other.user_id === userId ? "Me" : nameOf(other)}</SelectItem>)}</SelectContent></Select>
        </div>}
        <Problem text={error} />
        <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Keep them</Button><Button variant="destructive" disabled={busy || work.isLoading || Boolean(words && !to)} onClick={() => void confirm()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{words ? "Hand over and remove" : "Remove from team"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelInvitationDialog({ invitation, onClose }: { invitation: TeamInvitation; onClose: () => void }) {
  const revoke = useRevokeTeamInvitation();
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !revoke.isPending) onClose(); }}>
      <DialogContent className={DIALOG}>
        <DialogHeader><DialogTitle>Cancel this invitation?</DialogTitle><DialogDescription className="break-words">The link we sent to {invitation.email} will stop working.</DialogDescription></DialogHeader>
        <Problem text={error} />
        <DialogFooter><Button variant="outline" disabled={revoke.isPending} onClick={onClose}>Keep it</Button><Button variant="destructive" disabled={revoke.isPending} onClick={async () => {
          setError(null);
          try { await revoke.mutateAsync({ invitation_id: invitation.id }); toast.success("Invitation cancelled"); onClose(); } catch (cause) { setError(messageOf(cause)); }
        }}>{revoke.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Yes, cancel it</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
