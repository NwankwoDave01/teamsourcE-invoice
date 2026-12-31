import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, Loader2, Plus, Trash2 } from "lucide-react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CARD, PageLoading } from "@/components/accounting/AccountingLook";
import { FormField } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import {
  useAccountingJournal,
  useAccountingPeriods,
  useAccountingSettings,
  useCreateJournal,
  useFinishJournal,
  usePostableAccounts,
  useUpdateDraftJournal,
} from "@/hooks/useAccountingOperations";
import { isoDay, openPeriodFor } from "@/lib/accounting/calendar";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { calculateJournalLines, validateJournalDraft, type JournalDraft, type JournalLineDraft } from "@/lib/accounting/operations";
import { accountingProblem, entryReference } from "@/lib/accounting/words";
import { cn } from "@/lib/utils";

const newLine = (): JournalLineDraft => ({ account_id: "", description: "", debit: "", credit: "" });
const HEAD = "px-3 py-2 text-left text-xs font-medium text-muted-foreground first:pl-5";

export default function JournalComposer() {
  const { journalId } = useParams<{ journalId: string }>();
  const [params] = useSearchParams();
  const copy = journalId ? null : params.get("copy");
  const { companyId, roles } = useAuth();
  if (!companyId || !canManageAccounting(roles)) return <Navigate to="/app/dashboard" replace />;
  // A fresh form for each company and entry, so nothing typed for one is ever saved to another.
  return <Composer key={`${companyId}:${journalId ?? copy ?? "new"}`} companyId={companyId} journalId={journalId} sourceId={journalId ?? copy ?? undefined} />;
}

