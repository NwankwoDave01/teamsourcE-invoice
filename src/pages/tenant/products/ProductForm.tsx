import { useEffect, useMemo, useState } from "react";
import { Loader2, Package, Wrench } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CountUp } from "@/components/home/CountUp";
import { NrsCodePicker } from "@/components/nrs/NrsCodePicker";
import { NrsCodeSearch } from "@/components/nrs/NrsCodeSearch";
import { ReadyCard } from "@/components/nrs/Readiness";
import { ChoiceCards, FormField, FormSection } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCreateProduct, useProduct, useUpdateProduct, type DBProduct } from "@/hooks/useCompanyData";
import { useNrsMasterData, type NRSResource } from "@/hooks/useNrsMasterData";
import { formatCurrency } from "@/lib/format";
import { invoiceLineAmounts } from "@/lib/invoiceLineAmounts";
import { UNIT_CODE_OPTIONS, unitsForPicking } from "@/lib/nrs/codes";
import { productChecks } from "@/lib/nrs/readiness";
import { vatPatch, vatText, vatType, STANDARD_VAT_RATE, type VatType } from "@/lib/nrs/vatChoices";

interface Draft {
  name: string; sku: string; category: string; description: string; price: string; active: boolean;
  unit: string; unit_code: string; tax_category: string; tax_rate: number;
  item_type: "goods" | "service"; code: string; codeName: string;
}
const EMPTY: Draft = {
  name: "", sku: "", category: "", description: "", price: "", active: true, unit: "Each", unit_code: "EA",
  tax_category: "S", tax_rate: STANDARD_VAT_RATE, item_type: "goods", code: "", codeName: "",
};

function draftFrom(product: DBProduct): Draft {
  const service = product.item_type === "service";
  return {
    name: product.name, sku: product.sku, category: product.category ?? "", description: product.description ?? "", price: String(product.price),
    active: product.active, unit: product.unit ?? "", unit_code: product.unit_code ?? "EA", tax_category: product.tax_category ?? "S",
    tax_rate: Number(product.tax_rate), item_type: service ? "service" : "goods",
    code: (service ? product.isic_code : product.hsn_code ?? product.item_classification_code) ?? "",
    codeName: (service ? product.service_category : product.product_category) ?? "",
  };
}

function recordFrom(draft: Draft) {
  const service = draft.item_type === "service";
  const code = draft.code.trim() || null;
  const codeName = draft.codeName.trim().slice(0, 255) || null;
  return {
    name: draft.name.trim(), sku: draft.sku.trim(), category: draft.category.trim() || null, description: draft.description.trim() || null,
    unit: draft.unit.trim() || null, unit_code: draft.unit_code, price: Number(draft.price || 0), active: draft.active,
    tax_category: draft.tax_category as DBProduct["tax_category"], tax_rate: draft.tax_rate, item_type: draft.item_type,
    item_classification_code: service ? null : code, hsn_code: service ? null : code, product_category: service ? null : codeName,
    isic_code: service ? code : null, service_category: service ? codeName : null,
  };
}

