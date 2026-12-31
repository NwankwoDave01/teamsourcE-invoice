import { useState, type FormEvent, type ReactNode } from "react";
import { Banknote, Loader2, Lock, LockOpen, Plus, ShieldCheck } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { toast } from "sonner";
import { CARD, IconTile, PageLoading, Problem } from "@/components/accounting/AccountingLook";
import { BankAccountsCard } from "@/components/accounting/BankAccountsCard";
import { FormField } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingFiscalYears, useAccountingPeriods, useAccountingSettings, useAddYear, useCloseFiscalYear, useJournalCounts, useSetAccountingPeriodStatus, useUpdateAccountingSettings } from "@/hooks/useAccountingOperations";
import { dayWords, isoDay, monthName, monthToClose, nextYearPlan } from "@/lib/accounting/calendar";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import type { SettingsUpdate } from "@/lib/accounting/operations";
import { accountingProblem } from "@/lib/accounting/words";
import type { AccountingPeriod, AccountingSettings } from "@/integrations/supabase/appSchema";
import { cn } from "@/lib/utils";

const currencyName = (code: string) => { try { return new Intl.DisplayNames("en", { type: "currency" }).of(code) ?? code; } catch { return code; } };
const isCurrency = (code: string) => {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "currency") => string[] };
  return /^[A-Z]{3}$/.test(code) && (typeof intl.supportedValuesOf !== "function" || intl.supportedValuesOf("currency").includes(code));
};
/** Every setting is sent each time, because any left out would go back to its starting value. */
const allSettings = (settings: AccountingSettings | null | undefined): Required<SettingsUpdate> => ({
  p_base_currency: settings?.base_currency ?? "NGN", p_decimal_places: settings?.decimal_places ?? 2, p_require_separate_approver: settings?.require_separate_approver ?? true,
});

export default function AccountingSetup() {
  const { companyId, roles } = useAuth();
  if (!companyId || !canManageAccounting(roles)) return <Navigate to="/app/dashboard" replace />;
  const isAdmin = roles.includes("company_admin");
  return (
    <div key={companyId}>
      <PageHeader title="Accounting setup" description={isAdmin ? "Choose where payments go, who must approve, and which months are closed." : "Only a company admin can change these."} />
      <div className="space-y-4 p-4 md:p-6">
        <MonthsCard isAdmin={isAdmin} />
        <div className="grid items-start gap-4 lg:grid-cols-2"><BankAccountsCard /><RulesCard isAdmin={isAdmin} /></div>
      </div>
    </div>
  );
}

