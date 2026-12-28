import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronDown, Loader2, Plus, Settings2 } from "lucide-react";
import { Navigate } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { PaymentsAccountCard } from "@/components/accounting/PaymentsAccountCard";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import {
  useAccountingFiscalYears,
  useAccountingPeriods,
  useAccountingSettings,
  useCloseFiscalYear,
  useCreateAccountingPeriod,
  useCreateFiscalYear,
  useSetAccountingPeriodStatus,
  useUpdateAccountingSettings,
} from "@/hooks/useAccountingOperations";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { PERIOD_STATUSES } from "@/lib/accounting/operations";
import type { AccountingFiscalYear, AccountingPeriod, AccountingPeriodStatus } from "@/integrations/supabase/appSchema";

const emptyFiscalForm = { name: "", starts_on: "", ends_on: "" };
const emptyPeriodForm = { fiscal_year_id: "", name: "", starts_on: "", ends_on: "" };
const EMPTY_PERIODS: AccountingPeriod[] = [];

function dateRangeOverlaps(startA: string, endA: string, startB: string, endB: string) {
  return startA <= endB && startB <= endA;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}

function isSupportedCurrencyCode(value: string) {
  if (!/^[A-Z]{3}$/.test(value)) return false;
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "currency") => string[] };
  if (typeof intl.supportedValuesOf === "function") return intl.supportedValuesOf("currency").includes(value);
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: value }).resolvedOptions().currency === value;
  } catch {
    return false;
  }
}

function statusClass(status: string) {
  if (status === "open") return "border-success/30 bg-success/10 text-success";
  if (status === "closed") return "border-muted bg-muted text-muted-foreground";
  return "border-warning/30 bg-warning/10 text-warning";
}

function QueryError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm" role="alert">
      <span className="min-w-0 text-destructive">{errorText(error)}</span>
      <Button variant="outline" size="sm" onClick={retry}>Retry</Button>
    </div>
  );
}

