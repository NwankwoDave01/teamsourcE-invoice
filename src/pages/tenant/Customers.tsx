import { useMemo, useState } from "react";
import { Building2, FileText, Loader2, MoreHorizontal, Pencil, Plus, Search, Trash2, Upload, Users } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ReadyPanel, ReadyPill, TopBars, type ReadyFilter } from "@/components/nrs/Readiness";
import { ConfirmDelete, ListTabs, PageButtons } from "@/components/shared/ListParts";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCustomers, useDeleteCustomer, useInvoices, type DBCustomer } from "@/hooks/useCompanyData";
import type { BuyerType } from "@/lib/customerDraft";
import { customerMoney } from "@/lib/customerMoney";
import { formatNGN } from "@/lib/format";
import { customerGap } from "@/lib/nrs/readiness";

const PAGE_SIZE = 25;
const TYPES: { key: BuyerType; label: string }[] = [
  { key: "business", label: "Business" }, { key: "government", label: "Government" }, { key: "individual", label: "Individual" }, { key: "foreign", label: "Foreign" },
];
const typeOf = (customer: DBCustomer) => (customer.buyer_type as BuyerType | null) ?? "business";
const initials = (name: string) => name.split(/\s+/).filter((word) => /^[a-z0-9]/i.test(word)).slice(0, 2).map((word) => word[0].toUpperCase()).join("");

