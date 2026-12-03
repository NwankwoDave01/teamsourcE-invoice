import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Clock3, Loader2, RotateCcw, Send, ShieldCheck, X } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import {
  useAccountingJournal,
  useAccountingPeriods,
  useAccountingSettings,
  useApproveJournal,
  usePostJournal,
  useRejectJournal,
  useReverseJournal,
  useSubmitJournal,
} from "@/hooks/useAccountingOperations";
import { useChartOfAccounts } from "@/hooks/useAccountingChartOfAccounts";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import type { AccountingJournalStatus } from "@/integrations/supabase/appSchema";

const statusClass: Record<AccountingJournalStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  submitted: "bg-info/10 text-info",
  approved: "bg-success/10 text-success",
  rejected: "bg-destructive/10 text-destructive",
  posted: "bg-primary/10 text-primary",
  reversed: "bg-warning/10 text-warning",
};
type ConfirmAction = "submit" | "approve" | "post" | null;

function dateLabel(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}
function errorText(error: unknown) { return error instanceof Error ? error.message : "Please try again."; }
function getActorLabel(id?: string | null) { return id || "Not recorded"; }
function amountLabel(value: number | string | null | undefined) {
  if (value === null || value === undefined) return "0";
  return typeof value === "string" ? value : value.toLocaleString();
}

