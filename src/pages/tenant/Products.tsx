import { useMemo, useState } from "react";
import { Copy, Loader2, MoreHorizontal, Package, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { useIsMobile } from "@/hooks/use-mobile";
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
import { useProducts, useDeleteProduct, type DBProduct } from "@/hooks/useCompanyData";
import { formatNGN } from "@/lib/format";
import { toast } from "sonner";

export default function Products() {
  const navigate = useNavigate();
  const { data: loadedProducts, isLoading, isError, isFetching, refetch } = useProducts();
  const products = useMemo(() => loadedProducts ?? [], [loadedProducts]);
  const isMobile = useIsMobile();
  const del = useDeleteProduct();
  const [toDelete, setToDelete] = useState<DBProduct | null>(null);
  const [search, setSearch] = useState("");
  // null means every category, so a category that is itself called "all" still works.
  const [category, setCategory] = useState<string | null>(null);
  const [activeOnly, setActiveOnly] = useState(false);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter((c): c is string => Boolean(c?.trim())))).sort(),
    [products],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== null && p.category !== category) return false;
      if (activeOnly && !p.active) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.category?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [products, search, category, activeOnly]);

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await del.mutateAsync(toDelete.id);
      toast.success(`Item "${toDelete.name}" deleted`);
    } catch (error) {
      toast.error("Failed to delete", {
        description: error instanceof Error ? error.message : "An unexpected error occurred.",
      });
    } finally {
      setToDelete(null);
    }
  };

  const renderStatus = (p: DBProduct) => (
    <Badge variant="secondary" className={p.active ? "bg-success/15 text-success hover:bg-success/15" : ""}>
      {p.active ? "Active" : "Inactive"}
    </Badge>
  );

  const renderActions = (p: DBProduct) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0 text-muted-foreground hover:text-foreground md:h-8 md:w-8"
          aria-label={`Actions for ${p.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Actions
        </DropdownMenuLabel>
        <DropdownMenuItem onClick={() => navigate(`/app/products/${p.id}/edit`)}>
          <Pencil className="mr-2 h-4 w-4" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem disabled title="Duplicating items isn’t available yet.">
          <Copy className="mr-2 h-4 w-4" />
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onClick={() => setToDelete(p)}
        >
          <Trash2 className="mr-2 h-4 w-4" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div>
      <PageHeader
        title="Products & Services"
        description="Catalog of items and services you sell."
        actions={
          <Button size="sm" asChild className="gap-1.5">
            <Link to="/app/products/new">
              <Plus className="h-4 w-4" />Add item
            </Link>
          </Button>
        }
      />
      <div className="space-y-4 p-6">
        {isError && loadedProducts && (
          <RefreshFailedNotice subject="products" onRetry={() => void refetch()} retrying={isFetching} />
        )}
        <Card className="flex flex-wrap items-center gap-2 p-3 shadow-elegant-sm">
          <div className="relative min-w-0 basis-full md:min-w-[240px] md:flex-1 md:basis-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by SKU or name"
              className="h-9 pl-9"
            />
          </div>
          <Select value={category === null ? "all" : `category:${category}`} onValueChange={(value) => setCategory(value === "all" ? null : value.slice("category:".length))}>
            <SelectTrigger className="h-9 w-auto min-w-[150px] max-w-[220px] gap-2" aria-label="Filter by category">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {categories.map((c) => <SelectItem key={c} value={`category:${c}`}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            variant={activeOnly ? "secondary" : "outline"}
            size="sm"
            aria-pressed={activeOnly}
            onClick={() => setActiveOnly((value) => !value)}
          >
            Active only
          </Button>
        </Card>

        <Card className="shadow-elegant-sm">
          {isLoading ? (
            <div className="flex items-center justify-center px-6 py-16 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading products…
            </div>
          ) : isError && !loadedProducts ? (
            <LoadError subject="products" onRetry={() => void refetch()} retrying={isFetching} />
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Package className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-semibold">
                  {products.length === 0 ? "No products yet" : "No products match your filters"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {products.length === 0 ? "Add your first item to start building your catalog." : "Adjust your search or filters."}
                </p>
              </div>
              {products.length === 0 && (
                <Button asChild size="sm" className="gap-1.5 mt-2">
                  <Link to="/app/products/new"><Plus className="h-4 w-4" /> Add item</Link>
                </Button>
              )}
            </div>
          ) : isMobile ? (
            <ul className="divide-y divide-border">
              {filtered.map((p) => (
                <li key={p.id} className="flex items-start gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold">{p.name}</p>
                    <p className="break-words text-sm text-muted-foreground">{[p.sku, p.category].filter(Boolean).join(" · ")}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-base font-semibold tabular-nums">{formatNGN(Number(p.price))}</span>
                      <span className="text-sm tabular-nums text-muted-foreground">
                        {p.unit ? `per ${p.unit} · ` : ""}{Number(p.tax_rate)}% tax
                      </span>
                      {renderStatus(p)}
                    </div>
                  </div>
                  {renderActions(p)}
                </li>
              ))}
            </ul>
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 text-left font-medium">SKU</th>
                  <th className="px-5 py-3 text-left font-medium">Item</th>
                  <th className="px-5 py-3 text-left font-medium">Category</th>
                  <th className="px-5 py-3 text-left font-medium">Unit</th>
                  <th className="px-5 py-3 text-right font-medium">Unit price</th>
                  <th className="px-5 py-3 text-right font-medium">Tax</th>
                  <th className="px-5 py-3 text-left font-medium">Status</th>
                  <th className="w-12 px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} className="group border-b border-border last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-3 whitespace-nowrap font-mono text-xs text-muted-foreground">{p.sku}</td>
                    <td className="px-5 py-3 font-medium">{p.name}</td>
                    <td className="px-5 py-3 text-muted-foreground">{p.category ?? "—"}</td>
                    <td className="px-5 py-3 text-muted-foreground">{p.unit ?? "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{formatNGN(Number(p.price))}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{Number(p.tax_rate)}%</td>
                    <td className="px-5 py-3">
                      {renderStatus(p)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {renderActions(p)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </Card>
      </div>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete item?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove <span className="font-medium text-foreground">{toDelete?.name}</span> from your catalog. Existing invoices that reference this item will not be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete item
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
