import { useMemo, useState } from "react";
import { Loader2, MoreHorizontal, Pencil, Plus, Search, Trash2, Upload, FileText, Users, Building2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { useIsMobile } from "@/hooks/use-mobile";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useCustomers, useDeleteCustomer, useInvoices, type DBCustomer } from "@/hooks/useCompanyData";
import { formatNGN } from "@/lib/format";
import { toast } from "sonner";

const PAGE_SIZE = 25;

export default function Customers() {
  const navigate = useNavigate();
  const { data: loadedCustomers, isLoading, isError, isFetching, refetch } = useCustomers();
  const customers = useMemo(() => loadedCustomers ?? [], [loadedCustomers]);
  const { data: loadedInvoices, isError: invoicesFailed } = useInvoices();
  const invoices = useMemo(() => loadedInvoices ?? [], [loadedInvoices]);
  const isMobile = useIsMobile();
  const del = useDeleteCustomer();
  const [toDelete, setToDelete] = useState<DBCustomer | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [cityFilter, setCityFilter] = useState<string>("all");
  const [outstandingOnly, setOutstandingOnly] = useState(false);
  const [page, setPage] = useState(1);

  const stats = useMemo(() => {
    const map: Record<string, { count: number; outstanding: number }> = {};
    for (const inv of invoices) {
      if (!inv.customer_id) continue;
      if (!map[inv.customer_id]) map[inv.customer_id] = { count: 0, outstanding: 0 };
      map[inv.customer_id].count += 1;
      if (["Submitted", "Validated", "Approved", "Ready"].includes(inv.status)) {
        map[inv.customer_id].outstanding += Number(inv.total);
      }
    }
    return map;
  }, [invoices]);

  const statuses = useMemo(
    () => Array.from(new Set(customers.map((c) => c.status).filter(Boolean))).sort(),
    [customers],
  );
  const cities = useMemo(
    () => Array.from(new Set(customers.map((c) => c.city).filter((v): v is string => Boolean(v?.trim())))).sort(),
    [customers],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (cityFilter !== "all" && (c.city ?? "") !== cityFilter) return false;
      if (outstandingOnly && (stats[c.id]?.outstanding ?? 0) <= 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.tin?.toLowerCase().includes(q) ?? false) ||
        (c.email?.toLowerCase().includes(q) ?? false) ||
        (c.city?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [customers, search, statusFilter, cityFilter, outstandingOnly, stats]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await del.mutateAsync(toDelete.id);
      toast.success(`Customer "${toDelete.name}" deleted`);
    } catch (error) {
      toast.error("Failed to delete", {
        description: error instanceof Error ? error.message : "An unexpected error occurred.",
      });
    } finally {
      setToDelete(null);
    }
  };

  // Invoice totals come from a separate request; never show ₦0 for a figure that did not load.
  const invoiceFigure = (value: string) => (loadedInvoices ? value : invoicesFailed ? "Unavailable" : "…");

  const renderStatus = (c: DBCustomer) => (
    <Badge variant={c.status === "Active" ? "default" : "secondary"} className={c.status === "Active" ? "bg-success/15 text-success hover:bg-success/15" : ""}>{c.status}</Badge>
  );

  const renderActions = (c: DBCustomer) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0 text-muted-foreground hover:text-foreground md:h-8 md:w-8"
          aria-label={`Actions for ${c.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Actions
        </DropdownMenuLabel>
        <DropdownMenuItem onClick={() => navigate(`/app/crm/accounts/${c.id}`)}>
          <Building2 className="mr-2 h-4 w-4" /> Open CRM Account
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate(`/app/customers/${c.id}/edit`)}>
          <Pencil className="mr-2 h-4 w-4" /> Edit
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate(`/app/invoices?customer=${encodeURIComponent(c.id)}`)}>
          <FileText className="mr-2 h-4 w-4" /> View invoices
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onClick={() => setToDelete(c)}
        >
          <Trash2 className="mr-2 h-4 w-4" /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Manage the businesses you invoice."
        actions={
          <>
            <Button variant="outline" size="sm" asChild className="gap-1.5">
              <Link to="/app/crm/setup?section=data">
                <Upload className="h-4 w-4" /> Import
              </Link>
            </Button>
            <Button size="sm" asChild className="gap-1.5">
              <Link to="/app/customers/new">
                <Plus className="h-4 w-4" /> Add customer
              </Link>
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-6">
        {isError && loadedCustomers && (
          <RefreshFailedNotice subject="customers" onRetry={() => void refetch()} retrying={isFetching} />
        )}
        <Card className="flex flex-wrap items-center gap-2 p-3 shadow-elegant-sm">
          <div className="relative min-w-0 basis-full md:min-w-[220px] md:flex-1 md:basis-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search by name, TIN, email, or city"
              className="h-9 pl-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
            <SelectTrigger className="h-9 w-[140px]" aria-label="Filter by status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {statuses.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={cityFilter} onValueChange={(v) => { setCityFilter(v); setPage(1); }}>
            <SelectTrigger className="h-9 w-[150px]" aria-label="Filter by city">
              <SelectValue placeholder="City" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All cities</SelectItem>
              {cities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            variant={outstandingOnly ? "secondary" : "outline"}
            size="sm"
            aria-pressed={outstandingOnly}
            disabled={!loadedInvoices}
            onClick={() => { setOutstandingOnly((v) => !v); setPage(1); }}
          >
            Outstanding only
          </Button>
        </Card>

        <Card className="shadow-elegant-sm">
          {isLoading ? (
            <div className="flex items-center justify-center px-6 py-16 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading customers…
            </div>
          ) : isError && !loadedCustomers ? (
            <LoadError subject="customers" onRetry={() => void refetch()} retrying={isFetching} />
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Users className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-semibold">
                  {customers.length === 0 ? "No customers yet" : "No customers match your filters"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {customers.length === 0 ? "Add your first customer to start invoicing." : "Adjust your search or filters."}
                </p>
              </div>
              {customers.length === 0 && (
                <Button asChild size="sm" className="gap-1.5 mt-2">
                  <Link to="/app/customers/new"><Plus className="h-4 w-4" /> Add customer</Link>
                </Button>
              )}
            </div>
          ) : (
            <>
              {isMobile ? (
                <ul className="divide-y divide-border">
                  {pagedRows.map((c) => {
                    const s = stats[c.id] ?? { count: 0, outstanding: 0 };
                    return (
                      <li key={c.id} className="flex items-start gap-2 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <Link to={`/app/crm/accounts/${c.id}`} className="block break-words text-sm font-semibold text-foreground">
                            {c.name}
                          </Link>
                          <p className="break-words text-sm text-muted-foreground">
                            {[c.city, c.phone ?? c.email].filter(Boolean).join(" · ") || "No contact details"}
                          </p>
                          {c.tin && <p className="text-sm text-muted-foreground">TIN {c.tin}</p>}
                          <p className="mt-1.5 text-base font-semibold tabular-nums">
                            {invoiceFigure(formatNGN(s.outstanding))}
                            <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                              outstanding · {invoiceFigure(String(s.count))} {s.count === 1 && loadedInvoices ? "invoice" : "invoices"}
                            </span>
                          </p>
                          <div className="mt-1.5">{renderStatus(c)}</div>
                        </div>
                        {renderActions(c)}
                      </li>
                    );
                  })}
                </ul>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 text-left font-medium">Customer</th>
                      <th className="px-5 py-3 text-left font-medium">TIN</th>
                      <th className="px-5 py-3 text-left font-medium">City</th>
                      <th className="px-5 py-3 text-right font-medium">Invoices</th>
                      <th className="px-5 py-3 text-right font-medium">Outstanding</th>
                      <th className="px-5 py-3 text-left font-medium">Status</th>
                      <th className="w-12 px-5 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {pagedRows.map((c) => {
                      const s = stats[c.id] ?? { count: 0, outstanding: 0 };
                      return (
                        <tr key={c.id} className="group border-b border-border last:border-0 hover:bg-muted/30">
                          <td className="px-5 py-3">
                            <Link to={`/app/crm/accounts/${c.id}`} className="font-medium text-foreground hover:text-primary hover:underline">
                              {c.name}
                            </Link>
                            <div className="text-xs text-muted-foreground">
                              {[c.email, c.phone].filter(Boolean).join(" · ") || "—"}
                            </div>
                          </td>
                          <td className="px-5 py-3 whitespace-nowrap font-mono text-xs text-muted-foreground">{c.tin ?? "—"}</td>
                          <td className="px-5 py-3 text-muted-foreground">{c.city ?? "—"}</td>
                          <td className="px-5 py-3 text-right tabular-nums">{invoiceFigure(String(s.count))}</td>
                          <td className="px-5 py-3 text-right tabular-nums font-medium">{invoiceFigure(formatNGN(s.outstanding))}</td>
                          <td className="px-5 py-3">
                            {renderStatus(c)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            {renderActions(c)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              )}
              <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-muted-foreground">
                <span>
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length}
                </span>
                <div className="flex items-center gap-2">
                  <span>Page {safePage} / {totalPages}</span>
                  <Button variant="ghost" size="sm" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</Button>
                  <Button variant="ghost" size="sm" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next</Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete customer?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove <span className="font-medium text-foreground">{toDelete?.name}</span> from your customer list. Existing invoices issued to this customer will not be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete customer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