function Composer({ companyId, journalId, sourceId }: { companyId: string; journalId?: string; sourceId?: string }) {
  const isEdit = Boolean(journalId);
  const navigate = useNavigate();
  const settingsQuery = useAccountingSettings();
  const periodsQuery = useAccountingPeriods();
  const accountsQuery = usePostableAccounts();
  const journalQuery = useAccountingJournal(sourceId);
  const createMutation = useCreateJournal();
  const updateMutation = useUpdateDraftJournal();
  const finish = useFinishJournal();

  const settings = settingsQuery.data;
  const accounts = accountsQuery.data ?? [];
  const source = sourceId ? journalQuery.data?.journal : undefined;
  const sourceLines = journalQuery.data?.lines;
  const decimalPlaces = settings?.decimal_places ?? 2;
  const secondPerson = settings?.require_separate_approver ?? true;
  const [day, setDay] = useState(() => isoDay(new Date()));
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<JournalLineDraft[]>([newLine(), newLine()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState<"draft" | "finish" | null>(null);
  const [loaded, setLoaded] = useState(!sourceId);
  const busy = useRef(false);

  useEffect(() => {
    if (loaded || !source || !sourceLines) return;
    if (isEdit) setDay(source.journal_date.slice(0, 10));
    setDescription(source.description);
    setReference(entryReference(source) ?? "");
    const filled = sourceLines.slice().sort((a, b) => (a.line_number ?? 0) - (b.line_number ?? 0)).map((line) => ({
      account_id: line.account_id, description: line.description ?? "",
      debit: Number(line.debit) ? String(line.debit) : "", credit: Number(line.credit) ? String(line.credit) : "",
    }));
    setLines(filled.length > 0 ? filled : [newLine(), newLine()]);
    setLoaded(true);
  }, [isEdit, loaded, source, sourceLines]);

  const totals = useMemo(() => calculateJournalLines(lines, decimalPlaces), [lines, decimalPlaces]);
  const needed = [settingsQuery, periodsQuery, accountsQuery, ...(sourceId ? [journalQuery] : [])];
  const month = openPeriodFor(periodsQuery.data ?? [], day);
  const back = isEdit ? `/app/accounting/journals/${journalId}` : "/app/accounting/journals";

  if (needed.some((query) => query.isError)) {
    return <div><PageHeader title="Journal entry" /><div className="p-4 md:p-6"><div className={CARD}><LoadError subject="this entry" onRetry={() => needed.forEach((query) => void query.refetch())} retrying={needed.some((query) => query.isFetching)} /></div></div></div>;
  }
  if (needed.some((query) => query.isLoading) || !loaded) return <PageLoading />;
  if (isEdit && source && source.status !== "draft") {
    return <div className="p-6 text-sm"><p className="font-medium">Only drafts can be changed.</p><Button asChild variant="link" className="px-0"><Link to={back}>Back to the entry</Link></Button></div>;
  }

  const setField = (index: number, key: keyof JournalLineDraft, value: string) => {
    setLines((current) => current.map((line, at) => at === index ? { ...line, [key]: value } : line));
    setErrors([]);
  };

  const save = async (kind: "draft" | "finish") => {
    if (busy.current) return;
    setErrors([]);
    if (!month.period) { setErrors([month.problem!]); return; }
    const draft: JournalDraft = { journal_date: day, period_id: month.period.id, description, reference, currency: settings?.base_currency ?? "NGN", decimal_places: decimalPlaces, lines };
    const check = validateJournalDraft(draft, accounts, periodsQuery.data ?? [], companyId, decimalPlaces);
    if (!check.valid) { setErrors([...new Set(check.errors)]); return; }
    busy.current = true;
    setSaving(kind);
    let id = journalId;
    try {
      if (id) await updateMutation.mutateAsync({ journalId: id, draft });
      else id = await createMutation.mutateAsync(draft);
    } catch (error) {
      setErrors([`${accountingProblem(error)}${isEdit ? "" : " Look in Journal entries before you try again, so it isn’t written twice."}`]);
      setSaving(null);
      busy.current = false;
      return;
    }
    // The entry is saved from here on, so always move on: saving again would write it twice.
    try {
      if (kind === "draft") toast.success("Draft saved");
      else {
        const where = await finish.mutateAsync({ journalId: id, status: "draft", secondPerson });
        toast.success(where === "in" ? "Added to your accounts" : "Sent for approval");
      }
    } catch (error) {
      toast.error("The entry was saved as a draft, but went no further", { description: accountingProblem(error) });
    }
    navigate(`/app/accounting/journals/${id}`);
  };

  const step = decimalPlaces ? `0.${"0".repeat(decimalPlaces - 1)}1` : "1";
  const started = totals.debitMinor > 0n || totals.creditMinor > 0n;
  return (
    <div>
      <PageHeader title={isEdit ? "Change draft" : "New journal entry"} description="For accountants. Every entry has two sides, and they must add up to the same amount."
        actions={!isEdit && <Button asChild variant="outline" size="sm"><Link to="/app/accounting/expenses/new">Record an expense instead</Link></Button>} />
      <form onSubmit={(event) => { event.preventDefault(); void save("finish"); }} className="space-y-4 p-4 md:p-6">
        <div className={cn(CARD, "grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_11rem_13rem]")}>
          <FormField label="What is this entry for?">{(id) => <Input id={id} required maxLength={500} value={description} onChange={(event) => { setDescription(event.target.value); setErrors([]); }} />}</FormField>
          <FormField label="Date" hint={month.problem && <span className="text-destructive">{month.problem}</span>}>{(id) => <Input id={id} type="date" required value={day} onChange={(event) => { setDay(event.target.value); setErrors([]); }} />}</FormField>
          <FormField label="Reference" optional>{(id) => <Input id={id} maxLength={100} value={reference} onChange={(event) => setReference(event.target.value)} />}</FormField>
        </div>
        <div className={cn(CARD, "overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b border-border bg-muted/40"><tr><th scope="col" className={HEAD}>Account</th><th scope="col" className={HEAD}>Note (optional)</th><th scope="col" className={cn(HEAD, "w-40 text-right")}>Debit</th><th scope="col" className={cn(HEAD, "w-40 text-right")}>Credit</th><th className="w-14"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>{lines.map((line, index) => {
                const known = accounts.some((account) => account.id === line.account_id);
                return (
                  <tr key={index} className="border-b border-border/70 last:border-0">
                    <td className="w-72 py-2 pl-5 pr-3"><Select value={known ? line.account_id : ""} onValueChange={(value) => setField(index, "account_id", value)}><SelectTrigger aria-label={`Account for line ${index + 1}`}><SelectValue placeholder="Choose an account" /></SelectTrigger><SelectContent>{accounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.account_code} · {account.account_name}</SelectItem>)}</SelectContent></Select></td>
                    <td className="px-3 py-2"><Input aria-label={`Note for line ${index + 1}`} value={line.description} onChange={(event) => setField(index, "description", event.target.value)} /></td>
                    {(["debit", "credit"] as const).map((side) => <td key={side} className="px-3 py-2"><Input aria-label={`${side === "debit" ? "Debit" : "Credit"} for line ${index + 1}`} type="number" min="0" step={step} value={line[side]} onChange={(event) => setField(index, side, event.target.value)} className="text-right tabular-nums" /></td>)}
                    <td className="py-2 pr-3"><Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${index + 1}`} disabled={lines.length <= 2} onClick={() => setLines((current) => current.filter((_, at) => at !== index))}><Trash2 className="h-4 w-4" /></Button></td>
                  </tr>
                );
              })}</tbody>
              <tfoot className="border-t border-border bg-muted/50 font-semibold"><tr><td className="py-2.5 pl-5" colSpan={2}><Button type="button" variant="outline" size="sm" disabled={lines.length >= 500} onClick={() => setLines((current) => [...current, newLine()])} className="gap-1.5"><Plus className="h-4 w-4" />Add line</Button></td><td className="px-3 text-right tabular-nums">{totals.debitTotal}</td><td className="px-3 text-right tabular-nums">{totals.creditTotal}</td><td /></tr></tfoot>
            </table>
          </div>
          <p role="status" className={cn("flex items-center gap-2 border-t border-border px-5 py-3 text-sm font-semibold", !started ? "text-muted-foreground" : totals.balanced ? "text-success" : "text-destructive")}>
            {!started ? "Enter the amounts to see if both sides match." : totals.balanced ? <><CheckCircle2 aria-hidden className="h-4 w-4" />Both sides match.</> : <><CircleAlert aria-hidden className="h-4 w-4" />The two sides are {totals.difference.replace("-", "")} apart.</>}
          </p>
        </div>
        {errors.length > 0 && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-5 py-3 text-sm text-destructive">{errors.map((error) => <p key={error}>{error}</p>)}</div>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {secondPerson && <p className="mr-auto text-sm text-muted-foreground">Someone else must approve it before it counts.</p>}
          <Button asChild type="button" variant="ghost"><Link to={back}>Cancel</Link></Button>
          <Button type="button" variant="outline" disabled={saving !== null || !started || !totals.balanced} onClick={() => void save("draft")}>{saving === "draft" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save draft</Button>
          <Button type="submit" disabled={saving !== null || !started || !totals.balanced}>{saving === "finish" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{secondPerson ? "Send for approval" : "Add to accounts"}</Button>
        </div>
      </form>
    </div>
  );
}