export default function AccountingSetup() {
  const { companyId, roles } = useAuth();
  const authorized = Boolean(companyId) && canManageAccounting(roles);
  const settingsQuery = useAccountingSettings();
  const yearsQuery = useAccountingFiscalYears();
  const periodsQuery = useAccountingPeriods();
  const updateSettings = useUpdateAccountingSettings();
  const createYear = useCreateFiscalYear();
  const closeYear = useCloseFiscalYear();
  const createPeriod = useCreateAccountingPeriod();
  const setPeriodStatus = useSetAccountingPeriodStatus();

  const settings = settingsQuery.data;
  const fiscalYears = yearsQuery.data ?? [];
  const periods = periodsQuery.data ?? EMPTY_PERIODS;
  const [baseCurrency, setBaseCurrency] = useState("");
  const [decimalPlaces, setDecimalPlaces] = useState("");
  const [separateApprover, setSeparateApprover] = useState(false);
  const [settingsLoadedFor, setSettingsLoadedFor] = useState<string | null>(null);
  const [yearDialogOpen, setYearDialogOpen] = useState(false);
  const [periodDialogOpen, setPeriodDialogOpen] = useState(false);
  const [fiscalForm, setFiscalForm] = useState(emptyFiscalForm);
  const [periodForm, setPeriodForm] = useState(emptyPeriodForm);
  const [fiscalError, setFiscalError] = useState<string | null>(null);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [closingYear, setClosingYear] = useState<AccountingFiscalYear | null>(null);
  const [pendingStatus, setPendingStatus] = useState<{ period: AccountingPeriod; status: AccountingPeriodStatus } | null>(null);
  const [expandedYears, setExpandedYears] = useState<Record<string, boolean>>({});
  const settingsReady = settingsLoadedFor === companyId;

  useEffect(() => {
    setBaseCurrency(settings?.base_currency ?? "");
    setDecimalPlaces(settings ? String(settings.decimal_places) : "");
    setSeparateApprover(settings?.require_separate_approver ?? false);
    setSettingsLoadedFor(companyId);
  }, [companyId, settings]);

  useEffect(() => {
    setYearDialogOpen(false);
    setPeriodDialogOpen(false);
    setClosingYear(null);
    setPendingStatus(null);
    setFiscalForm(emptyFiscalForm);
    setPeriodForm(emptyPeriodForm);
    setFiscalError(null);
    setPeriodError(null);
    setExpandedYears({});
  }, [companyId]);

  const periodsByYear = useMemo(() => {
    const grouped = new Map<string, AccountingPeriod[]>();
    for (const period of periods) {
      const existing = grouped.get(period.fiscal_year_id) ?? [];
      existing.push(period);
      grouped.set(period.fiscal_year_id, existing);
    }
    return grouped;
  }, [periods]);

  if (!authorized) return <Navigate to="/app/dashboard" replace />;

  const saveSettings = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const currency = baseCurrency.trim().toUpperCase();
    const precision = Number(decimalPlaces);
    if (!isSupportedCurrencyCode(currency)) {
      toast.error("Choose a supported three-letter currency code.");
      return;
    }
    if (!Number.isInteger(precision) || precision < 0) {
      toast.error("Decimal places must be a non-negative whole number.");
      return;
    }
    try {
      await updateSettings.mutateAsync({
        p_base_currency: currency,
        p_decimal_places: precision,
        p_require_separate_approver: separateApprover,
      });
      toast.success("Accounting settings saved");
    } catch (error) {
      setBaseCurrency(settings?.base_currency ?? "");
      setDecimalPlaces(settings ? String(settings.decimal_places) : "");
      setSeparateApprover(settings?.require_separate_approver ?? false);
      toast.error("Settings could not be saved", { description: errorText(error) });
    }
  };

  const submitFiscalYear = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFiscalError(null);
    const name = fiscalForm.name.trim();
    if (!name || !fiscalForm.starts_on || !fiscalForm.ends_on) {
      setFiscalError("Name, start date, and end date are required.");
      return;
    }
    if (fiscalForm.starts_on > fiscalForm.ends_on) {
      setFiscalError("The fiscal year end must be on or after its start.");
      return;
    }
    if (fiscalYears.some((year) => dateRangeOverlaps(fiscalForm.starts_on, fiscalForm.ends_on, year.starts_on, year.ends_on))) {
      setFiscalError("This date range overlaps an existing fiscal year.");
      return;
    }
    try {
      await createYear.mutateAsync({ p_name: name, p_starts_on: fiscalForm.starts_on, p_ends_on: fiscalForm.ends_on });
      toast.success("Fiscal year created");
      setYearDialogOpen(false);
      setFiscalForm(emptyFiscalForm);
    } catch (error) {
      setFiscalError(errorText(error));
    }
  };

  const submitPeriod = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPeriodError(null);
    const parentYear = fiscalYears.find((year) => year.id === periodForm.fiscal_year_id);
    if (!parentYear || !periodForm.name.trim() || !periodForm.starts_on || !periodForm.ends_on) {
      setPeriodError("Fiscal year, name, start date, and end date are required.");
      return;
    }
    if (periodForm.starts_on > periodForm.ends_on) {
      setPeriodError("The period end must be on or after its start.");
      return;
    }
    if (periodForm.starts_on < parentYear.starts_on || periodForm.ends_on > parentYear.ends_on) {
      setPeriodError("The period must fall within the selected fiscal year.");
      return;
    }
    const siblings = periodsByYear.get(parentYear.id) ?? [];
    if (siblings.some((period) => dateRangeOverlaps(periodForm.starts_on, periodForm.ends_on, period.starts_on, period.ends_on))) {
      setPeriodError("This date range overlaps another period in the fiscal year.");
      return;
    }
    try {
      await createPeriod.mutateAsync({
        p_fiscal_year_id: parentYear.id,
        p_name: periodForm.name.trim(),
        p_starts_on: periodForm.starts_on,
        p_ends_on: periodForm.ends_on,
      });
      toast.success("Accounting period created");
      setPeriodDialogOpen(false);
      setPeriodForm(emptyPeriodForm);
    } catch (error) {
      setPeriodError(errorText(error));
    }
  };

  const confirmCloseFiscalYear = async () => {
    if (!closingYear) return;
    try {
      await closeYear.mutateAsync(closingYear.id);
      toast.success(`Fiscal year “${closingYear.name}” closed`);
    } catch (error) {
      toast.error("Fiscal year could not be closed", { description: errorText(error) });
    } finally {
      setClosingYear(null);
    }
  };

  const confirmPeriodStatus = async () => {
    if (!pendingStatus) return;
    const { period, status } = pendingStatus;
    try {
      await setPeriodStatus.mutateAsync({ periodId: period.id, status });
      toast.success(`Period status changed to ${status}`);
    } catch (error) {
      toast.error("Period status could not be changed", { description: errorText(error) });
    } finally {
      setPendingStatus(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Accounting setup"
        description="Configure the accounting basis, fiscal calendar, and posting periods for this company."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setPeriodDialogOpen(true)} disabled={fiscalYears.length === 0} className="gap-1.5"><Plus className="h-4 w-4" />Add period</Button>
            <Button size="sm" onClick={() => setYearDialogOpen(true)} className="gap-1.5"><Plus className="h-4 w-4" />Add fiscal year</Button>
          </>
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        <section aria-labelledby="accounting-settings-title">
          <div className="mb-3 flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-muted-foreground" />
            <h2 id="accounting-settings-title" className="text-base font-semibold">Accounting settings</h2>
          </div>
          {settingsQuery.isLoading ? (
            <Card className="flex min-h-32 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading settings…</Card>
          ) : settingsQuery.isError ? (
            <QueryError error={settingsQuery.error} retry={() => void settingsQuery.refetch()} />
          ) : (
            <Card className="p-4 md:p-5">
              <form onSubmit={saveSettings} className="space-y-5">
                {!settings && <p className="text-sm text-muted-foreground">Accounting has not been configured for this company yet.</p>}
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="base-currency">Base currency</Label>
                    <Input id="base-currency" required minLength={3} maxLength={3} autoCapitalize="characters" value={settingsReady ? baseCurrency : ""} onChange={(event) => setBaseCurrency(event.target.value)} placeholder="e.g. NGN" />
                    <p className="text-xs text-muted-foreground">Three-letter ISO currency code.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="decimal-places">Decimal places</Label>
                    <Input id="decimal-places" type="number" min="0" step="1" required value={settingsReady ? decimalPlaces : ""} onChange={(event) => setDecimalPlaces(event.target.value)} />
                    <p className="text-xs text-muted-foreground">Precision used to validate journal amounts.</p>
                  </div>
                  <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                    <div><Label htmlFor="separate-approver">Require separate approver</Label><p className="mt-1 text-xs text-muted-foreground">Approval and posting must be performed by different users.</p></div>
                    <Switch id="separate-approver" checked={settingsReady && separateApprover} onCheckedChange={setSeparateApprover} disabled={!settingsReady} />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={updateSettings.isPending || settingsLoadedFor !== companyId}>
                    {updateSettings.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Save settings
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </section>

        <PaymentsAccountCard />

        <section aria-labelledby="fiscal-years-title">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-muted-foreground" /><h2 id="fiscal-years-title" className="text-base font-semibold">Fiscal years and periods</h2></div>
            <div className="text-xs text-muted-foreground">Years can't overlap, and a closed period can't be used.</div>
          </div>
          {yearsQuery.isLoading || periodsQuery.isLoading ? (
            <Card className="flex min-h-40 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading fiscal calendar…</Card>
          ) : yearsQuery.isError ? (
            <QueryError error={yearsQuery.error} retry={() => void yearsQuery.refetch()} />
          ) : periodsQuery.isError ? (
            <QueryError error={periodsQuery.error} retry={() => void periodsQuery.refetch()} />
          ) : fiscalYears.length === 0 ? (
            <Card className="flex min-h-44 flex-col items-center justify-center gap-2 p-6 text-center">
              <CalendarDays className="h-7 w-7 text-muted-foreground" />
              <p className="text-sm font-semibold">No fiscal years yet</p>
              <p className="text-sm text-muted-foreground">Create a fiscal year before adding accounting periods.</p>
              <Button size="sm" onClick={() => setYearDialogOpen(true)} className="mt-1 gap-1.5"><Plus className="h-4 w-4" />Add fiscal year</Button>
            </Card>
          ) : (
            <div className="space-y-3">
              {fiscalYears.map((year) => {
                const yearPeriods = periodsByYear.get(year.id) ?? [];
                const expanded = expandedYears[year.id] ?? true;
                return (
                  <Card key={year.id} className="overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
                      <button type="button" className="flex min-w-0 items-center gap-3 text-left" onClick={() => setExpandedYears((current) => ({ ...current, [year.id]: !expanded }))}>
                        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "" : "-rotate-90"}`} />
                        <span className="min-w-0"><span className="block truncate text-sm font-semibold">{year.name}</span><span className="text-xs text-muted-foreground">{year.starts_on} to {year.ends_on}</span></span>
                      </button>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className={statusClass(year.status)}>{year.status}</Badge>
                        {year.status === "open" && <Button variant="outline" size="sm" onClick={() => setClosingYear(year)}>Close year</Button>}
                      </div>
                    </div>
                    {expanded && (
                      <div className="divide-y divide-border">
                        {yearPeriods.length === 0 ? (
                          <p className="px-4 py-6 text-center text-sm text-muted-foreground">No periods in this fiscal year.</p>
                        ) : yearPeriods.map((period) => (
                          <div key={period.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                            <div className="min-w-0"><p className="truncate text-sm font-medium">{period.name}</p><p className="text-xs text-muted-foreground">{period.starts_on} to {period.ends_on}</p></div>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className={statusClass(period.status)}>{period.status}</Badge>
                              <Select value={period.status} onValueChange={(value) => setPendingStatus({ period, status: value as AccountingPeriodStatus })}>
                                <SelectTrigger aria-label={`Change status for ${period.name}`} className="h-8 w-32"><SelectValue /></SelectTrigger>
                                <SelectContent>{PERIOD_STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent>
                              </Select>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <Dialog open={yearDialogOpen} onOpenChange={setYearDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create fiscal year</DialogTitle><DialogDescription>Fiscal-year ranges cannot overlap.</DialogDescription></DialogHeader>
          <form onSubmit={submitFiscalYear} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="fiscal-name">Name</Label><Input id="fiscal-name" value={fiscalForm.name} onChange={(event) => setFiscalForm((form) => ({ ...form, name: event.target.value }))} required /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="fiscal-start">Starts on</Label><Input id="fiscal-start" type="date" value={fiscalForm.starts_on} onChange={(event) => setFiscalForm((form) => ({ ...form, starts_on: event.target.value }))} required /></div>
              <div className="space-y-2"><Label htmlFor="fiscal-end">Ends on</Label><Input id="fiscal-end" type="date" min={fiscalForm.starts_on || undefined} value={fiscalForm.ends_on} onChange={(event) => setFiscalForm((form) => ({ ...form, ends_on: event.target.value }))} required /></div>
            </div>
            {fiscalError && <p role="alert" className="text-sm text-destructive">{fiscalError}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setYearDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={createYear.isPending}>{createYear.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create fiscal year</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={periodDialogOpen} onOpenChange={setPeriodDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create accounting period</DialogTitle><DialogDescription>Periods must stay within their fiscal year and cannot overlap.</DialogDescription></DialogHeader>
          <form onSubmit={submitPeriod} className="space-y-4">
            <div className="space-y-2"><Label>Fiscal year</Label><Select value={periodForm.fiscal_year_id} onValueChange={(value) => setPeriodForm((form) => ({ ...form, fiscal_year_id: value }))}><SelectTrigger aria-label="Fiscal year"><SelectValue placeholder="Choose a fiscal year" /></SelectTrigger><SelectContent>{fiscalYears.filter((year) => year.status === "open").map((year) => <SelectItem key={year.id} value={year.id}>{year.name} · {year.starts_on} to {year.ends_on}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label htmlFor="period-name">Name</Label><Input id="period-name" value={periodForm.name} onChange={(event) => setPeriodForm((form) => ({ ...form, name: event.target.value }))} required /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="period-start">Starts on</Label><Input id="period-start" type="date" value={periodForm.starts_on} onChange={(event) => setPeriodForm((form) => ({ ...form, starts_on: event.target.value }))} required /></div>
              <div className="space-y-2"><Label htmlFor="period-end">Ends on</Label><Input id="period-end" type="date" min={periodForm.starts_on || undefined} value={periodForm.ends_on} onChange={(event) => setPeriodForm((form) => ({ ...form, ends_on: event.target.value }))} required /></div>
            </div>
            {periodError && <p role="alert" className="text-sm text-destructive">{periodError}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPeriodDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={createPeriod.isPending}>{createPeriod.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create period</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(closingYear)} onOpenChange={(open) => !open && setClosingYear(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Close fiscal year “{closingYear?.name}”?</AlertDialogTitle><AlertDialogDescription>Closing prevents further activity in this fiscal year. The server will reject closure unless every period is closed and no draft, submitted, or approved journals remain.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={closeYear.isPending}>Cancel</AlertDialogCancel><AlertDialogAction disabled={closeYear.isPending} onClick={(event) => { event.preventDefault(); void confirmCloseFiscalYear(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{closeYear.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Close fiscal year</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(pendingStatus)} onOpenChange={(open) => !open && setPendingStatus(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Change period status?</AlertDialogTitle><AlertDialogDescription>Change “{pendingStatus?.period.name}” from {pendingStatus?.period.status} to {pendingStatus?.status}. The server may reject a transition that conflicts with journal activity.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={setPeriodStatus.isPending}>Cancel</AlertDialogCancel><AlertDialogAction disabled={setPeriodStatus.isPending} onClick={(event) => { event.preventDefault(); void confirmPeriodStatus(); }}>{setPeriodStatus.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm status</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>

      {(createYear.isPending || createPeriod.isPending || setPeriodStatus.isPending) && <span className="sr-only" role="status">Saving accounting setup</span>}
    </div>
  );
}
