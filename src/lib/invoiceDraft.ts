import type { DBProduct } from "@/hooks/useCompanyData";
import { STANDARD_VAT_RATE } from "@/lib/nrs/vatChoices";

/** One line of an invoice while it is being written. */
export interface LineDraft {
  id: string;
  product_id: string | null;
  description: string;
  qty: number;
  unit_price: number;
  tax_rate: number;
  unit_code: string;
  tax_category: string;
  discount_amount: number;
  item_type: "goods" | "service";
  item_classification_code: string | null;
  hsn_code: string | null;
  product_category: string | null;
  isic_code: string | null;
  service_category: string | null;
}

export const oneOffLine = (description: string): LineDraft => ({
  id: crypto.randomUUID(), product_id: null, description, qty: 1, unit_price: 0, tax_rate: STANDARD_VAT_RATE, unit_code: "EA", tax_category: "S",
  discount_amount: 0, item_type: "goods", item_classification_code: null, hsn_code: null, product_category: null, isic_code: null, service_category: null,
});

export function lineFromProduct(product: DBProduct): LineDraft {
  const service = product.item_type === "service";
  return {
    ...oneOffLine(product.description?.trim() || product.name),
    product_id: product.id,
    unit_price: Number(product.price),
    tax_rate: Number(product.tax_rate),
    unit_code: product.unit_code ?? "EA",
    tax_category: product.tax_category ?? "S",
    item_type: service ? "service" : "goods",
    item_classification_code: service ? null : product.item_classification_code ?? product.hsn_code ?? null,
    hsn_code: service ? null : product.hsn_code ?? null,
    product_category: service ? null : product.product_category ?? null,
    isic_code: service ? product.isic_code ?? null : null,
    service_category: service ? product.service_category ?? null : null,
  };
}
