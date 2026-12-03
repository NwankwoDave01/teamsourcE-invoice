import { useEffect, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, FilePlus2, Loader2, Search } from "lucide-react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingJournals } from "@/hooks/useAccountingOperations";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { JOURNAL_STATUSES } from "@/lib/accounting/operations";
import type { AccountingJournalStatus } from "@/integrations/supabase/appSchema";

const PAGE_SIZE = 25;
const statusColors: Record<AccountingJournalStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  submitted: "bg-info/10 text-info",
  approved: "bg-success/10 text-success",
  rejected: "bg-destructive/10 text-destructive",
  posted: "bg-primary/10 text-primary",
  reversed: "bg-warning/10 text-warning",
};

function formatDate(value: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}

export default function JournalEntries() {
  const { companyId, roles } = useAuth();
  const authorized = Boolean(companyId) && canManageAccounting(roles);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | AccountingJournalStatus>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(0);
  const query = useAccountingJournals({ search, status, fromDate, toDate, page, pageSize: PAGE_SIZE });

  useEffect(() => {
    setSearch("");
    setStatus("all");
    setFromDate("");
    setToDate("");
    setPage(0);
  }, [companyId]);

  if (!authorized) return <Navigate to="/app/dashboard" replace />;

  const totalPages = Math.max(1, Math.ceil((query.data?.count ?? 0) / PAGE_SIZE));
  const journals = query.data?.rows ?? [];

  return (
    <div>
      <PageHeader
        title="Journal entries"
        description="Prepare, review, post, and reverse company journal entries."
        actions={<Button asChild size="sm" className="gap-1.5"><Link to="/app/accounting/journals/new"><FilePlus2 className="h-4 w-4" />New journal</Link></Button>}
      />
      <div className="space-y-4 p-4 md:p-6">
        <Card className="flex flex-col gap-3 p-3 shadow-elegant-sm md:flex-row md:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search journals" placeholder="Search description or reference" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} className="h-9 pl-9" />
          </div>
          <Select value={status} onValueChange={(value) => { setStatus(value as typeof status); setPage(0); }}>
            <SelectTrigger aria-label="Filter journals by status" className="h-9 w-full md:w-44"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All statuses</SelectItem>{JOURNAL_STATUSES.map((value) => <SelectItem key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</SelectItem>)}</SelectContent>
          </Select>
          <div className="grid grid-cols-2 gap-2 md:flex">
            <Input aria-label="From date" type="date" value={fromDate} onChange={(event) => { setFromDate(event.target.value); setPage(0); }} className="h-9" />
            <Input aria-label="To date" type="date" min={fromDate || undefined} value={toDate} onChange={(event) => { setToDate(event.target.value); setPage(0); }} className="h-9" />
          </div>
        </Card>

        <Card className="overflow-hidden shadow-elegant-sm">
          {query.isLoading ? (
            <div className="flex min-h-56 items-center justify-center text-sm text-muted-foreground" role="status"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading journal entries…</div>
          ) : query.isError ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-5 text-center">
              <AlertCircle className="h-6 w-6 text-destructive" />
              <div><p className="text-sm font-semibold">Journal entries could not be loaded</p><p className="mt-1 max-w-lg text-sm text-muted-foreground">{errorText(query.error)}</p></div>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Try again</Button>
            </div>
          ) : journals.length === 0 ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-2 px-5 text-center">
              <FilePlus2 className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-semibold">No journal entries found</p>
              <p className="text-sm text-muted-foreground">Create a journal entry or adjust the filters.</p>
              <Button asChild size="sm" className="mt-1"><Link to="/app/accounting/journals/new">Create journal</Link></Button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-sm">
                  <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                    <tr><th scope="col" className="px-4 py-3 font-medium">Date</th><th scope="col" className="px-4 py-3 font-medium">Description</th><th scope="col" className="px-4 py-3 font-medium">Reference</th><th scope="col" className="px-4 py-3 font-medium">Entry</th><th scope="col" className="px-4 py-3 font-medium">Status</th><th scope="col" className="w-24 px-4 py-3" /></tr>
                  </thead>
                  <tbody>
                    {journals.map((journal) => (
                      <tr key={journal.id} className="border-b border-border last:border-0 hover:bg-muted/30" onClick={() => navigate(`/app/accounting/journals/${journal.id}`)}>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatDate(journal.journal_date)}</td>
                        <td className="max-w-[360px] px-4 py-3"><span className="block truncate font-medium">{journal.description}</span></td>
                        <td className="px-4 py-3 text-muted-foreground">{journal.reference || "—"}</td>
                        <td className="px-4 py-3 font-mono text-xs">{journal.entry_number || "—"}</td>
                        <td className="px-4 py-3"><Badge variant="secondary" className={statusColors[journal.status]}>{journal.status}</Badge></td>
                        <td className="px-4 py-3 text-right"><Button variant="ghost" size="sm" onClick={(event) => { event.stopPropagation(); navigate(`/app/accounting/journals/${journal.id}`); }}>Open</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
                <span className="text-xs text-muted-foreground">{query.data?.count ?? 0} journal entries</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs tabular-nums text-muted-foreground">Page {page + 1} of {totalPages}</span>
                  <Button variant="outline" size="icon" aria-label="Previous page" disabled={page === 0} onClick={() => setPage((value) => value - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                  <Button variant="outline" size="icon" aria-label="Next page" disabled={page + 1 >= totalPages} onClick={() => setPage((value) => value + 1)}><ChevronRight className="h-4 w-4" /></Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