export default function JournalDetail() {
  const { journalId } = useParams<{ journalId: string }>();
  const { companyId, roles, user } = useAuth();
  const authorized = Boolean(companyId) && canManageAccounting(roles);
  const journalQuery = useAccountingJournal(journalId);
  const settingsQuery = useAccountingSettings();
  const periodsQuery = useAccountingPeriods();
  const accountsQuery = useChartOfAccounts(authorized);
  const submitMutation = useSubmitJournal();
  const approveMutation = useApproveJournal();
  const rejectMutation = useRejectJournal();
  const postMutation = usePostJournal();
  const reverseMutation = useReverseJournal();
  const detail = journalQuery.data?.journal.company_id === companyId ? journalQuery.data : undefined;
  const journal = detail?.journal;
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
  const [reversalDate, setReversalDate] = useState("");
  const [reversalPeriodId, setReversalPeriodId] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmAction(null);
    setRejectOpen(false);
    setRejectReason("");
    setReverseOpen(false);
    setReverseReason("");
    setReversalDate("");
    setReversalPeriodId("");
    setActionError(null);
  }, [companyId, journalId]);

  const accountMap = useMemo(() => new Map((accountsQuery.data ?? []).map((account) => [account.id, account])), [accountsQuery.data]);
  const periods = periodsQuery.data ?? [];
  const openPeriods = periods.filter((period) => period.status === "open");
  const separateApprover = settingsQuery.data?.require_separate_approver ?? false;
  const isPending = submitMutation.isPending || approveMutation.isPending || rejectMutation.isPending || postMutation.isPending || reverseMutation.isPending;
  const date = reversalDate;
  const eligibleReversalPeriods = openPeriods.filter((period) => date && date >= period.starts_on && date <= period.ends_on);

  if (!authorized) return <Navigate to="/app/dashboard" replace />;
  if (journalQuery.isLoading || settingsQuery.isLoading || periodsQuery.isLoading || accountsQuery.isLoading) {
    return <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground" role="status"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading journal…</div>;
  }
  const readError = journalQuery.error ?? settingsQuery.error ?? periodsQuery.error ?? accountsQuery.error;
  if (readError) return <div className="p-4 md:p-6"><Card className="space-y-3 p-5"><p className="font-semibold">Journal details could not be loaded</p><p className="text-sm text-destructive">{errorText(readError)}</p><Button variant="outline" onClick={() => { void journalQuery.refetch(); void settingsQuery.refetch(); void periodsQuery.refetch(); void accountsQuery.refetch(); }}>Try again</Button></Card></div>;
  if (!journal || !detail) return <div className="p-4 md:p-6"><Card className="space-y-3 p-5"><p className="font-semibold">Journal not found in the active company.</p><Button asChild variant="link" className="px-0"><Link to="/app/accounting/journals">Back to journal entries</Link></Button></Card></div>;

  const maySubmit = journal.status === "draft" || journal.status === "rejected";
  const mayApprove = journal.status === "submitted" && !(separateApprover && (journal.created_by === user?.id || journal.submitted_by === user?.id));
  const mayPost = journal.status === "approved" && !(separateApprover && journal.approved_by === user?.id);
  const workflowBlocked = journal.status === "submitted" && separateApprover && (journal.created_by === user?.id || journal.submitted_by === user?.id)
    ? "A different user must approve this journal."
    : journal.status === "approved" && separateApprover && journal.approved_by === user?.id
      ? "A different user must post this journal."
      : null;

  const runConfirmAction = async () => {
    if (!confirmAction || !journalId || isPending) return;
    setActionError(null);
    try {
      if (confirmAction === "submit") {
        await submitMutation.mutateAsync({ journalId });
        toast.success("Journal submitted for approval");
      } else if (confirmAction === "approve") {
        await approveMutation.mutateAsync({ journalId });
        toast.success("Journal approved");
      } else {
        await postMutation.mutateAsync({ journalId });
        toast.success("Journal posted");
      }
      setConfirmAction(null);
    } catch (error) {
      setActionError(errorText(error));
      toast.error("Journal action failed", { description: errorText(error) });
    }
  };

  const runReject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (rejectMutation.isPending) return;
    if (!journalId || rejectReason.trim().length < 3) {
      setActionError("Provide a rejection reason of at least three characters.");
      return;
    }
    setActionError(null);
    try {
      await rejectMutation.mutateAsync({ journalId, reason: rejectReason.trim() });
      toast.success("Journal rejected");
      setRejectOpen(false);
      setRejectReason("");
    } catch (error) {
      setActionError(errorText(error));
      toast.error("Journal could not be rejected", { description: errorText(error) });
    }
  };

  const runReverse = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reverseMutation.isPending) return;
    if (!journalId || !reversalDate || !reversalPeriodId || reverseReason.trim().length < 3) {
      setActionError("Choose a reversal date and open period, and provide a reason of at least three characters.");
      return;
    }
    setActionError(null);
    try {
      await reverseMutation.mutateAsync({ journalId, p_reversal_date: reversalDate, p_period_id: reversalPeriodId, p_reason: reverseReason.trim() });
      toast.success("Reversal journal created");
      setReverseOpen(false);
      setReverseReason("");
    } catch (error) {
      setActionError(errorText(error));
      toast.error("Journal could not be reversed", { description: errorText(error) });
    }
  };

  return (
    <div>
      <PageHeader
        title={journal.description || "Journal entry"}
        description={`${dateLabel(journal.journal_date)}${journal.reference ? ` · Ref ${journal.reference}` : ""}`}
        actions={<><Badge variant="secondary" className={statusClass[journal.status]}>{journal.status}</Badge><Button asChild variant="outline" size="sm" className="gap-1.5"><Link to="/app/accounting/journals"><ArrowLeft className="h-4 w-4" />All journals</Link></Button></>}
      />
      <div className="space-y-5 p-4 md:p-6">
        <Card className="flex flex-wrap items-center gap-2 p-4">
          {journal.status === "draft" && <Button asChild variant="outline" size="sm" disabled={isPending}><Link to={`/app/accounting/journals/${journal.id}/edit`}>Edit draft</Link></Button>}
          {maySubmit && <Button size="sm" disabled={isPending} onClick={() => setConfirmAction("submit")} className="gap-1.5"><Send className="h-4 w-4" />Submit</Button>}
          {journal.status === "submitted" && <><Button size="sm" onClick={() => setConfirmAction("approve")} disabled={!mayApprove || isPending} className="gap-1.5"><Check className="h-4 w-4" />Approve</Button><Button size="sm" variant="outline" disabled={isPending} onClick={() => { setActionError(null); setRejectOpen(true); }}><X className="mr-1 h-4 w-4" />Reject</Button></>}
          {journal.status === "approved" && <Button size="sm" onClick={() => setConfirmAction("post")} disabled={!mayPost || isPending} className="gap-1.5"><ShieldCheck className="h-4 w-4" />Post</Button>}
          {journal.status === "posted" && <Button size="sm" variant="outline" disabled={isPending} onClick={() => { setActionError(null); setReversalDate(""); setReversalPeriodId(""); setReverseOpen(true); }} className="gap-1.5"><RotateCcw className="h-4 w-4" />Reverse</Button>}
          {workflowBlocked && <p className="w-full text-xs text-warning" role="status">{workflowBlocked}</p>}
        </Card>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(260px,0.7fr)]">
          <Card className="overflow-hidden">
            <div className="border-b border-border p-4"><h2 className="text-sm font-semibold">Journal lines</h2><p className="mt-1 text-xs text-muted-foreground">Period {periods.find((period) => period.id === journal.period_id)?.name ?? journal.period_id} · {journal.currency ?? settingsQuery.data?.base_currency ?? "—"}</p></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="border-b border-border bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-3">Account</th><th className="px-4 py-3">Description</th><th className="px-4 py-3 text-right">Debit</th><th className="px-4 py-3 text-right">Credit</th></tr></thead><tbody>{detail.lines.map((line, index) => {const account = accountMap.get(line.account_id); return <tr key={line.id ?? `${line.account_id}-${index}`} className="border-b border-border last:border-0"><td className="px-4 py-3"><span className="font-mono text-xs">{account?.account_code ?? line.account_id}</span><span className="ml-2">{account?.account_name ?? "Account unavailable"}</span></td><td className="px-4 py-3 text-muted-foreground">{line.description || "—"}</td><td className="px-4 py-3 text-right tabular-nums">{amountLabel(line.debit)}</td><td className="px-4 py-3 text-right tabular-nums">{amountLabel(line.credit)}</td></tr>;})}</tbody></table></div>
          </Card>
          <Card className="p-4">
            <h2 className="text-sm font-semibold">Workflow details</h2>
            <dl className="mt-3 divide-y divide-border text-sm">
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Reference</dt><dd className="text-right">{journal.reference || "—"}</dd></div>
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Created by</dt><dd className="max-w-[65%] truncate text-right">{getActorLabel(journal.created_by)}</dd></div>
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Submitted by</dt><dd className="max-w-[65%] truncate text-right">{getActorLabel(journal.submitted_by)}</dd></div>
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Approved by</dt><dd className="max-w-[65%] truncate text-right">{getActorLabel(journal.approved_by)}</dd></div>
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Rejected by</dt><dd className="max-w-[65%] truncate text-right">{getActorLabel(journal.rejected_by)}</dd></div>
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Posted by</dt><dd className="max-w-[65%] truncate text-right">{getActorLabel(journal.posted_by)}</dd></div>
              <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Posted at</dt><dd className="text-right">{dateLabel(journal.posted_at)}</dd></div>
              {(journal.reversal_of_id || journal.reversed_by_id) && <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Reversal link</dt><dd className="max-w-[65%] truncate text-right">{journal.reversal_of_id ?? journal.reversed_by_id}</dd></div>}
            </dl>
          </Card>
        </div>

        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-border p-4"><Clock3 className="h-4 w-4 text-muted-foreground" /><div><h2 className="text-sm font-semibold">Activity history</h2><p className="mt-1 text-xs text-muted-foreground">Recorded Accounting audit events for this journal.</p></div></div>
          {detail.auditError ? <p className="px-4 py-3 text-sm text-warning" role="status">Audit history is unavailable: {detail.auditError.message}</p> : detail.audit.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">No audit events are available for this journal.</p> : <div className="divide-y divide-border">{detail.audit.map((entry, index) => <div key={entry.id ?? `${entry.created_at}-${index}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm"><div><p className="font-medium">{entry.action ?? entry.entity_type ?? "Accounting event"}</p>{entry.details && <p className="mt-1 text-xs text-muted-foreground">{typeof entry.details === "string" ? entry.details : JSON.stringify(entry.details)}</p>}</div><div className="text-right text-xs text-muted-foreground"><p>{dateLabel(entry.created_at)}</p><p>{entry.actor_id || "System"}</p></div></div>)}</div>}
        </Card>
        {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}
      </div>

      <AlertDialog open={Boolean(confirmAction)} onOpenChange={(open) => !open && setConfirmAction(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{confirmAction === "submit" ? "Submit journal for approval?" : confirmAction === "approve" ? "Approve this journal?" : "Post this journal?"}</AlertDialogTitle><AlertDialogDescription>{confirmAction === "post" ? "Posting records this journal in the ledger. Posted journals cannot be edited; corrections require a reversal." : confirmAction === "approve" ? "Approval confirms this journal is ready to post. The server enforces any separate-approver requirement." : "This moves the journal into the approval workflow."}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel><AlertDialogAction disabled={isPending} onClick={(event) => { event.preventDefault(); void runConfirmAction(); }}>{isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent><DialogHeader><DialogTitle>Reject journal</DialogTitle><DialogDescription>Provide a reason so the submitter knows what needs attention.</DialogDescription></DialogHeader><form onSubmit={runReject} className="space-y-4"><div className="space-y-2"><Label htmlFor="reject-reason">Rejection reason</Label><Textarea id="reject-reason" minLength={3} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} required /></div>{actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button><Button type="submit" disabled={rejectMutation.isPending}>{rejectMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Reject journal</Button></DialogFooter></form></DialogContent>
      </Dialog>

      <Dialog open={reverseOpen} onOpenChange={setReverseOpen}>
        <DialogContent><DialogHeader><DialogTitle>Reverse posted journal</DialogTitle><DialogDescription>The original journal remains unchanged. A new offsetting journal is created in the selected open period.</DialogDescription></DialogHeader><form onSubmit={runReverse} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="reversal-date">Reversal date</Label><Input id="reversal-date" type="date" value={reversalDate} onChange={(event) => { setReversalDate(event.target.value); setReversalPeriodId(""); }} required /></div><div className="space-y-2"><Label>Open period</Label><Select value={reversalPeriodId} onValueChange={setReversalPeriodId}><SelectTrigger aria-label="Reversal period"><SelectValue placeholder="Choose a period" /></SelectTrigger><SelectContent>{eligibleReversalPeriods.map((period) => <SelectItem key={period.id} value={period.id}>{period.name} · {period.starts_on} to {period.ends_on}</SelectItem>)}</SelectContent></Select></div></div><div className="space-y-2"><Label htmlFor="reversal-reason">Reason</Label><Textarea id="reversal-reason" minLength={3} value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} required /></div>{actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setReverseOpen(false)}>Cancel</Button><Button type="submit" disabled={reverseMutation.isPending || eligibleReversalPeriods.length === 0}>{reverseMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create reversal</Button></DialogFooter></form></DialogContent>
      </Dialog>
    </div>
  );
}