function Ask({ title, note, yes, busy, problem, onYes, onClose, children }: { title: string; note: ReactNode; yes: string; busy: boolean; problem: ReactNode; onYes: () => void; onClose: () => void; children?: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{note}</DialogDescription></DialogHeader>
        {children}{problem}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={onYes}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{yes}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MonthsCard({ isAdmin }: { isAdmin: boolean }) {
  const today = isoDay(new Date());
  const years = useAccountingFiscalYears();
  const periods = useAccountingPeriods();
  const setStatus = useSetAccountingPeriodStatus();
  const addYear = useAddYear();
  const closeYear = useCloseFiscalYear();
  const [picked, setPicked] = useState<string | null>(null);
  const [month, setMonth] = useState<AccountingPeriod | null>(null);
  const [asking, setAsking] = useState<"add" | "close-year" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const failed = years.isError || periods.isError;
  if (!years.data || !periods.data) {
    return <div className={CARD}>{failed ? <LoadError subject="your months" onRetry={() => { void years.refetch(); void periods.refetch(); }} retrying={years.isFetching || periods.isFetching} /> : <PageLoading />}</div>;
  }

  const ordered = [...years.data].sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const year = ordered.find((item) => item.id === picked) ?? ordered.find((item) => item.starts_on <= today && item.ends_on >= today) ?? ordered.at(-1);
  const months = periods.data.filter((item) => item.fiscal_year_id === year?.id).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const ready = year?.status === "open" ? monthToClose(months, today) : null;
  const plan = nextYearPlan(years.data, periods.data, today);
  const canCloseYear = year?.status === "open" && year.ends_on < today && months.length > 0 && months.every((item) => item.status === "closed") && plan.year?.id !== year.id;
  const busy = setStatus.isPending || addYear.isPending || closeYear.isPending;
  const ask = (act: () => void) => { setProblem(null); act(); };
  const done = () => { setMonth(null); setAsking(null); };
  const run = async (act: () => Promise<unknown>, words: string) => {
    setProblem(null);
    try { await act(); toast.success(words); done(); } catch (error) { setProblem(accountingProblem(error)); }
  };
  const problemWords = <><Problem text={problem} />{problem?.startsWith("Some entries") && <Link to="/app/accounting/journals?show=drafts" className="text-sm font-medium text-primary hover:underline">Open journal entries</Link>}</>;

  return (
    <section aria-labelledby="your-months" className={cn(CARD, "panel-in p-5")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 id="your-months" className="font-semibold">Your months{year && ` in ${year.name}`}</h2><p className="text-sm text-muted-foreground">Close a month when everything for it is in. Nobody can add to a closed month.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {ordered.length > 1 && year && <Select value={year.id} onValueChange={setPicked}><SelectTrigger aria-label="Year" className="h-9 w-28"><SelectValue /></SelectTrigger><SelectContent>{ordered.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select>}
          {isAdmin && <Button size="sm" className="gap-1.5" onClick={() => ask(() => setAsking("add"))}><Plus className="h-4 w-4" />{plan.year ? `Finish adding ${plan.name}` : `Add ${plan.name}`}</Button>}
        </div>
      </div>
      {months.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">No months yet. Sales and expenses wait until a year is added.</p> : (
        <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">{months.map((item) => {
          const now = item.starts_on <= today && item.ends_on >= today;
          const closing = item.id === ready?.id;
          const isOpen = item.status === "open";
          const Icon = isOpen ? LockOpen : Lock;
          const words = isOpen ? (closing ? "Ready to close" : "Open") : "Closed";
          return (
            <li key={item.id}><button type="button" disabled={!isAdmin || year?.status !== "open"} onClick={() => ask(() => setMonth(item))} aria-label={`${monthName(item)}: ${words}`}
              className={cn("w-full rounded-xl px-3.5 py-3 text-left transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:shadow-elegant-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                now && isOpen ? "bg-gradient-brand text-white" : closing ? "bg-orange-50 text-orange-800 shadow-[inset_0_0_0_1.5px_theme(colors.orange.300)]" : isOpen ? "bg-accent/60" : "bg-muted text-muted-foreground")}>
              <span className={cn("block text-sm font-semibold", !(now && isOpen) && !closing && "text-foreground")}>{monthName(item, false)}</span>
              <span className="mt-0.5 flex items-center gap-1.5 text-xs font-medium"><Icon aria-hidden className="h-3 w-3" />{words}</span>
            </button></li>
          );
        })}</ul>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{year?.status === "closed" ? `${year.name} is closed.` : isAdmin && months.length > 0 ? "Press a month to close it or open it again." : ""}</p>
        {isAdmin && ready && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => ask(() => setMonth(ready))}><Lock className="h-4 w-4" />Close {monthName(ready, false)}</Button>}
        {isAdmin && canCloseYear && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => ask(() => setAsking("close-year"))}><Lock className="h-4 w-4" />Close the year {year.name}</Button>}
      </div>

      {month && (month.status === "open"
        ? <Ask title={`Close ${monthName(month)}?`} note={`Nobody can add or take out entries dated in it.${month.ends_on >= today ? " It isn’t over yet, so new sales in it will wait outside your accounts." : ""} You can open it again later.`} yes={`Close ${monthName(month, false)}`} busy={busy} problem={problemWords} onClose={done} onYes={() => void run(() => setStatus.mutateAsync({ periodId: month.id, status: "closed" }), `${monthName(month)} is closed`)} />
        : <Ask title={`Open ${monthName(month)} again?`} note="Entries can then be added to it, which changes figures you may already have shared." yes={`Open ${monthName(month, false)}`} busy={busy} problem={problemWords} onClose={done} onYes={() => void run(() => setStatus.mutateAsync({ periodId: month.id, status: "open" }), `${monthName(month)} is open again`)} />)}
      {asking === "add" && <Ask title={plan.year ? `Finish adding ${plan.name}?` : `Add ${plan.name} to your accounts?`} note={plan.year ? `${plan.months.length} of its months ${plan.months.length === 1 ? "is" : "are"} still missing.` : `It runs from ${dayWords(plan.range.from)} to ${dayWords(plan.range.to)}, with ${plan.months.length} open months.`} yes={plan.year ? "Finish adding" : `Add ${plan.name}`} busy={busy} problem={problemWords} onClose={done} onYes={() => void run(() => addYear.mutateAsync(plan), `${plan.name} is in your accounts`)} />}
      {asking === "close-year" && year && <Ask title={`Close the year ${year.name}?`} note="This moves the year’s profit or loss into Retained Earnings, and its months can’t be opened again. Your reports for the year stay the same." yes={`Close ${year.name}`} busy={busy} problem={problemWords} onClose={done} onYes={() => void run(() => closeYear.mutateAsync(year.id), `${year.name} is closed`)} />}
    </section>
  );
}

function RulesCard({ isAdmin }: { isAdmin: boolean }) {
  const settings = useAccountingSettings();
  const counts = useJournalCounts();
  const update = useUpdateAccountingSettings();
  const [changing, setChanging] = useState(false);
  const [code, setCode] = useState("");
  const [decimals, setDecimals] = useState(2);
  const [problem, setProblem] = useState<string | null>(null);
  if (!settings.isSuccess) return <div className={CARD}>{settings.isError ? <LoadError subject="your settings" onRetry={() => void settings.refetch()} retrying={settings.isFetching} /> : <PageLoading words="Loading settings…" />}</div>;

  const current = allSettings(settings.data);
  const save = async (change: SettingsUpdate, words: string) => {
    setProblem(null);
    try { await update.mutateAsync({ ...current, ...change }); toast.success(words); setChanging(false); } catch (error) { setProblem(accountingProblem(error)); }
  };
  const submitCurrency = (event: FormEvent) => {
    event.preventDefault();
    const next = code.trim().toUpperCase();
    if (!isCurrency(next)) { setProblem("Enter a currency’s three letters, such as NGN or USD."); return; }
    void save({ p_base_currency: next, p_decimal_places: decimals }, "Currency saved");
  };
  // Amounts already in the accounts carry no other currency, so switching later would relabel them.
  const canChange = isAdmin && counts.data?.all === 0;
  return (
    <section aria-label="Approval and currency" className={cn(CARD, "p-5")}>
      <div className="flex items-center gap-3">
        <IconTile icon={ShieldCheck} hue="violet" />
        <div className="min-w-0 flex-1"><label htmlFor="second-person" className="font-semibold">Ask for a second person</label><p id="second-person-note" className="text-sm text-muted-foreground">{current.p_require_separate_approver ? "Whoever writes an entry can’t approve it too. You need at least two people with access to your accounts." : "One person can write an entry and add it to your accounts."}</p></div>
        <Switch id="second-person" aria-describedby="second-person-note" checked={current.p_require_separate_approver} disabled={!isAdmin || update.isPending} onCheckedChange={(on) => void save({ p_require_separate_approver: on }, on ? "A second person must now approve entries" : "One person can now add entries")} />
      </div>
      <div className="mt-4 flex items-center gap-3 border-t border-border pt-4">
        <IconTile icon={Banknote} hue="blue" />
        <div className="min-w-0 flex-1"><p className="font-semibold">Currency</p><p className="text-sm text-muted-foreground">{currencyName(current.p_base_currency)}{counts.data && counts.data.all > 0 ? ". It can’t change now that your accounts have entries." : ""}</p></div>
        {canChange && <Button size="sm" variant="outline" onClick={() => { setCode(current.p_base_currency); setDecimals(current.p_decimal_places); setProblem(null); setChanging(true); }}>Change</Button>}
      </div>
      {!changing && <div className="mt-3 empty:hidden"><Problem text={problem} /></div>}
      {changing && (
        <Dialog open onOpenChange={(open) => { if (!open && !update.isPending) setChanging(false); }}>
          <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md"><form className="space-y-4" onSubmit={submitCurrency}>
            <DialogHeader><DialogTitle>Change the currency of your accounts</DialogTitle><DialogDescription>Invoices in any other currency stay out of your accounts. You can’t change this once there are entries.</DialogDescription></DialogHeader>
            <FormField label="Currency" hint="Three letters, such as NGN.">{(id) => <Input id={id} required maxLength={3} value={code} onChange={(event) => { setCode(event.target.value); setProblem(null); }} className="uppercase" />}</FormField>
            <FormField label="Numbers after the point">{(id) => <Select value={String(decimals)} onValueChange={(next) => setDecimals(Number(next))}><SelectTrigger id={id}><SelectValue /></SelectTrigger><SelectContent>{[0, 1, 2, 3, 4].map((count) => <SelectItem key={count} value={String(count)}>{count === 0 ? "None" : count}</SelectItem>)}</SelectContent></Select>}</FormField>
            <Problem text={problem} />
            <DialogFooter><Button type="button" variant="outline" disabled={update.isPending} onClick={() => setChanging(false)}>Cancel</Button><Button type="submit" disabled={update.isPending}>{update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save currency</Button></DialogFooter>
          </form></DialogContent>
        </Dialog>
      )}
    </section>
  );
}