export default function ProductForm({ mode }: { mode: "create" | "edit" }) {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = mode === "edit";
  const { data: existing, isLoading, isError, isFetching, refetch } = useProduct(isEdit ? id : undefined);
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const saving = create.isPending || update.isPending;
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const { data: unitList } = useNrsMasterData("unit-codes");
  const goods = useNrsMasterData("hs-codes");
  const services = useNrsMasterData("services-codes");
  const units = useMemo(() => unitsForPicking(unitList?.length ? unitList : UNIT_CODE_OPTIONS), [unitList]);

  useEffect(() => {
    if (isEdit && existing) setDraft(draftFrom(existing as DBProduct));
  }, [isEdit, existing]);

  const service = draft.item_type === "service";
  const list = service ? services : goods;
  const record = recordFrom(draft);
  const vat = vatType(draft.tax_category);
  const unitName = units.find((unit) => unit.code === draft.unit_code)?.label;
  // Older items kept their own unit beside a different one for NRS.
  const oldUnit = draft.unit && unitName && draft.unit.toLowerCase() !== unitName.toLowerCase() ? draft.unit : null;
  const each = invoiceLineAmounts({ qty: 1, unit_price: record.price, tax_rate: draft.tax_rate, tax_category: draft.tax_category });

  const chooseCode = (option: NRSResource) => change({ code: option.code, codeName: option.label });

  const save = async () => {
    const problem = !record.name ? "Enter the item's name."
      : !record.sku ? "Enter an item code. It can be anything short that you will recognise."
        : !Number.isFinite(record.price) || record.price < 0 ? "Enter a price of zero or more."
          : !vat ? "Choose the VAT type."
            : service && !(/^\d{4}$/.test(record.isic_code ?? "") && record.service_category) ? "Choose what NRS calls this service."
              : null;
    if (problem) return void toast.error(problem);
    try {
      if (isEdit && id) await update.mutateAsync({ id, ...record });
      else await create.mutateAsync(record);
      toast.success(isEdit ? "Item updated" : "Item added");
      navigate("/app/products");
    } catch (error) {
      const message = (error as { message?: string })?.message ?? "";
      toast.error("The item wasn't saved", { description: message.includes("company_id_sku") ? `Another item already uses the code ${record.sku}.` : message || undefined });
    }
  };

  const header = (ready: boolean) => (
    <PageHeader title={isEdit ? "Edit product or service" : "Add product or service"}
      description={isEdit ? "Changes apply to new invoices. Invoices already made stay as they were." : "Set it up once. Every invoice then fills itself in."}
      actions={<>
        <Button variant="outline" asChild><Link to="/app/products">Cancel</Link></Button>
        {ready && <Button onClick={save} disabled={saving} className="gap-2">{saving && <Loader2 className="h-4 w-4 animate-spin" />}{isEdit ? "Save changes" : "Save item"}</Button>}
      </>} />
  );

  if (isEdit && !existing) {
    return (
      <div>
        {header(false)}
        <div className="p-4 md:px-8 md:py-6">
          <Card>{isLoading ? <p className="flex items-center justify-center py-20 text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading item…</p>
            : isError ? <LoadError subject="this item" onRetry={() => void refetch()} retrying={isFetching} />
              : <p className="py-20 text-center text-muted-foreground">This item no longer exists.</p>}</Card>
        </div>
      </div>
    );
  }

  return (
    <div>
      {header(true)}
      <div className="grid items-start gap-5 p-4 md:px-8 md:py-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <FormSection title="What are you selling?">
            <ChoiceCards label="Goods or service" value={draft.item_type} onChange={(item_type) => change({ item_type, code: "", codeName: "" })} choices={[
              { value: "goods", title: "Goods", text: "Something you hand over", icon: Package },
              { value: "service", title: "Service", text: "Work you do for someone", icon: Wrench },
            ]} />
            <div className="mt-5 grid gap-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <FormField label="Name">{(fieldId) => <Input id={fieldId} value={draft.name} onChange={(event) => change({ name: event.target.value })} placeholder={service ? "e.g. Delivery within Lagos" : "e.g. Long grain rice, 50kg"} className="h-11 bg-card" />}</FormField>
              <FormField label="Your item code">{(fieldId) => <Input id={fieldId} value={draft.sku} onChange={(event) => change({ sku: event.target.value })} placeholder={service ? "e.g. DEL-LAG" : "e.g. RICE-50"} className="h-11 bg-card" />}</FormField>
            </div>
          </FormSection>

          <FormSection title="NRS code" note={`Every ${service ? "service" : "product"} needs a code from the official NRS list. Choose the closest one.`}>
            <NrsCodeSearch key={draft.item_type} label="Search the NRS list" value={draft.code} category={draft.codeName} itemName={draft.name} kind={draft.item_type === "service" ? "service" : "goods"} options={list.data ?? []} loading={list.isLoading} onSelect={chooseCode} />
          </FormSection>

          <FormSection title="Price and VAT">
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label="Price before VAT">
                {(fieldId) => (
                  <div className="relative">
                    <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₦</span>
                    <Input id={fieldId} type="number" inputMode="decimal" min="0" step="0.01" value={draft.price} onChange={(event) => change({ price: event.target.value })} placeholder="0.00" className="h-11 bg-card pl-8 tabular-nums" />
                  </div>
                )}
              </FormField>
              <div className="min-w-0 space-y-1.5">
                <p className="text-sm font-medium">Sold by the</p>
                <NrsCodePicker label="Sold by the" value={draft.unit_code} text={unitName} options={units} showCode={false} placeholder="Choose a unit" className="h-11 bg-card" onSelect={(option) => change({ unit_code: option.code, unit: option.label })} />
                {oldUnit && <p className="text-sm text-muted-foreground">Your list says "{oldUnit}", but NRS gets "{unitName}". Choose the unit again to make them match.</p>}
              </div>
            </div>
            <p className="mb-1.5 mt-5 text-sm font-medium">VAT</p>
            <ChoiceCards<VatType> label="VAT" value={vat} onChange={(type) => change(vatPatch(type))} className="sm:grid-cols-3" choices={[
              { value: "S", title: "Standard", text: `${vat === "S" ? draft.tax_rate : STANDARD_VAT_RATE}%` },
              { value: "Z", title: "Zero rated", text: "0%" },
              { value: "E", title: "Exempt", text: "No VAT" },
            ]} />
            {!vat && <p className="mt-2 text-sm font-medium text-amber-800 dark:text-amber-300">This item was saved as "Out of scope", which NRS doesn't accept. Choose one of these.</p>}
          </FormSection>

          <FormSection title="More details" note="All optional.">
            <div className="grid gap-5">
              <FormField label="Words for the invoice" hint="Printed instead of the name when you fill this in.">{(fieldId) => <Textarea id={fieldId} rows={2} value={draft.description} onChange={(event) => change({ description: event.target.value })} placeholder="e.g. Premium parboiled rice, 50kg bag" className="resize-none bg-card" />}</FormField>
              <FormField label="Your own group" hint="Helps you filter your list. NRS doesn't see it." className="sm:max-w-sm">{(fieldId) => <Input id={fieldId} value={draft.category} onChange={(event) => change({ category: event.target.value })} placeholder="e.g. Grains" className="h-11 bg-card" />}</FormField>
              <label className="flex items-center justify-between gap-4 rounded-xl bg-muted/50 p-4 text-sm">
                <span><span className="block font-medium">Active</span><span className="text-muted-foreground">Switch off to stop offering it on new invoices.</span></span>
                <Switch checked={draft.active} onCheckedChange={(active) => change({ active })} />
              </label>
            </div>
          </FormSection>
        </div>

        <div className="space-y-5 xl:sticky xl:top-4">
          <Card className="panel-in border-0 bg-gradient-brand p-6 text-white shadow-elegant-lg">
            <p className="text-sm text-white/90">Your customer pays</p>
            <p className="mt-1 break-words text-3xl font-semibold tracking-tight"><CountUp value={each.total} format={(value) => formatCurrency(value.toFixed(2))} /></p>
            <p className="text-sm text-white/90">{unitName && unitName !== "Each" ? `for each ${unitName.toLowerCase()}` : "for each one"}</p>
            <dl className="mt-5 space-y-2 border-t border-white/25 pt-4 text-sm">
              <div className="flex justify-between gap-3"><dt>Price</dt><dd className="tabular-nums">{formatCurrency(each.net.toFixed(2))}</dd></div>
              <div className="flex justify-between gap-3"><dt>{vat === "S" ? `VAT ${draft.tax_rate}%` : `VAT (${vatText(draft.tax_category, 0).toLowerCase()})`}</dt><dd className="tabular-nums">{formatCurrency(each.tax.toFixed(2))}</dd></div>
            </dl>
          </Card>
          <ReadyCard rows={productChecks(record)} note={(ready) => ready ? "This item can go on any invoice." : service ? "Choose the NRS code to save this service." : "You can save now, but it needs all of this before it can go on an invoice."} />
        </div>
      </div>
    </div>
  );
}
