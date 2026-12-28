import { useState } from "react";
import { ChevronDown, CircleAlert, Trash2 } from "lucide-react";
import { NrsCodePicker } from "@/components/nrs/NrsCodePicker";
import { NrsCodeSearch } from "@/components/nrs/NrsCodeSearch";
import { ChoiceCards, FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DBProduct } from "@/hooks/useCompanyData";
import type { NRSResource } from "@/hooks/useNrsMasterData";
import { formatCurrency } from "@/lib/format";
import { lineFromProduct, type LineDraft } from "@/lib/invoiceDraft";
import { invoiceLineAmounts } from "@/lib/invoiceLineAmounts";
import { perUnit } from "@/lib/nrs/codes";
import { needsNrsCode } from "@/lib/nrs/readiness";
import { vatPatch, vatText, vatType, STANDARD_VAT_RATE, type VatType } from "@/lib/nrs/vatChoices";
import { cn } from "@/lib/utils";

/** Keeps what is being typed ("0.", "1.50") until the number itself changes from outside. */
function NumberBox({ value, onChange, label, invalid }: { value: number; onChange: (value: number) => void; label: string; invalid?: boolean }) {
  const [text, setText] = useState(value ? String(value) : "");
  const shown = Number(text || 0) === value ? text : String(value);
  return (
    <Input type="number" inputMode="decimal" min="0" step="any" value={shown} aria-label={label} aria-invalid={invalid || undefined}
      onChange={(event) => { setText(event.target.value); onChange(Number(event.target.value) || 0); }}
      className={cn("h-11 bg-card tabular-nums", invalid && "border-destructive")} />
  );
}

