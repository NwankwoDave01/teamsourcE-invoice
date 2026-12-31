import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Landmark, Loader2, NotebookPen, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { BLUE_PANEL, CARD, EmptyState, PageLoading, Problem } from "@/components/accounting/AccountingLook";
import { FormField } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingPeriods, useAccountingSettings, useCreateJournal, useFinishJournal, usePostableAccounts } from "@/hooks/useAccountingOperations";
import { useBankAccounts } from "@/hooks/useLedger";
import { isoDay, openPeriodFor } from "@/lib/accounting/calendar";
import { calculateJournalLines, type JournalDraft } from "@/lib/accounting/operations";
import { accountingProblem, money } from "@/lib/accounting/words";
import { cn } from "@/lib/utils";

/** Money out in five questions. The two sides of the entry are worked out here. */
export default function RecordExpense() {
  const { companyId } = useAuth();
  return <ExpenseForm key={companyId} />;
}

function ExpenseForm() {
  const navigate = useNavigate();
  const { roles } = useAuth();
  const settings = useAccountingSettings();
  const periods = useAccountingPeriods();
  const accounts = usePostableAccounts();
  const banks = useBankAccounts();
  const create = useCreateJournal();
  const finish = useFinishJournal();
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState(() => isoDay(new Date()));
  const [purpose, setPurpose] = useState("");
  const [from, setFrom] = useState("");
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState<"draft" | "record" | null>(null);
  const busy = useRef(false);

  const header = <PageHeader title="Record an expense" description="Money that left your business, such as rent, salaries or fuel." actions={<Button asChild variant="outline" size="sm" className="gap-1.5"><Link to="/app/accounting/journals/new"><NotebookPen className="h-4 w-4" />Write a journal entry instead</Link></Button>} />;
  const needed = [settings, periods, accounts, banks];
  if (!settings.isSuccess || !periods.data || !accounts.data || !banks.data) {
    return <div>{header}<div className="p-4 md:p-6"><div className={CARD}>{needed.some((query) => query.isError) ? <LoadError subject="your accounts" onRetry={() => needed.forEach((query) => void query.refetch())} retrying={needed.some((query) => query.isFetching)} /> : <PageLoading />}</div></div></div>;
  }

  const currency = settings.data?.base_currency ?? "NGN";
  const decimals = settings.data?.decimal_places ?? 2;
  const secondPerson = settings.data?.require_separate_approver ?? true;
  const isAdmin = roles.includes("company_admin");
  const purposes = accounts.data.filter((account) => account.account_type === "expense");
  const usable = new Set(accounts.data.map((account) => account.id));
  const sources = banks.data.filter((bank) => usable.has(bank.gl_account_id));
  if (sources.length === 0) {
    return (
      <div>{header}<div className="p-4 md:p-6"><div className={CARD}>
        <EmptyState icon={Landmark} title="Add your bank or cash account first"><p>An expense has to say which account the money came from.</p>{isAdmin ? <Button asChild size="sm"><Link to="/app/accounting/setup">Open Accounting setup</Link></Button> : <p>A company admin can add it in Accounting setup.</p>}</EmptyState>
      </div></div></div>
    );
  }

  const source = sources.find((bank) => bank.id === from) ?? (sources.length === 1 ? sources[0] : sources.find((bank) => bank.id === settings.data?.payments_bank_account_id && !from));
  const reason = purposes.find((account) => account.id === purpose);
  const typed = amount.replace(/,/g, "").trim();
  const value = Number(typed);
  const shown = value > 0 ? money(value, currency, Number.isInteger(value) ? 0 : decimals) : money(0, currency);
  const month = openPeriodFor(periods.data, day);

  const save = async (kind: "draft" | "record") => {
    if (busy.current) return;
    setProblem(null);
    if (!source || !reason) { setProblem(!reason ? "Choose what the money was for." : "Choose the account the money came from."); return; }
    if (!month.period) { setProblem(month.problem); return; }
    const words = note.trim() || reason.account_name;
    const draft: JournalDraft = {
      journal_date: day, period_id: month.period.id, description: words, reference, currency, decimal_places: decimals,
      lines: [
        { account_id: reason.id, description: words, debit: typed, credit: "" },
        { account_id: source.gl_account_id, description: words, debit: "", credit: typed },
      ],
    };
    const wrong = calculateJournalLines(draft.lines, decimals).errors.find(Boolean);
    if (wrong) { setProblem(/decimal/.test(wrong) ? wrong.replace(/^\w+: /, "") : "Enter how much you paid, such as 25000."); return; }
    busy.current = true;
    setSaving(kind);
    let id: string;
    try {
      id = await create.mutateAsync(draft);
    } catch (error) {
      setProblem(`${accountingProblem(error)} Look in Journal entries before you try again, so it isn’t recorded twice.`);
      setSaving(null);
      busy.current = false;
      return;
    }
    // From here on the entry exists, so always leave this form: pressing the button again would record it twice.
    try {
      if (kind === "draft") toast.success("Saved as a draft");
      else {
        const where = await finish.mutateAsync({ journalId: id, status: "draft", secondPerson });
        toast.success(where === "in" ? "Expense recorded" : "Sent for approval", where === "in" ? undefined : { description: "It counts once someone else approves it and it is added." });
      }
    } catch (error) {
      toast.error("The expense was saved, but it is not in your accounts yet", { description: accountingProblem(error) });
    }
    navigate(`/app/accounting/journals/${id}`);
  };

  return (
    <div>
      {header}
      <div className="grid items-start gap-4 p-4 md:p-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <form className={cn(CARD, "panel-in grid gap-x-5 gap-y-4 p-5 sm:grid-cols-2 sm:p-6")} onSubmit={(event) => { event.preventDefault(); void save("record"); }}>
          <FormField label="How much did you pay?">{(id) => <div className="relative"><span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold">{money(0, currency).replace(/[\d.,\s]/g, "")}</span><Input id={id} inputMode="decimal" required autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value)} onBlur={() => { if (/^\d+(\.\d+)?$/.test(typed)) { const [whole, part] = typed.split("."); setAmount(BigInt(whole).toLocaleString("en-NG") + (part ? `.${part}` : "")); } }} className="pl-9 text-lg font-semibold tabular-nums" /></div>}</FormField>
          <FormField label="When?" hint={month.problem && <span className="text-destructive">{month.problem}</span>}>{(id) => <Input id={id} type="date" required value={day} onChange={(event) => setDay(event.target.value)} />}</FormField>
          <FormField label="What was it for?">{(id) => <Select value={purpose} onValueChange={setPurpose}><SelectTrigger id={id}><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{purposes.map((account) => <SelectItem key={account.id} value={account.id}>{account.account_name}</SelectItem>)}</SelectContent></Select>}</FormField>
          <FormField label="Paid from">{(id) => <Select value={source?.id ?? ""} onValueChange={setFrom}><SelectTrigger id={id}><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{sources.map((bank) => <SelectItem key={bank.id} value={bank.id}>{[bank.account_name, bank.account_number_masked].filter(Boolean).join(" ")}</SelectItem>)}</SelectContent></Select>}</FormField>
          <FormField label="Short note" optional className="sm:col-span-2">{(id) => <Input id={id} maxLength={200} value={note} placeholder="Such as: Office rent for January" onChange={(event) => setNote(event.target.value)} />}</FormField>
          <FormField label="Receipt or reference number" optional className="sm:col-span-2">{(id) => <Input id={id} maxLength={100} value={reference} onChange={(event) => setReference(event.target.value)} />}</FormField>
          <div className="space-y-3 sm:col-span-2">
            <Problem text={problem} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={saving !== null} onClick={() => void save("draft")}>{saving === "draft" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save as draft</Button>
              <Button type="submit" className="gap-1.5" disabled={saving !== null}>{saving === "record" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{secondPerson ? "Send for approval" : "Record expense"}</Button>
            </div>
          </div>
        </form>
        <section aria-label="What this does in your accounts" className={cn(BLUE_PANEL, "space-y-3 sm:p-5")}>
          <h2 className="text-sm">What this does in your accounts</h2>
          {[{ icon: ArrowUp, label: "Goes up", name: reason?.account_name ?? "What it was for" }, { icon: ArrowDown, label: "Goes down", name: source?.account_name ?? "The account it came from" }].map(({ icon: Icon, label, name }, index) => (
            <div key={label} className="flex items-center gap-3 rounded-xl bg-white/10 px-4 py-3">
              <Icon aria-hidden className="h-4 w-4 shrink-0" />
              <p className="min-w-0 flex-1 text-sm"><span className="block text-white/90">{label}</span><span className="block truncate font-semibold">{name}</span></p>
              <p className="font-semibold tabular-nums">{index ? "−" : "+"} {shown}</p>
            </div>
          ))}
          <p className="flex gap-2.5 pt-1 text-sm text-white/95"><ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /><span>{secondPerson
            ? <>Someone else must approve it before it counts, because your company asks for a second person.{isAdmin && <> <Link to="/app/accounting/setup" className="font-semibold underline underline-offset-2">Change this</Link></>}</>
            : "It counts straight away. Entries can’t be deleted, but you can take one back out."}</span></p>
        </section>
      </div>
    </div>
  );
}
