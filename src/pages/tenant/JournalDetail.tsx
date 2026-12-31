import { useMemo, useState } from "react";
import { ArrowLeft, Check, Loader2, Pencil, Send, Undo2, X } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { BLUE_PANEL, CARD, PageLoading, Problem } from "@/components/accounting/AccountingLook";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingJournal, useAccountingPeriods, useAccountingSettings, useFinishJournal, useRejectJournal, useReverseJournal } from "@/hooks/useAccountingOperations";
import { useChartOfAccounts } from "@/hooks/useAccountingChartOfAccounts";
import { useEntryPeople } from "@/hooks/useLedger";
import { dayWords, isoDay, openPeriodFor } from "@/lib/accounting/calendar";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { accountingProblem, auditReason, auditWords, ENTRY_STATUS, entryKind, entryReference, entryTitle, money, placesFor } from "@/lib/accounting/words";
import type { AccountingJournalStatus } from "@/integrations/supabase/appSchema";
import { cn } from "@/lib/utils";

const ON_BLUE = "bg-white text-primary hover:bg-white/90 focus-visible:ring-white focus-visible:ring-offset-primary";
const GLASS = "border border-white/40 bg-white/10 text-white hover:bg-white/20 hover:text-white focus-visible:ring-white focus-visible:ring-offset-primary";

export default function JournalDetail() {
  const { journalId } = useParams<{ journalId: string }>();
  const { companyId, roles } = useAuth();
  if (!companyId || !journalId || !canManageAccounting(roles)) return <Navigate to="/app/dashboard" replace />;
  return <Entry key={`${companyId}:${journalId}`} companyId={companyId} journalId={journalId} />;
}

