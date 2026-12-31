import { useEffect, useState } from "react";
import { CalendarCheck, Coins, FileText, HandCoins, NotebookPen, Plus, Receipt, Search, Undo2, type LucideIcon } from "lucide-react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { CARD, EmptyState, EntryPill, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { ListTabs, PageButtons } from "@/components/shared/ListParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingJournals, useAccountingSettings, useJournalCounts } from "@/hooks/useAccountingOperations";
import { useEntryPeople } from "@/hooks/useLedger";
import { dayWords } from "@/lib/accounting/calendar";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { JOURNAL_GROUPS } from "@/lib/accounting/operations";
import { entryKind, entryReference, entryTitle, money, placesFor, type EntryKind, type Hue } from "@/lib/accounting/words";
import type { AccountingJournalStatus } from "@/integrations/supabase/appSchema";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;
type Group = "all" | keyof typeof JOURNAL_GROUPS;
const isGroup = (value: string | null): value is Group => value === "all" || (value !== null && value in JOURNAL_GROUPS);

const LOOK: Record<EntryKind, { icon: LucideIcon; hue: Hue; by: string }> = {
  invoice: { icon: FileText, hue: "blue", by: "Added by itself when the invoice was signed" },
  payment: { icon: HandCoins, hue: "green", by: "Added by itself from the payment" },
  undo: { icon: Undo2, hue: "cyan", by: "Undoes an earlier entry" },
  opening: { icon: Coins, hue: "violet", by: "Money you started with" },
  "year-end": { icon: CalendarCheck, hue: "grey", by: "Added when the year was closed" },
  person: { icon: Receipt, hue: "orange", by: "" },
};
const NEXT: Partial<Record<AccountingJournalStatus, string>> = { draft: "Finish", submitted: "Check", approved: "Finish", rejected: "Look" };
const ROW = "gap-x-4 px-5 lg:grid-cols-[minmax(0,1fr)_7rem_9rem_12.5rem_4.75rem]";

export default function JournalEntries() {
  const { companyId, roles } = useAuth();
  const authorized = Boolean(companyId) && canManageAccounting(roles);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const asked = params.get("show");
  const group: Group = isGroup(asked) ? asked : "all";
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(0);
  const settings = useAccountingSettings();
  const counts = useJournalCounts();
  const query = useAccountingJournals({ search, status: group === "all" ? "all" : JOURNAL_GROUPS[group], fromDate, toDate, page, pageSize: PAGE_SIZE });
  const nameOf = useEntryPeople();

  useEffect(() => {
    setSearch("");
    setFromDate("");
    setToDate("");
    setPage(0);
  }, [companyId]);

  if (!authorized) return <Navigate to="/app/dashboard" replace />;

  const rows = query.data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((query.data?.count ?? 0) / PAGE_SIZE));
  const filtered = Boolean(search || fromDate || toDate);
  const currency = settings.data?.base_currency ?? "NGN";
  const places = placesFor(rows.map((row) => row.amount), settings.data?.decimal_places ?? 2);
  const change = (act: () => void) => { act(); setPage(0); };
  const tab = (key: Group, label: string) => ({ key, label, count: counts.data?.[key] ?? 0 });

  return (
    <div>
      <PageHeader title="Journal entries" description="Everything written in your accounts, newest first." actions={<>
        <Button asChild size="sm" variant="outline" className="gap-1.5"><Link to="/app/accounting/journals/new"><NotebookPen className="h-4 w-4" />Journal entry</Link></Button>
        <Button asChild size="sm" className="gap-1.5"><Link to="/app/accounting/expenses/new"><Plus className="h-4 w-4" />Record an expense</Link></Button>
      </>} />
      <div className="p-4 md:p-6">
        <div className={cn(CARD, "overflow-hidden")}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <ListTabs label="Show" value={group} onChange={(key) => change(() => setParams(key === "all" ? {} : { show: key }, { replace: true }))}
              tabs={[tab("all", "All"), tab("approve", "To approve"), tab("drafts", "Drafts"), tab("in", "In your accounts")]} />
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <div className="relative w-full sm:w-48"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" /><Input aria-label="Search entries" placeholder="Search entries" value={search} onChange={(event) => change(() => setSearch(event.target.value))} className="h-9 pl-9 text-foreground" /></div>
              <Input aria-label="From date" type="date" value={fromDate} onChange={(event) => change(() => setFromDate(event.target.value))} className="h-9 w-40 text-foreground" />to
              <Input aria-label="To date" type="date" min={fromDate || undefined} value={toDate} onChange={(event) => change(() => setToDate(event.target.value))} className="h-9 w-40 text-foreground" />
            </div>
          </div>
          {query.isLoading ? <PageLoading words="Loading journal entries…" />
            : query.isError ? <LoadError subject="journal entries" onRetry={() => void query.refetch()} retrying={query.isFetching} />
            : rows.length === 0 ? (
              <EmptyState icon={NotebookPen} title={filtered ? "No entries match" : group === "approve" ? "Nothing to approve" : group === "drafts" ? "No drafts" : "No entries yet"}>
                {filtered ? <Button size="sm" variant="outline" onClick={() => change(() => { setSearch(""); setFromDate(""); setToDate(""); })}>Clear search and dates</Button>
                  : <p>Signed invoices and payments are added here by themselves. You add expenses.</p>}
              </EmptyState>
            ) : <>
              <div aria-hidden className={cn(ROW, "hidden border-b border-border bg-muted/40 py-2 text-xs font-medium text-muted-foreground lg:grid")}><span>Entry</span><span>Date</span><span className="text-right">Amount</span><span>Where it is</span></div>
              <ul>{rows.map((entry, index) => {
                const kind = entryKind(entry);
                const { icon, hue, by } = LOOK[kind];
                const writer = nameOf(entry.created_by);
                const reference = entryReference(entry);
                const to = `/app/accounting/journals/${entry.id}`;
                const title = entryTitle(entry.description);
                return (
                  <li key={entry.id} onClick={() => navigate(to)} className={cn(ROW, "row-in grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-y-1.5 border-b border-border py-3 text-sm transition-colors last:border-0 hover:bg-muted/40")} style={{ animationDelay: `${Math.min(index, 10) * 25}ms` }}>
                    <div className="flex min-w-0 items-center gap-3"><IconTile icon={icon} hue={hue} /><div className="min-w-0">
                      <Link to={to} onClick={(event) => event.stopPropagation()} className="block truncate font-semibold hover:text-primary hover:underline" title={title}>{title}</Link>
                      <p className="truncate text-muted-foreground"><span className="lg:hidden">{dayWords(entry.journal_date)} · </span>{[kind === "person" ? writer && `Written by ${writer}` : by, reference].filter(Boolean).join(" · ") || entry.journal_number}</p>
                    </div></div>
                    <span className="hidden text-muted-foreground lg:block">{dayWords(entry.journal_date)}</span>
                    <span className="text-right font-semibold tabular-nums">{money(entry.amount, currency, places)}</span>
                    <span className="col-span-2 pl-12 lg:col-span-1 lg:pl-0"><EntryPill status={entry.status} /></span>
                    <span className="hidden text-right lg:block"><Button asChild size="sm" variant="outline"><Link to={to} onClick={(event) => event.stopPropagation()} aria-label={`${NEXT[entry.status] ?? "Open"}: ${title}`}>{NEXT[entry.status] ?? "Open"}</Link></Button></span>
                  </li>
                );
              })}</ul>
              <PageButtons page={page + 1} pages={pages} onPage={(next) => setPage(next - 1)} />
            </>}
        </div>
      </div>
    </div>
  );
}
