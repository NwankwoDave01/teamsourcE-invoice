import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, PackagePlus, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useInvoice, useProducts } from "@/hooks/useCompanyData";
import { useAccountingPeriods, useAccountingSettings } from "@/hooks/useAccountingOperations";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { formatCurrency, formatDate } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import type { AccountingInventoryLocation, AccountingInventoryOpening } from "@/integrations/supabase/appSchema";

function todayLocal() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function statusTone(status: string) {
  if (status === "posted") return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (status === "approved") return "border-blue-200 bg-blue-50 text-blue-800";
  if (status === "voided") return "border-muted bg-muted text-muted-foreground";
  return "border-amber-200 bg-amber-50 text-amber-800";
}

export default function AccountingInventoryOpenings() {
  const { companyId, roles, user } = useAuth();
  const authorized = Boolean(companyId) && canManageAccounting(roles);
  const [searchParams] = useSearchParams();
  const linkedInvoiceId = searchParams.get("invoiceId") ?? undefined;
  const { data: invoice, isLoading: invoiceLoading, isError: invoiceError } = useInvoice(linkedInvoiceId);
  const { data: products = [], isLoading: productsLoading } = useProducts();
  const settingsQuery = useAccountingSettings();
  const periodsQuery = useAccountingPeriods();
  const queryClient = useQueryClient();

  const [productId, setProductId] = useState(searchParams.get("productId") ?? "");
  const [locationId, setLocationId] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(searchParams.get("effectiveDate") ?? todayLocal());
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [description, setDescription] = useState("Verified opening stock");
  const [prefilledForInvoiceId, setPrefilledForInvoiceId] = useState<string | null>(null);

  const linkedInvoiceGoodsProductIds = useMemo(
    () => new Set((invoice?.lines ?? [])
      .filter((line) => line.item_type === "goods" && Boolean(line.product_id))
      .map((line) => line.product_id as string)),
    [invoice],
  );
  const goodsProducts = useMemo(
    () => products.filter((product) => product.active
      && product.item_type === "goods"
      && (!invoice || linkedInvoiceGoodsProductIds.has(product.id))),
    [products, invoice, linkedInvoiceGoodsProductIds],
  );
  const selectedProduct = goodsProducts.find((product) => product.id === productId);

  useEffect(() => {
    if (!invoice || prefilledForInvoiceId === invoice.id) return;
    const firstGoodsLine = invoice.lines?.find((line) => line.item_type === "goods" && line.product_id);
    const requestedProductId = searchParams.get("productId");
    const nextProductId = requestedProductId && linkedInvoiceGoodsProductIds.has(requestedProductId)
      ? requestedProductId
      : firstGoodsLine?.product_id ?? "";
    setProductId(nextProductId);
    setEffectiveDate(searchParams.get("effectiveDate") ?? invoice.issue_date);
    setDescription(`Verified opening stock for ${invoice.number}`);
    setPrefilledForInvoiceId(invoice.id);
  }, [invoice, prefilledForInvoiceId, linkedInvoiceGoodsProductIds, searchParams]);

  const locationsQuery = useQuery<AccountingInventoryLocation[]>({
    queryKey: ["accounting", "inventory-locations", companyId],
    enabled: Boolean(companyId && authorized),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("accounting_inventory_locations")
        .select("id, company_id, location_code, location_name, address, is_active, is_default, created_at")
        .eq("company_id", companyId)
        .eq("is_active", true)
        .order("is_default", { ascending: false })
        .order("location_name");
      if (error) throw error;
      return (data ?? []) as AccountingInventoryLocation[];
    },
  });
  const locations = locationsQuery.data ?? [];
  const openPeriodCoversEffectiveDate = (periodsQuery.data ?? []).some((period) =>
    period.status === "open" && period.starts_on <= effectiveDate && period.ends_on >= effectiveDate
  );

  useEffect(() => {
    if (locations.length === 1 && !locationId) setLocationId(locations[0].id);
    const defaultLocation = locations.find((location) => location.is_default);
    if (defaultLocation && !locationId) setLocationId(defaultLocation.id);
  }, [locations, locationId]);

  const openingsQuery = useQuery<AccountingInventoryOpening[]>({
    queryKey: ["accounting", "inventory-openings", companyId],
    enabled: Boolean(companyId && authorized),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("accounting_inventory_openings")
        .select("id, company_id, effective_date, currency, description, status, journal_id, created_by, approved_by, posted_at, created_at")
        .eq("company_id", companyId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as AccountingInventoryOpening[];
    },
  });

  const invalidateInventoryData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["accounting", "inventory-openings", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["accounting", "inventory-locations", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-report"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting", "invoice-posting"] }),
      queryClient.invalidateQueries({ queryKey: ["invoice", linkedInvoiceId] }),
    ]);
  };

  const createOpening = useMutation({
    mutationFn: async () => {
      if (!companyId || !authorized) throw new Error("You do not have permission to manage inventory openings.");
      if (settingsQuery.isLoading || settingsQuery.isError || !settingsQuery.data) {
        throw new Error("Company accounting settings must load successfully before an inventory opening can be created.");
      }
      if (linkedInvoiceId && (invoiceLoading || invoiceError || !invoice)) {
        throw new Error("The linked invoice could not be verified. Return to the invoice and reopen the inventory action.");
      }
      if (!productId || !goodsProducts.some((product) => product.id === productId)) throw new Error("Select an active goods product from this company and invoice.");
      if (!locationId || !locations.some((location) => location.id === locationId)) throw new Error("Select an active location in this company.");
      const qty = Number(quantity);
      const cost = Number(unitCost);
      const allowedDecimalPlaces = settingsQuery.data.decimal_places;
      const quantityPrecision = (quantity.split(".")[1] ?? "").length;
      const costPrecision = (unitCost.split(".")[1] ?? "").length;
      if (!Number.isFinite(qty) || qty <= 0) throw new Error("Quantity must be greater than zero.");
      if (!Number.isFinite(cost) || cost <= 0) throw new Error("Unit cost must be greater than zero and must come from the inventory records.");
      if (quantityPrecision > allowedDecimalPlaces || costPrecision > allowedDecimalPlaces) {
        throw new Error(`This company's accounting precision allows at most ${allowedDecimalPlaces} decimal places for quantity and unit cost.`);
      }
      if (!effectiveDate) throw new Error("Effective date is required.");
      if (effectiveDate > todayLocal()) throw new Error("An inventory opening cannot be future-dated. Record a future arrival through the normal stock-receipt workflow.");
      if (invoice && effectiveDate > invoice.issue_date) {
        throw new Error(`For invoice ${invoice.number}, opening stock must be effective on or before ${invoice.issue_date}. Use the actual date the stock was held.`);
      }
      if (description.trim().length < 3) throw new Error("Enter a meaningful opening description.");

      const { data, error } = await supabase.rpc("accounting_create_inventory_opening", {
        p_company_id: companyId,
        p_effective_date: effectiveDate,
        p_description: description.trim(),
        p_lines: [{ product_id: productId, location_id: locationId, quantity: qty, unit_cost: cost }],
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async () => {
      setQuantity("");
      toast.success("Inventory opening saved as a draft", { description: "It must be approved and posted before it changes stock on hand." });
      await invalidateInventoryData();
    },
    onError: (error) => toast.error("Inventory opening could not be created", { description: error instanceof Error ? error.message : "Please try again." }),
  });

  const approveOpening = useMutation({
    mutationFn: async (openingId: string) => {
      if (!companyId || !authorized) throw new Error("You do not have permission to approve inventory openings.");
      const { error } = await supabase.rpc("accounting_approve_inventory_opening", {
        p_company_id: companyId,
        p_opening_id: openingId,
      });
      if (error) throw error;
      return openingId;
    },
    onSuccess: async () => {
      toast.success("Inventory opening approved");
      await invalidateInventoryData();
    },
    onError: (error) => toast.error("Approval failed", { description: error instanceof Error ? error.message : "Please try again." }),
  });

  const postOpening = useMutation({
    mutationFn: async (openingId: string) => {
      if (!companyId || !authorized) throw new Error("You do not have permission to post inventory openings.");
      const { data, error } = await supabase.rpc("accounting_post_inventory_opening", {
        p_company_id: companyId,
        p_opening_id: openingId,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async () => {
      toast.success("Inventory opening posted", { description: "The stock movement and opening-balance journal are now recorded." });
      await invalidateInventoryData();
    },
    onError: (error) => toast.error("Inventory opening could not be posted", { description: error instanceof Error ? error.message : "Please try again." }),
  });

  if (!authorized) return <Navigate to="/app/dashboard" replace />;

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    createOpening.mutate();
  };

  const separateApproverRequired = settingsQuery.data?.require_separate_approver ?? false;

  return (
    <div>
      <PageHeader
        title="Inventory opening balances"
        description="Record verified stock already held by the company, then approve and post it through the accounting ledger."
        actions={linkedInvoiceId ? <Button asChild size="sm" variant="outline"><Link to={`/app/invoices/${linkedInvoiceId}`}><ArrowLeft className="mr-2 h-4 w-4" />Back to invoice</Link></Button> : undefined}
      />
      <div className="space-y-5 p-4 md:p-6">
        {linkedInvoiceId && invoiceError && (
          <Card className="border-destructive/30 bg-destructive/5 p-4">
            <p role="alert" className="text-sm text-destructive">The linked invoice could not be loaded. No inventory opening can be attached to it. Return to the invoice and reopen this action.</p>
          </Card>
        )}
        {linkedInvoiceId && !invoiceLoading && !invoiceError && !invoice && (
          <Card className="border-destructive/30 bg-destructive/5 p-4">
            <p role="alert" className="text-sm text-destructive">The linked invoice was not found in the active company. Inventory entry is disabled.</p>
          </Card>
        )}
        {invoice && (
          <Card className="border-primary/20 bg-primary/5 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div className="space-y-1">
                <p className="font-medium">Resolving inventory for invoice {invoice.number}</p>
                <p className="text-sm text-muted-foreground">The invoice is dated {formatDate(invoice.issue_date)}. A stock movement after that date will not be counted for this invoice. Use the actual date the goods were already on hand; do not backdate or invent quantity/cost just to clear the posting error.</p>
              </div>
            </div>
          </Card>
        )}

        {separateApproverRequired && (
          <Card className="border-amber-300/60 bg-amber-50/50 p-4 dark:bg-amber-950/20">
            <p className="text-sm">This company requires maker-checker approval. The creator cannot approve their own opening. A different authorized company administrator or finance officer must approve it; the creator may post it afterward, but the approver cannot also post it.</p>
          </Card>
        )}

        <Card className="space-y-4 p-4 md:p-6">
          <div>
            <div className="flex items-center gap-2">
              <PackagePlus className="h-5 w-5 text-primary" />
              <h2 className="text-base font-semibold">Create verified opening stock</h2>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">This is for stock physically on hand at the inventory cut-over date. The entry creates a draft only; no stock is added until it is approved and posted.</p>
          </div>

          {(productsLoading || locationsQuery.isLoading || invoiceLoading) && (
            <p className="flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading products, locations and invoice context…</p>
          )}
          {locationsQuery.isError && <p role="alert" className="text-sm text-destructive">Active inventory locations could not be loaded. Refresh and try again.</p>}
          {locations.length === 0 && !locationsQuery.isLoading && <p role="alert" className="text-sm text-destructive">No active inventory location is configured for this company. Create or activate a location before recording stock.</p>}
          {linkedInvoiceId && invoice && goodsProducts.length === 0 && !productsLoading && <p className="text-sm text-muted-foreground">This invoice has no goods lines that require stock. Service lines do not receive inventory openings.</p>}
          {!linkedInvoiceId && goodsProducts.length === 0 && !productsLoading && <p className="text-sm text-muted-foreground">There are no active goods products available for an opening entry. Service products are not stock-tracked.</p>}
          {settingsQuery.isLoading && <p className="flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading company accounting precision and currency…</p>}
          {settingsQuery.isError && <p role="alert" className="text-sm text-destructive">Company accounting settings could not be loaded. Inventory opening entry is disabled until the settings can be verified.</p>}
          {periodsQuery.isLoading && <p className="text-xs text-muted-foreground">Checking the accounting period for the selected effective date…</p>}
          {periodsQuery.isError && <p role="alert" className="text-xs text-destructive">Open accounting periods could not be checked. A saved draft cannot be posted until an authorized finance user verifies the period.</p>}
          {!periodsQuery.isLoading && !periodsQuery.isError && effectiveDate && !openPeriodCoversEffectiveDate && <p role="alert" className="rounded-md border border-amber-300/60 bg-amber-50/50 p-3 text-sm text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">No open accounting period covers {effectiveDate}. You may save a draft for review, but it cannot be posted until the correct period is open. Do not change the inventory effective date merely to fit a period.</p>}

          <form onSubmit={handleCreate} className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="opening-product">Goods product</Label>
              <Select value={productId} onValueChange={setProductId}>
                <SelectTrigger id="opening-product"><SelectValue placeholder="Select product" /></SelectTrigger>
                <SelectContent>
                  {goodsProducts.map((product) => (
                    <SelectItem key={product.id} value={product.id}>{product.name} · {product.sku}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="opening-location">Inventory location</Label>
              <Select value={locationId} onValueChange={setLocationId}>
                <SelectTrigger id="opening-location"><SelectValue placeholder="Select location" /></SelectTrigger>
                <SelectContent>
                  {locations.map((location) => (
                    <SelectItem key={location.id} value={location.id}>{location.location_name}{location.is_default ? " · Default" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="opening-date">Effective date</Label>
              <Input id="opening-date" type="date" max={invoice && invoice.issue_date < todayLocal() ? invoice.issue_date : todayLocal()} value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} required />
              {invoice && <p className="text-xs text-muted-foreground">Must be on or before {invoice.issue_date} for this invoice. Enter the true stock availability date.</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="opening-quantity">Quantity on hand</Label>
              <Input id="opening-quantity" type="number" inputMode="decimal" min={1 / (10 ** (settingsQuery.data?.decimal_places ?? 2))} step={1 / (10 ** (settingsQuery.data?.decimal_places ?? 2))} value={quantity} onChange={(event) => setQuantity(event.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="opening-unit-cost">Actual unit cost ({settingsQuery.data?.base_currency ?? "NGN"})</Label>
              <Input id="opening-unit-cost" type="number" inputMode="decimal" min={1 / (10 ** (settingsQuery.data?.decimal_places ?? 2))} step={1 / (10 ** (settingsQuery.data?.decimal_places ?? 2))} value={unitCost} onChange={(event) => setUnitCost(event.target.value)} required />
              <p className="text-xs text-muted-foreground">Use the purchase/valuation record, not the invoice selling price.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="opening-description">Description / source reference</Label>
              <Input id="opening-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={240} minLength={3} required />
            </div>
            {selectedProduct && quantity && unitCost && Number(quantity) > 0 && Number(unitCost) > 0 && (
              <div className="rounded-md bg-muted/40 p-3 text-sm md:col-span-2">
                Estimated opening value: <strong>{formatCurrency(String(Number(quantity) * Number(unitCost)), settingsQuery.data?.base_currency ?? "NGN")}</strong>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 md:col-span-2">
              <Button type="submit" disabled={createOpening.isPending || settingsQuery.isLoading || settingsQuery.isError || !settingsQuery.data || !goodsProducts.length || !locations.length || (Boolean(linkedInvoiceId) && (invoiceLoading || invoiceError || !invoice))}>
                {createOpening.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                Save draft opening
              </Button>
              {linkedInvoiceId && <Button asChild type="button" variant="outline"><Link to={`/app/invoices/${linkedInvoiceId}`}>Cancel and return</Link></Button>}
            </div>
          </form>
        </Card>

        <Card className="p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Inventory opening history</h2>
              <p className="text-sm text-muted-foreground">Drafts do not change inventory. Only posted openings create stock movements and journals.</p>
            </div>
            <Badge variant="outline">Latest 50</Badge>
          </div>
          {openingsQuery.isLoading ? (
            <p className="flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading opening entries…</p>
          ) : openingsQuery.isError ? (
            <p role="alert" className="text-sm text-destructive">Inventory opening history could not be loaded. Refresh before making another entry.</p>
          ) : openingsQuery.data?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr><th className="px-3 py-2">Effective date</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Action</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {openingsQuery.data.map((opening) => {
                    const createdByCurrentUser = opening.created_by === user?.id;
                    const approvedByCurrentUser = opening.approved_by === user?.id;
                    const waitingForDifferentApprover = separateApproverRequired && createdByCurrentUser && opening.status === "draft";
                    const waitingForDifferentPoster = separateApproverRequired && approvedByCurrentUser && opening.status === "approved";
                    return (
                      <tr key={opening.id}>
                        <td className="px-3 py-3 tabular-nums">{formatDate(opening.effective_date)}</td>
                        <td className="px-3 py-3"><span className="font-medium">{opening.description}</span><span className="block text-xs text-muted-foreground">{opening.currency}</span></td>
                        <td className="px-3 py-3"><Badge variant="outline" className={statusTone(opening.status)}>{opening.status}</Badge></td>
                        <td className="px-3 py-3">
                          {opening.status === "draft" && (
                            waitingForDifferentApprover
                              ? <span className="text-xs text-muted-foreground">Awaiting another approver</span>
                              : <Button size="sm" variant="outline" disabled={approveOpening.isPending} onClick={() => approveOpening.mutate(opening.id)}>Approve</Button>
                          )}
                          {opening.status === "approved" && (
                            waitingForDifferentPoster
                              ? <span className="text-xs text-muted-foreground">Awaiting another poster</span>
                              : <Button size="sm" disabled={postOpening.isPending} onClick={() => postOpening.mutate(opening.id)}>Post opening</Button>
                          )}
                          {opening.status === "posted" && <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />Journal posted</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-border p-5 text-center text-sm text-muted-foreground">No inventory opening entries have been created for this company.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