function Entry({ companyId, journalId }: { companyId: string; journalId: string }) {
  const { user } = useAuth();
  const journalQuery = useAccountingJournal(journalId);
  const settingsQuery = useAccountingSettings();
  const periodsQuery = useAccountingPeriods();
  const accountsQuery = useChartOfAccounts();
  const nameOf = useEntryPeople();
  const finish = useFinishJournal();
  const reject = useRejectJournal();
  const reverse = useReverseJournal();
  const [asking, setAsking] = useState<"finish" | "reject" | "reverse" | null>(null);
  const [reason, setReason] = useState("");
  const [day, setDay] = useState(() => isoDay(new Date()));
  const [problem, setProblem] = useState<string | null>(null);
  const accounts = useMemo(() => new Map((accountsQuery.data ?? []).map((account) => [account.id, account])), [accountsQuery.data]);

  const needed = [journalQuery, settingsQuery, periodsQuery, accountsQuery];
  const back = <Button asChild variant="outline" size="sm" className="gap-1.5"><Link to="/app/accounting/journals"><ArrowLeft className="h-4 w-4" />All entries</Link></Button>;
  const detail = journalQuery.data?.journal.company_id === companyId ? journalQuery.data : undefined;
  if (!detail) {
    const missing = journalQuery.isSuccess || (journalQuery.isError && /not found/i.test(journalQuery.error.message));
    return <div><PageHeader title="Journal entry" actions={back} /><div className="p-4 md:p-6"><div className={CARD}>{missing ? <p className="px-6 py-12 text-center text-sm font-semibold">This entry is not in your accounts.</p>
      : needed.some((query) => query.isError) ? <LoadError subject="this entry" onRetry={() => needed.forEach((query) => void query.refetch())} retrying={needed.some((query) => query.isFetching)} /> : <PageLoading />}</div></div></div>;
  }
  if (needed.some((query) => query.isLoading)) return <PageLoading />;

  const { journal, lines, audit } = detail;
  const { status } = journal;
  // Without the settings we can't tell, so assume the stricter rule. The final say is never this page's.
  const secondPerson = settingsQuery.data?.require_separate_approver ?? true;
  const currency = journal.currency ?? settingsQuery.data?.base_currency ?? "NGN";
  const places = placesFor(lines.flatMap((line) => [Number(line.debit), Number(line.credit)]), settingsQuery.data?.decimal_places ?? 2);
  const cash = (value: number | string) => Number(value) ? money(Number(value), currency, places) : "";
  const total = (side: "debit" | "credit") => lines.reduce((sum, line) => sum + Math.round(Number(line[side] || 0) * 10000), 0) / 10000;
  const kind = entryKind(journal);
  const title = entryTitle(journal.description);
  const reference = entryReference(journal);
  const mine = journal.created_by === user?.id || journal.submitted_by === user?.id;
  const blocked = !secondPerson ? null
    : status === "submitted" && mine ? "Someone else must approve this, because you wrote it."
    : status === "approved" && journal.approved_by === user?.id ? "Someone else must add this to the accounts, because you approved it." : null;
  const sentBackWhy = status === "rejected" ? audit.map((event) => event.action === "journal.rejected" ? auditReason(event) : null).find(Boolean) : null;
  const undoneBy = kind === "undo" ? journal.reversal_of_journal_id : null;
  const month = openPeriodFor(periodsQuery.data ?? [], day);
  const busy = finish.isPending || reject.isPending || reverse.isPending;
  const people = [["Written by", journal.created_by], ["Approved by", journal.approved_by], ["Added by", journal.posted_by]] as const;

  const steps: Partial<Record<AccountingJournalStatus, { button: string; title: string; note: string; done: string }>> = {
    draft: secondPerson ? { button: "Send for approval", title: "Send this for approval?", note: "Someone else checks it. You can’t change it while it waits.", done: "Sent for approval" }
      : { button: "Add to accounts", title: "Add this to your accounts?", note: "It counts in your figures straight away. It can’t be changed after that, only taken back out.", done: "Added to your accounts" },
    submitted: secondPerson ? { button: "Approve", title: "Approve this entry?", note: "You have checked the accounts and amounts. Someone else then adds it to the accounts.", done: "Approved" }
      : { button: "Approve and add", title: "Approve this and add it to your accounts?", note: "It counts in your figures straight away. It can’t be changed after that, only taken back out.", done: "Added to your accounts" },
    approved: { button: "Add to accounts", title: "Add this to your accounts?", note: "It counts in your figures straight away. It can’t be changed after that, only taken back out.", done: "Added to your accounts" },
  };
  if (status === "rejected") steps.rejected = { ...steps.draft!, button: secondPerson ? "Send again" : "Add to accounts" };
  const next = steps[status];
  const open = (what: typeof asking) => { setProblem(null); setReason(""); setDay(isoDay(new Date())); setAsking(what); };
  const run = async (act: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setProblem(null);
    try { await act(); toast.success(done); setAsking(null); } catch (error) { setProblem(accountingProblem(error)); }
  };
  const why = reason.trim();

  return (
    <div>
      <PageHeader title={title} description={[journal.journal_number, reference && `Reference ${reference}`].filter(Boolean).join(" · ") || undefined} actions={back} />
      <div className="space-y-4 p-4 md:p-6">
        <section aria-label="Where this entry stands" className={cn(BLUE_PANEL, "flex flex-wrap items-center gap-x-8 gap-y-4")}>
          <div className="min-w-0"><p className="text-sm text-white/90">{dayWords(journal.journal_date)}</p><p className="text-3xl font-semibold tabular-nums">{money(total("debit"), currency, places)}</p></div>
          <div className="min-w-0 flex-1 basis-60 text-sm"><p className="text-base font-semibold">{ENTRY_STATUS[status].label}</p>
            <p className="text-white/90">{blocked ?? (sentBackWhy ? `Why: ${sentBackWhy}` : status === "draft" ? "It doesn’t count in your figures yet." : status === "submitted" ? "Check the accounts and amounts below." : status === "approved" ? "One step left: add it to your accounts." : status === "rejected" ? "It doesn’t count in your figures." : status === "reversed" ? "Another entry undid it, so together they come to nothing." : kind === "invoice" ? "Added by itself when the invoice was signed." : kind === "payment" ? "Added by itself from the payment." : "It counts in your figures.")}</p></div>
          <div className="flex flex-wrap gap-2">
            {status === "draft" && <Button asChild size="sm" className={cn(GLASS, "gap-1.5")}><Link to={`/app/accounting/journals/${journal.id}/edit`}><Pencil className="h-4 w-4" />Change</Link></Button>}
            {status === "rejected" && <Button asChild size="sm" className={GLASS}><Link to={`/app/accounting/journals/new?copy=${journal.id}`}>Make a corrected copy</Link></Button>}
            {status === "submitted" && <Button size="sm" className={cn(GLASS, "gap-1.5")} disabled={busy} onClick={() => open("reject")}><X className="h-4 w-4" />Send back</Button>}
            {next && <Button size="sm" className={cn(ON_BLUE, "gap-1.5")} disabled={busy || Boolean(blocked)} onClick={() => open("finish")}>{status === "draft" && secondPerson ? <Send className="h-4 w-4" /> : <Check className="h-4 w-4" />}{next.button}</Button>}
            {kind === "invoice" && journal.source_record_id && <Button asChild size="sm" className={GLASS}><Link to={`/app/invoices/${journal.source_record_id}`}>Open the invoice</Link></Button>}
            {undoneBy && <Button asChild size="sm" className={GLASS}><Link to={`/app/accounting/journals/${undoneBy}`}>See the entry it undid</Link></Button>}
            {status === "posted" && kind !== "year-end" && <Button size="sm" className={cn(GLASS, "gap-1.5")} disabled={busy} onClick={() => open("reverse")}><Undo2 className="h-4 w-4" />Take it back out</Button>}
          </div>
        </section>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <section aria-label="The two sides" className={cn(CARD, "overflow-x-auto")}>
            <table className="w-full min-w-[520px] text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-5 py-2.5 font-medium">Account</th><th scope="col" className="px-3 py-2.5 text-right font-medium">Debit</th><th scope="col" className="px-5 py-2.5 text-right font-medium">Credit</th></tr></thead>
              <tbody>{lines.slice().sort((a, b) => (a.line_number ?? 0) - (b.line_number ?? 0)).map((line, index) => { const account = accounts.get(line.account_id); const note = entryTitle(line.description ?? ""); return (
                <tr key={line.id ?? index} className="border-b border-border/70 last:border-0"><td className="px-5 py-3"><span className="font-semibold">{account?.account_name ?? "Account not found"}</span> <span className="text-muted-foreground">{account?.account_code}</span>{line.description && note !== title && <span className="block text-muted-foreground">{note}</span>}</td><td className="px-3 py-3 text-right tabular-nums">{cash(line.debit)}</td><td className="px-5 py-3 text-right tabular-nums">{cash(line.credit)}</td></tr>
              ); })}</tbody>
              <tfoot className="border-t border-border bg-muted/50 font-semibold"><tr><td className="px-5 py-2.5">Total</td><td className="px-3 py-2.5 text-right tabular-nums">{cash(total("debit"))}</td><td className="px-5 py-2.5 text-right tabular-nums">{cash(total("credit"))}</td></tr></tfoot>
            </table>
          </section>
          <section aria-labelledby="entry-history" className={cn(CARD, "p-5 text-sm")}>
            <h2 id="entry-history" className="font-semibold">What happened</h2>
            {people.some(([, id]) => nameOf(id)) && <dl className="mt-3 space-y-1.5 border-b border-border pb-3">{people.map(([label, id]) => { const name = nameOf(id); return name && <div key={label} className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="truncate font-medium">{name === "you" ? "You" : name}</dd></div>; })}</dl>}
            {detail.auditError ? <p className="mt-3 text-muted-foreground">The history couldn’t be loaded. Refresh the page to try again.</p> : audit.length === 0 ? <p className="mt-3 text-muted-foreground">Nothing recorded yet.</p> : (
              <ol className="mt-3 space-y-3">{audit.map((event, index) => { const said = auditReason(event); return <li key={event.id ?? index} className="flex gap-2.5"><i aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" /><span><span className="block font-medium">{auditWords(event)}</span>{said && <span className="block">“{said}”</span>}{event.created_at && <span className="block text-muted-foreground">{new Date(event.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>}</span></li>; })}</ol>
            )}
          </section>
        </div>
      </div>

      <Dialog open={asking !== null} onOpenChange={(isOpen) => { if (!isOpen && !busy) setAsking(null); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
          {asking === "finish" && next && <>
            <DialogHeader><DialogTitle>{next.title}</DialogTitle><DialogDescription>{next.note}</DialogDescription></DialogHeader>
            <Problem text={problem} />
            <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setAsking(null)}>Not yet</Button><Button disabled={busy} onClick={() => void run(() => finish.mutateAsync({ journalId, status, secondPerson }), next.done)}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Yes, {next.button.toLowerCase()}</Button></DialogFooter>
          </>}
          {asking === "reject" && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (why.length < 3) { setProblem("Say why in a few words."); return; } void run(() => reject.mutateAsync({ journalId, reason: why }), "Sent back"); }}>
            <DialogHeader><DialogTitle>Send this entry back?</DialogTitle><DialogDescription>Say what is wrong, so the person who wrote it knows what to fix.</DialogDescription></DialogHeader>
            <div className="space-y-1.5"><Label htmlFor="entry-reason">What is wrong?</Label><Textarea id="entry-reason" value={reason} onChange={(event) => setReason(event.target.value)} required /></div>
            <Problem text={problem} />
            <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button><Button type="submit" disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send it back</Button></DialogFooter>
          </form>}
          {asking === "reverse" && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!month.period) return; if (why.length < 3) { setProblem("Say why in a few words."); return; } const periodId = month.period.id; void run(() => reverse.mutateAsync({ journalId, p_reversal_date: day, p_period_id: periodId, p_reason: why }), "Taken back out of your accounts"); }}>
            <DialogHeader><DialogTitle>Take this back out of your accounts?</DialogTitle><DialogDescription>We add an opposite entry that cancels it. Both stay in your records.{kind === "invoice" || kind === "payment" ? " The invoice itself does not change." : ""}</DialogDescription></DialogHeader>
            <div className="space-y-1.5"><Label htmlFor="undo-day">Date it is taken out</Label><Input id="undo-day" type="date" required value={day} onChange={(event) => setDay(event.target.value)} />{month.problem && <p className="text-sm text-destructive">{month.problem}</p>}</div>
            <div className="space-y-1.5"><Label htmlFor="entry-reason">Why?</Label><Textarea id="entry-reason" value={reason} onChange={(event) => setReason(event.target.value)} required /></div>
            <Problem text={problem} />
            <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button><Button type="submit" disabled={busy || !month.period}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Take it back out</Button></DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