export default function Customers() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { data: loadedCustomers, isLoading, isError, isFetching, refetch } = useCustomers();
  const { data: loadedInvoices, isError: invoicesFailed } = useInvoices();
  const del = useDeleteCustomer();
  const [toDelete, setToDelete] = useState<DBCustomer | null>(null);
  const [search, setSearch] = useState("");
  const [type, setType] = useState<BuyerType | "all">("all");
  const [ready, setReady] = useState<ReadyFilter | null>(null);
  const [owing, setOwing] = useState(false);
  const [page, setPage] = useState(1);
  // Every filter starts again from the first page.
  const from1 = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  const customers = useMemo(() => (loadedCustomers ?? []).map((customer) => ({ customer, gap: customerGap(customer) })), [loadedCustomers]);
  const money = useMemo(() => customerMoney(loadedInvoices ?? [], new Date()), [loadedInvoices]);
  const owes = (id: string) => { const row = money.get(id); return Boolean(row && (row.owed > 0 || row.otherCurrency)); };
  const readyCount = customers.filter((row) => !row.gap).length;
  const top = customers.map(({ customer }) => ({ id: customer.id, name: customer.name, value: money.get(customer.id)?.owed ?? 0 }))
    .filter((row) => row.value > 0).sort((a, b) => b.value - a.value).slice(0, 3);

  const term = search.trim().toLowerCase();
  const shown = customers.filter(({ customer, gap }) =>
    (type === "all" || typeOf(customer) === type)
    && (!ready || (ready === "ready") === !gap)
    && (!owing || owes(customer.id))
    && (!term || [customer.name, customer.tin, customer.rc_number, customer.email, customer.phone, customer.city].some((value) => value?.toLowerCase().includes(term))));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const rows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await del.mutateAsync(toDelete.id);
      toast.success(`${toDelete.name} deleted`);
    } catch (error) {
      toast.error("The customer wasn't deleted", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setToDelete(null);
    }
  };

  // Amounts come from a separate request, so never show "Nothing" for a figure that did not load.
  const owedText = (id: string) => {
    if (!loadedInvoices) return <span className="text-muted-foreground">{invoicesFailed ? "Unavailable" : "…"}</span>;
    const row = money.get(id);
    if (row?.owed) return <span className="font-semibold">{formatNGN(row.owed)}{row.otherCurrency && <span className="block text-xs font-normal text-muted-foreground">plus other currencies</span>}</span>;
    return <span className="text-muted-foreground">{row?.otherCurrency ? "Other currency" : "Nothing"}</span>;
  };
  const countText = (id: string) => loadedInvoices ? String(money.get(id)?.count ?? 0) : invoicesFailed ? "–" : "…";

  const nrsDetails = (customer: DBCustomer, gap: string | null) => (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <ReadyPill gap={gap} />
      {gap && <Link to={`/app/customers/${customer.id}/edit`} aria-label={`Complete ${customer.name}`} className="text-sm font-semibold text-primary hover:underline">{gap.startsWith("Check") ? "Fix" : "Add"}</Link>}
    </span>
  );
  const about = (customer: DBCustomer) => [TYPES.find((row) => row.key === typeOf(customer))?.label, customer.status === "Disabled" && "Not active"].filter(Boolean).join(" · ");
  const avatar = (customer: DBCustomer) => <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">{initials(customer.name)}</span>;
  const actions = (customer: DBCustomer) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 text-muted-foreground hover:text-foreground md:h-8 md:w-8" aria-label={`Actions for ${customer.name}`}><MoreHorizontal className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => navigate(`/app/customers/${customer.id}/edit`)}><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate(`/app/invoices/new?customer=${encodeURIComponent(customer.id)}`)}><Plus className="mr-2 h-4 w-4" />New invoice</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate(`/app/invoices?customer=${encodeURIComponent(customer.id)}`)}><FileText className="mr-2 h-4 w-4" />View invoices</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate(`/app/crm/accounts/${customer.id}`)}><Building2 className="mr-2 h-4 w-4" />Open account</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setToDelete(customer)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Who you sell to, and who is ready for an NRS invoice."
        actions={<>
          <Button variant="outline" size="sm" asChild className="gap-1.5"><Link to="/app/crm/setup?section=data"><Upload className="h-4 w-4" />Import</Link></Button>
          <Button size="sm" asChild className="gap-1.5"><Link to="/app/customers/new"><Plus className="h-4 w-4" />Add customer</Link></Button>
        </>}
      />
      <div className="space-y-4 p-4 md:px-8 md:py-6">
        {isError && loadedCustomers && <RefreshFailedNotice subject="customers" onRetry={() => void refetch()} retrying={isFetching} />}
        {customers.length > 0 && (
          <ReadyPanel title="Customers you can invoice through NRS" ready={readyCount} missing={customers.length - readyCount} noun={["customer", "customers"]} filter={ready} onFilter={from1(setReady)} side="Who owes you most">
            {loadedInvoices || invoicesFailed
              ? <TopBars rows={top} format={formatNGN} empty={invoicesFailed ? "Couldn't load what customers owe." : "Nobody owes you anything on a signed Naira invoice."} />
              : <p className="text-sm text-white/90">Loading…</p>}
          </ReadyPanel>
        )}

        <Card className="overflow-hidden shadow-elegant-sm">
          {isLoading ? (
            <p className="flex items-center justify-center px-6 py-16 text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading customers…</p>
          ) : isError && !loadedCustomers ? (
            <LoadError subject="customers" onRetry={() => void refetch()} retrying={isFetching} />
          ) : customers.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-accent text-accent-foreground"><Users className="h-5 w-5" /></span>
              <p className="font-semibold">No customers yet</p>
              <Button asChild size="sm" className="gap-1.5"><Link to="/app/customers/new"><Plus className="h-4 w-4" />Add your first customer</Link></Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
                <ListTabs label="Type of customer" value={type} onChange={(next) => from1(setType)(next)}
                  tabs={[{ key: "all" as const, label: "All", count: customers.length }, ...TYPES.map((row) => ({ ...row, count: customers.filter(({ customer }) => typeOf(customer) === row.key).length }))]} />
                <div className="flex w-full items-center gap-2 lg:ml-auto lg:w-auto">
                  <Button variant={owing ? "secondary" : "outline"} size="sm" aria-pressed={owing} disabled={!loadedInvoices} onClick={() => from1(setOwing)(!owing)}>Owes you</Button>
                  <div className="relative min-w-0 flex-1 lg:w-64">
                    <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(event) => from1(setSearch)(event.target.value)} aria-label="Search customers" placeholder="Search name, TIN or city" className="h-9 pl-9" />
                  </div>
                </div>
              </div>
              {shown.length === 0 ? <p className="px-6 py-16 text-center text-sm text-muted-foreground">No customers match. Change the filters or the search.</p> : isMobile ? (
                <ul className="divide-y divide-border">
                  {rows.map(({ customer, gap }) => (
                    <li key={customer.id} className="flex items-start gap-3 px-4 py-3">
                      {avatar(customer)}
                      <div className="min-w-0 flex-1 space-y-1 text-sm">
                        <Link to={`/app/crm/accounts/${customer.id}`} className="block break-words font-semibold">{customer.name}</Link>
                        <p className="text-muted-foreground">{[about(customer), customer.city].filter(Boolean).join(" · ")}</p>
                        <p>Owes you: {owedText(customer.id)}</p>
                        {nrsDetails(customer, gap)}
                      </div>
                      {actions(customer)}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-muted-foreground"><tr>
                      <th className="px-5 py-3 text-left font-medium">Customer</th><th className="px-5 py-3 text-left font-medium">City</th><th className="px-5 py-3 text-left font-medium">NRS details</th>
                      <th className="px-5 py-3 text-right font-medium">Invoices</th><th className="px-5 py-3 text-right font-medium">Owes you</th><th className="w-12"><span className="sr-only">Actions</span></th>
                    </tr></thead>
                    <tbody>
                      {rows.map(({ customer, gap }) => (
                        <tr key={customer.id} className="border-t border-border transition-colors hover:bg-accent/40">
                          <td className="px-5 py-3"><div className="flex items-center gap-3">{avatar(customer)}<div className="min-w-0"><Link to={`/app/crm/accounts/${customer.id}`} className="font-semibold hover:text-primary hover:underline">{customer.name}</Link><p className="text-muted-foreground">{about(customer)}</p></div></div></td>
                          <td className="px-5 py-3 text-muted-foreground">{customer.city || "–"}</td>
                          <td className="px-5 py-3">{nrsDetails(customer, gap)}</td>
                          <td className="px-5 py-3 text-right tabular-nums">{countText(customer.id)}</td>
                          <td className="px-5 py-3 text-right tabular-nums">{owedText(customer.id)}</td>
                          <td className="py-3 pr-4 text-right">{actions(customer)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <PageButtons page={current} pages={pages} onPage={setPage} />
            </>
          )}
        </Card>
      </div>
      <ConfirmDelete name={toDelete?.name ?? null} what="customer" onCancel={() => setToDelete(null)} onConfirm={confirmDelete} />
    </div>
  );
}