export function InvoiceLineRow({ line, product, currency, goods, services, units, listsLoading, showProblems, open, onOpenChange, onChange, onRemove }: {
  line: LineDraft; product: DBProduct | undefined; currency: string;
  goods: NRSResource[]; services: NRSResource[]; units: readonly { code: string; label: string }[]; listsLoading: boolean;
  /** Set once saving was tried, so nobody is corrected while still typing. */
  showProblems: boolean; open: boolean; onOpenChange: (open: boolean) => void;
  onChange: (patch: Partial<LineDraft>) => void; onRemove: () => void;
}) {
  const service = line.item_type === "service";
  const unit = units.find((option) => option.code === line.unit_code)?.label;
  const missingCode = needsNrsCode({ ...line });
  // What Products holds always wins when the invoice is saved, so it is only editable here when Products has nothing.
  const codeFromProduct = Boolean(product && !needsNrsCode({ ...lineFromProduct(product) }));
  const title = product?.name ?? line.description;
  const name = title.trim() || "this item";
  const words = product && line.description.trim() && line.description.trim() !== product.name ? line.description : null;

  return (
    <li className="panel-in border-t border-border py-3 first:border-t-0">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-center gap-3 wide:grid-cols-[minmax(0,1fr)_6rem_9rem_6rem_8.5rem_2.5rem]">
        <div className="col-span-2 min-w-0 wide:col-span-1">
          <p className="break-words text-sm font-semibold">{title.trim() || "One-off item"}</p>
          {words && <p className="break-words text-sm">{words}</p>}
          <p className="text-sm text-muted-foreground">{service ? "Service" : "Goods"}{unit && ` · ${perUnit(unit)}`}</p>
          <button type="button" aria-expanded={open} onClick={() => onOpenChange(!open)}
            className={cn("mt-0.5 inline-flex items-center gap-1 rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", missingCode ? "text-amber-800 dark:text-amber-300" : "text-primary")}>
            {missingCode && <CircleAlert aria-hidden className="h-3.5 w-3.5" />}{missingCode ? "Choose the NRS code" : "Details"}
            <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
          </button>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onRemove} aria-label={`Remove ${name}`} className="h-9 w-9 self-start text-muted-foreground hover:text-destructive wide:order-last wide:self-center"><Trash2 className="h-4 w-4" /></Button>
        <div><span aria-hidden className="mb-1 block text-sm text-muted-foreground wide:hidden">Quantity</span><NumberBox value={line.qty} onChange={(qty) => onChange({ qty })} label={`Quantity of ${name}`} invalid={showProblems && !(line.qty > 0)} /></div>
        <div className="col-span-2 wide:col-span-1"><span aria-hidden className="mb-1 block text-sm text-muted-foreground wide:hidden">Price before VAT</span><NumberBox value={line.unit_price} onChange={(unit_price) => onChange({ unit_price })} label={`Price of ${name}`} /></div>
        <p className="text-sm text-muted-foreground"><span className="wide:sr-only">VAT </span>{vatText(line.tax_category, line.tax_rate).replace(" VAT", "")}</p>
        <div className="col-span-2 text-right text-sm wide:col-span-1">
          <p className="font-semibold tabular-nums">{formatCurrency(invoiceLineAmounts(line).net.toFixed(2), currency, 2)}</p>
          {line.discount_amount > 0 && <p className="text-muted-foreground">after {formatCurrency(line.discount_amount, currency, 2)} discount</p>}
        </div>
      </div>

      {open && (
        <div className="panel-in mt-3 space-y-5 rounded-xl bg-muted/40 p-4">
          <FormField label="Words on the invoice">
            {(id) => <Input id={id} value={line.description} placeholder="What you sold, in your own words" onChange={(event) => onChange({ description: event.target.value })} className={cn("h-11 bg-card", showProblems && !line.description.trim() && "border-destructive")} />}
          </FormField>
          {!product && (
            <ChoiceCards label="Goods or service" value={line.item_type} onChange={(item_type) => onChange({ item_type, hsn_code: null, item_classification_code: null, product_category: null, isic_code: null, service_category: null })}
              choices={[{ value: "goods", title: "Goods", text: "Something you hand over" }, { value: "service", title: "Service", text: "Work you do for someone" }]} />
          )}
          {!codeFromProduct && (
            <div className="space-y-1.5">
              <p className="text-sm font-medium">NRS code</p>
              <NrsCodeSearch key={line.item_type} itemName={line.description ?? ""} kind={service ? "service" : "goods"} label={`What NRS calls ${name}`} value={(service ? line.isic_code : line.hsn_code) ?? ""} category={service ? line.service_category : line.product_category}
                options={service ? services : goods} loading={listsLoading}
                onSelect={(option) => onChange(service
                  ? { isic_code: option.code, service_category: option.label.slice(0, 255) }
                  : { hsn_code: option.code, item_classification_code: option.code, product_category: option.label.slice(0, 255) })} />
              {product && <p className="text-sm text-muted-foreground">This is for this invoice only. Add it to the item in Products so you never choose it again.</p>}
            </div>
          )}
          {!product && (
            <div className="space-y-1.5 sm:max-w-xs">
              <p className="text-sm font-medium">Sold by the</p>
              <NrsCodePicker label={`Unit for ${name}`} value={line.unit_code} text={unit} options={units} showCode={false} placeholder="Choose a unit" className="h-11 bg-card" onSelect={(option) => onChange({ unit_code: option.code })} />
            </div>
          )}
          <div className="space-y-1.5">
            <p className="text-sm font-medium">VAT</p>
            <ChoiceCards<VatType> label={`VAT on ${name}`} value={vatType(line.tax_category)} onChange={(type) => onChange(vatPatch(type))} className="sm:grid-cols-3" choices={[
              { value: "S", title: "Standard", text: `${vatType(line.tax_category) === "S" ? line.tax_rate : STANDARD_VAT_RATE}%` }, { value: "Z", title: "Zero rated", text: "0%" }, { value: "E", title: "Exempt", text: "No VAT" },
            ]} />
          </div>
        </div>
      )}
    </li>
  );
}
