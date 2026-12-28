import { useMemo, useState } from "react";
import { Loader2, MoreHorizontal, Package, Pencil, Plus, Search, Trash2, Wrench } from "lucide-react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDeleteProduct, useProducts, type DBProduct } from "@/hooks/useCompanyData";
import { useProductSales } from "@/hooks/useProductSales";
import { formatCurrency, formatNGN } from "@/lib/format";
import { perUnit, readableCode } from "@/lib/nrs/codes";
import { productGap } from "@/lib/nrs/readiness";
import { vatText } from "@/lib/nrs/vatChoices";

const PAGE_SIZE = 25;
type Kind = "goods" | "service";
const kindOf = (product: DBProduct): Kind => product.item_type === "service" ? "service" : "goods";

export default function Products() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { data: loadedProducts, isLoading, isError, isFetching, refetch } = useProducts();
  const { data: sales, isError: salesFailed } = useProductSales();
  const del = useDeleteProduct();
  const [toDelete, setToDelete] = useState<DBProduct | null>(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [ready, setReady] = useState<ReadyFilter | null>(null);
  // null means every category, so a category that is itself called "all" still works.
  const [category, setCategory] = useState<string | null>(null);
  const [activeOnly, setActiveOnly] = useState(false);
  const [page, setPage] = useState(1);
  const from1 = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  const products = useMemo(() => (loadedProducts ?? []).map((product) => ({ product, gap: productGap(product) })), [loadedProducts]);
  const categories = useMemo(() => Array.from(new Set(products.map(({ product }) => product.category).filter((name): name is string => Boolean(name?.trim())))).sort(), [products]);
  const readyCount = products.filter((row) => !row.gap).length;
  const top = products.map(({ product }) => ({ id: product.id, name: product.name, value: sales?.get(product.id) ?? 0 }))
    .filter((row) => row.value > 0).sort((a, b) => b.value - a.value).slice(0, 3);

  const term = search.trim().toLowerCase();
  const shown = products.filter(({ product, gap }) =>
    (kind === "all" || kindOf(product) === kind)
    && (!ready || (ready === "ready") === !gap)
    && (category === null || product.category === category)
    && (!activeOnly || product.active)
    && (!term || [product.name, product.sku, product.category].some((value) => value?.toLowerCase().includes(term))));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const rows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await del.mutateAsync(toDelete.id);
      toast.success(`${toDelete.name} deleted`);
    } catch (error) {
      toast.error("The item wasn't deleted", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setToDelete(null);
    }
  };

  const nrsName = (product: DBProduct) => {
    const label = kindOf(product) === "service" ? product.service_category : product.product_category;
    return label?.trim() ? readableCode({ code: "", label }).name : "Not chosen yet";
  };
  const about = (product: DBProduct) => [kindOf(product) === "service" ? "Service" : "Goods", product.sku, !product.active && "Not active"].filter(Boolean).join(" · ");
  const priceNote = (product: DBProduct) => [product.unit && perUnit(product.unit), vatText(product.tax_category, Number(product.tax_rate))].filter(Boolean).join(" · ");
  const icon = (product: DBProduct) => {
    const Icon = kindOf(product) === "service" ? Wrench : Package;
    return <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground"><Icon className="h-5 w-5" /></span>;
  };
  const nrsDetails = (product: DBProduct, gap: string | null) => (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <ReadyPill gap={gap} />
      {gap && <Link to={`/app/products/${product.id}/edit`} aria-label={`Complete ${product.name}`} className="text-sm font-semibold text-primary hover:underline">{gap.startsWith("Check") ? "Fix" : "Add"}</Link>}
    </span>
  );
  const actions = (product: DBProduct) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 text-muted-foreground hover:text-foreground md:h-8 md:w-8" aria-label={`Actions for ${product.name}`}><MoreHorizontal className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={() => navigate(`/app/products/${product.id}/edit`)}><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setToDelete(product)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div>
      <PageHeader title="Products and services" description="What you sell, priced and ready to put on an invoice."
        actions={<Button size="sm" asChild className="gap-1.5"><Link to="/app/products/new"><Plus className="h-4 w-4" />Add product or service</Link></Button>} />
      <div className="space-y-4 p-4 md:px-8 md:py-6">
        {isError && loadedProducts && <RefreshFailedNotice subject="products" onRetry={() => void refetch()} retrying={isFetching} />}
        {products.length > 0 && (
          <ReadyPanel title="Items you can put on an NRS invoice" ready={readyCount} missing={products.length - readyCount} noun={["item", "items"]} filter={ready} onFilter={from1(setReady)} side="Sold most this year, before VAT">
            {sales || salesFailed
              ? <TopBars rows={top} format={formatNGN} empty={salesFailed ? "Couldn't load your sales." : "Items on signed Naira invoices will show here."} />
              : <p className="text-sm text-white/90">Loading…</p>}
          </ReadyPanel>
        )}

        <Card className="overflow-hidden shadow-elegant-sm">
          {isLoading ? (
            <p className="flex items-center justify-center px-6 py-16 text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading products…</p>
          ) : isError && !loadedProducts ? (
            <LoadError subject="products" onRetry={() => void refetch()} retrying={isFetching} />
          ) : products.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-accent text-accent-foreground"><Package className="h-5 w-5" /></span>
              <p className="font-semibold">Nothing here yet</p>
              <Button asChild size="sm" className="gap-1.5"><Link to="/app/products/new"><Plus className="h-4 w-4" />Add what you sell</Link></Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
                <ListTabs label="Goods or services" value={kind} onChange={(next) => from1(setKind)(next)} tabs={[
                  { key: "all" as const, label: "All", count: products.length },
                  { key: "goods" as const, label: "Goods", count: products.filter(({ product }) => kindOf(product) === "goods").length },
                  { key: "service" as const, label: "Services", count: products.filter(({ product }) => kindOf(product) === "service").length },
                ]} />
                <div className="flex w-full flex-wrap items-center gap-2 lg:ml-auto lg:w-auto">
                  {categories.length > 0 && (
                    <Select value={category === null ? "all" : `category:${category}`} onValueChange={(value) => from1(setCategory)(value === "all" ? null : value.slice("category:".length))}>
                      <SelectTrigger className="h-9 w-auto min-w-[150px] max-w-[220px] gap-2 bg-card" aria-label="Filter by category"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All categories</SelectItem>
                        {categories.map((name) => <SelectItem key={name} value={`category:${name}`}>{name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  <Button variant={activeOnly ? "secondary" : "outline"} size="sm" aria-pressed={activeOnly} onClick={() => from1(setActiveOnly)(!activeOnly)}>Active only</Button>
                  <div className="relative min-w-[12rem] flex-1 lg:w-60">
                    <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(event) => from1(setSearch)(event.target.value)} aria-label="Search products and services" placeholder="Search name or item code" className="h-9 pl-9" />
                  </div>
                </div>
              </div>
              {shown.length === 0 ? <p className="px-6 py-16 text-center text-sm text-muted-foreground">Nothing matches. Change the filters or the search.</p> : isMobile ? (
                <ul className="divide-y divide-border">
                  {rows.map(({ product, gap }) => (
                    <li key={product.id} className="flex items-start gap-3 px-4 py-3">
                      {icon(product)}
                      <div className="min-w-0 flex-1 space-y-1 text-sm">
                        <p className="break-words font-semibold">{product.name}</p>
                        <p className="text-muted-foreground">{about(product)}</p>
                        <p><span className="font-semibold tabular-nums">{formatCurrency(Number(product.price))}</span> <span className="text-muted-foreground">{priceNote(product)}</span></p>
                        {nrsDetails(product, gap)}
                      </div>
                      {actions(product)}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-muted-foreground"><tr>
                      <th className="px-5 py-3 text-left font-medium">Item</th><th className="px-5 py-3 text-left font-medium">What NRS calls it</th><th className="px-5 py-3 text-left font-medium">NRS details</th>
                      <th className="px-5 py-3 text-right font-medium">Price before VAT</th><th className="w-12"><span className="sr-only">Actions</span></th>
                    </tr></thead>
                    <tbody>
                      {rows.map(({ product, gap }) => (
                        <tr key={product.id} className="border-t border-border transition-colors hover:bg-accent/40">
                          <td className="px-5 py-3"><div className="flex items-center gap-3">{icon(product)}<div className="min-w-0"><Link to={`/app/products/${product.id}/edit`} className="font-semibold hover:text-primary hover:underline">{product.name}</Link><p className="text-muted-foreground">{about(product)}</p></div></div></td>
                          <td className="px-5 py-3 text-muted-foreground"><span className="line-clamp-2 max-w-64" title={nrsName(product)}>{nrsName(product)}</span></td>
                          <td className="px-5 py-3">{nrsDetails(product, gap)}</td>
                          <td className="px-5 py-3 text-right"><span className="block font-semibold tabular-nums">{formatCurrency(Number(product.price))}</span><span className="block whitespace-nowrap text-muted-foreground">{priceNote(product)}</span></td>
                          <td className="py-3 pr-4 text-right">{actions(product)}</td>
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
      <ConfirmDelete name={toDelete?.name ?? null} what="item" onCancel={() => setToDelete(null)} onConfirm={confirmDelete} />
    </div>
  );
}
