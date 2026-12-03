import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Loader2, Plus, Trash2 } from "lucide-react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import {
  useAccountingJournal,
  useAccountingPeriods,
  useAccountingSettings,
  useCreateJournal,
  usePostableAccounts,
  useUpdateDraftJournal,
} from "@/hooks/useAccountingOperations";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import {
  calculateJournalLines,
  validateJournalDraft,
  type JournalDraft,
  type JournalLineDraft,
} from "@/lib/accounting/operations";

const newLine = (): JournalLineDraft => ({ account_id: "", description: "", debit: "", credit: "" });

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}

function dateInPeriod(date: string, start: string, end: string) {
  return date >= start && date <= end;
}

export default function JournalComposer() {
  const { journalId } = useParams<{ journalId: string }>();
  const isEdit = Boolean(journalId);
  const navigate = useNavigate();
  const { companyId, roles } = useAuth();
  const authorized = Boolean(companyId) && canManageAccounting(roles);
  const settingsQuery = useAccountingSettings();
  const periodsQuery = useAccountingPeriods();
  const accountsQuery = usePostableAccounts();
  const journalQuery = useAccountingJournal(isEdit ? journalId : undefined);
  const createMutation = useCreateJournal();
  const updateMutation = useUpdateDraftJournal();

  const settings = settingsQuery.data;
  const periods = periodsQuery.data ?? [];
  const accounts = accountsQuery.data ?? [];
  const existing = journalQuery.data?.journal;
  const decimalPlaces = settings?.decimal_places ?? 2;
  const [journalDate, setJournalDate] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<JournalLineDraft[]>([newLine(), newLine()]);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [formContextKey, setFormContextKey] = useState(`${companyId}:${journalId ?? "new"}`);

  useEffect(() => {
    setJournalDate("");
    setPeriodId("");
    setDescription("");
    setReference("");
    setLines([newLine(), newLine()]);
    setFormErrors([]);
    setSaveError(null);
    setLoadedFor(null);
    setFormContextKey(`${companyId}:${journalId ?? "new"}`);
  }, [companyId, journalId]);

  useEffect(() => {
    if (!isEdit || !existing || !journalQuery.data || loadedFor === `${companyId}:${existing.id}`) return;
    setJournalDate(existing.journal_date.slice(0, 10));
    setPeriodId(existing.period_id);
    setDescription(existing.description);
    setReference(existing.reference ?? "");
    const loadedLines = journalQuery.data.lines
      .slice()
      .sort((a, b) => (a.line_number ?? 0) - (b.line_number ?? 0))
      .map((line) => ({
        account_id: line.account_id,
        description: line.description ?? "",
        debit: String(line.debit ?? 0),
        credit: String(line.credit ?? 0),
      }));
    setLines(loadedLines.length > 0 ? loadedLines : [newLine(), newLine()]);
    setLoadedFor(`${companyId}:${existing.id}`);
  }, [companyId, existing, isEdit, journalQuery.data, loadedFor]);

  const lineTotals = useMemo(() => calculateJournalLines(lines, decimalPlaces), [lines, decimalPlaces]);
  const eligiblePeriods = periods.filter((period) => period.status === "open"
    && (!journalDate || dateInPeriod(journalDate, period.starts_on, period.ends_on)));
  const isLoading = settingsQuery.isLoading || periodsQuery.isLoading || accountsQuery.isLoading || (isEdit && journalQuery.isLoading);
  const readError = settingsQuery.error ?? periodsQuery.error ?? accountsQuery.error ?? (isEdit ? journalQuery.error : null);
  const pending = createMutation.isPending || updateMutation.isPending;

  if (!authorized) return <Navigate to="/app/dashboard" replace />;
  if (formContextKey !== `${companyId}:${journalId ?? "new"}`) {
    return <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground" role="status"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Switching company context…</div>;
  }
  if (isEdit && existing && existing.status !== "draft") {
    return (
      <div className="p-6">
        <p className="text-sm font-medium">Only draft journals can be edited.</p>
        <Button asChild variant="link" className="px-0"><Link to={`/app/accounting/journals/${existing.id}`}>Return to journal</Link></Button>
      </div>
    );
  }

  const setLineField = (index: number, key: keyof JournalLineDraft, value: string) => {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, [key]: value } : line));
    setFormErrors([]);
    setSaveError(null);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setSaveError(null);
    const draft: JournalDraft = {
      journal_date: journalDate,
      period_id: periodId,
      description,
      reference,
      currency: settings?.base_currency ?? "",
      decimal_places: decimalPlaces,
      lines,
    };
    const validation = validateJournalDraft(draft, accounts, periods, companyId!, decimalPlaces);
    setFormErrors(validation.errors);
    if (!settings) {
      setSaveError("Configure accounting settings before creating journals.");
      return;
    }
    if (!validation.valid) return;

    try {
      if (isEdit && journalId) {
        await updateMutation.mutateAsync({ journalId, draft });
        toast.success("Draft journal updated");
      } else {
        await createMutation.mutateAsync(draft);
        toast.success("Journal draft created");
      }
      navigate("/app/accounting/journals");
    } catch (error) {
      setSaveError(errorText(error));
    }
  };

  if (isLoading) {
    return <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground" role="status"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading journal composer…</div>;
  }

  if (readError) {
    return <div className="p-4 md:p-6"><Card className="space-y-3 p-5"><p className="font-semibold">Journal data could not be loaded</p><p className="text-sm text-destructive">{errorText(readError)}</p><Button variant="outline" onClick={() => { void settingsQuery.refetch(); void periodsQuery.refetch(); void accountsQuery.refetch(); if (isEdit) void journalQuery.refetch(); }}>Try again</Button></Card></div>;
  }

  if (isEdit && !existing) {
    return <div className="p-4 md:p-6"><Card className="p-5"><p className="font-semibold">Journal not found in this company.</p><Button asChild variant="link" className="px-0"><Link to="/app/accounting/journals">Back to journal entries</Link></Button></Card></div>;
  }

  if (!settings) {
    return <div className="p-4 md:p-6"><Card className="space-y-3 p-5"><p className="font-semibold">Accounting is not configured</p><p className="text-sm text-muted-foreground">Set a base currency and decimal precision before creating journals.</p><Button asChild><Link to="/app/accounting/setup">Open Accounting setup</Link></Button></Card></div>;
  }

  return (
    <div>
      <PageHeader
        title={isEdit ? "Edit draft journal" : "New journal entry"}
        description="Enter balanced lines using active, manually postable accounts."
        actions={<Button asChild variant="outline" size="sm" className="gap-1.5"><Link to="/app/accounting/journals"><ArrowLeft className="h-4 w-4" />Back to journals</Link></Button>}
      />
      <form onSubmit={save} className="space-y-5 p-4 md:p-6">
        <Card className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2"><Label htmlFor="journal-date">Journal date</Label><Input id="journal-date" type="date" value={journalDate} onChange={(event) => { setJournalDate(event.target.value); setFormErrors([]); }} required /></div>
          <div className="space-y-2"><Label>Open accounting period</Label><Select value={periodId} onValueChange={(value) => { setPeriodId(value); setFormErrors([]); }}><SelectTrigger aria-label="Open accounting period"><SelectValue placeholder="Choose a period" /></SelectTrigger><SelectContent>{eligiblePeriods.map((period) => <SelectItem key={period.id} value={period.id}>{period.name} · {period.starts_on} to {period.ends_on}</SelectItem>)}</SelectContent></Select>{eligiblePeriods.length === 0 && <p className="text-xs text-destructive">No open period covers this journal date.</p>}</div>
          <div className="space-y-2"><Label htmlFor="journal-reference">Reference</Label><Input id="journal-reference" value={reference} onChange={(event) => setReference(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="journal-currency">Currency</Label><Input id="journal-currency" value={settings.base_currency} readOnly aria-readonly="true" /><p className="text-xs text-muted-foreground">Company base currency</p></div>
          <div className="space-y-2 sm:col-span-2 lg:col-span-4"><Label htmlFor="journal-description">Description</Label><Textarea id="journal-description" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} required /></div>
        </Card>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div><h2 className="text-sm font-semibold">Journal lines</h2><p className="mt-1 text-xs text-muted-foreground">At least two lines; each line has one positive debit or credit.</p></div>
            <Button type="button" variant="outline" size="sm" disabled={lines.length >= 500} onClick={() => setLines((current) => [...current, newLine()])} className="gap-1.5"><Plus className="h-4 w-4" />Add line</Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[850px] text-sm">
              <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th scope="col" className="w-12 px-3 py-3">#</th><th scope="col" className="px-3 py-3">Account</th><th scope="col" className="px-3 py-3">Line description</th><th scope="col" className="w-40 px-3 py-3 text-right">Debit</th><th scope="col" className="w-40 px-3 py-3 text-right">Credit</th><th scope="col" className="w-12 px-3 py-3" /></tr></thead>
              <tbody>
                {lines.map((line, index) => {
                  const lineError = lineTotals.errors[index];
                  return (
                    <tr key={index} className="border-b border-border last:border-0 align-top">
                      <td className="px-3 py-3 text-xs tabular-nums text-muted-foreground">{index + 1}</td>
                      <td className="min-w-64 px-3 py-2"><Select value={line.account_id} onValueChange={(value) => setLineField(index, "account_id", value)}><SelectTrigger aria-label={`Account for line ${index + 1}`}><SelectValue placeholder="Select account" /></SelectTrigger><SelectContent>{accounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.account_code} · {account.account_name}</SelectItem>)}</SelectContent></Select></td>
                      <td className="px-3 py-2"><Input aria-label={`Description for line ${index + 1}`} value={line.description} onChange={(event) => setLineField(index, "description", event.target.value)} placeholder="Optional" /></td>
                      <td className="px-3 py-2"><Input aria-label={`Debit for line ${index + 1}`} type="number" min="0" step={decimalPlaces ? `0.${"0".repeat(decimalPlaces - 1)}1` : "1"} value={line.debit} onChange={(event) => setLineField(index, "debit", event.target.value)} className="text-right tabular-nums" /></td>
                      <td className="px-3 py-2"><Input aria-label={`Credit for line ${index + 1}`} type="number" min="0" step={decimalPlaces ? `0.${"0".repeat(decimalPlaces - 1)}1` : "1"} value={line.credit} onChange={(event) => setLineField(index, "credit", event.target.value)} className="text-right tabular-nums" /></td>
                      <td className="px-3 py-2"><Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${index + 1}`} disabled={lines.length <= 2} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}><Trash2 className="h-4 w-4" /></Button>{lineError && <p className="sr-only" role="alert">Line {index + 1}: {lineError}</p>}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-muted/30 text-sm font-medium"><tr><td colSpan={3} className="px-3 py-3 text-right">Totals</td><td className="px-3 py-3 text-right tabular-nums">{lineTotals.debitTotal} {settings.base_currency}</td><td className="px-3 py-3 text-right tabular-nums">{lineTotals.creditTotal} {settings.base_currency}</td><td /></tr></tfoot>
            </table>
          </div>
          <div className={`flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm ${lineTotals.balanced ? "text-success" : "text-destructive"}`}>
            <span>{lineTotals.balanced ? "Debits and credits are balanced." : "Journal is out of balance."}</span>
            <span className="font-medium tabular-nums">Difference: {lineTotals.difference} {settings.base_currency}</span>
          </div>
        </Card>

        {formErrors.length > 0 && <Card className="border-destructive/30 bg-destructive/5 p-4" role="alert"><p className="text-sm font-semibold text-destructive">Please correct the following:</p><ul className="mt-2 list-inside list-disc space-y-1 text-sm text-destructive">{formErrors.map((error, index) => <li key={`${error}-${index}`}>{error}</li>)}</ul></Card>}
        {saveError && <p className="text-sm text-destructive" role="alert">{saveError}</p>}
        <div className="flex justify-end gap-2"><Button asChild type="button" variant="outline"><Link to="/app/accounting/journals">Cancel</Link></Button><Button type="submit" disabled={pending || !lineTotals.balanced}>{pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isEdit ? "Save draft" : "Create draft"}</Button></div>
      </form>
      <span className="sr-only" aria-live="polite">{existing?.status === "draft" ? <Badge>Draft</Badge> : null}</span>
    </div>
  );
}
