// Strict NRS tax-category normalization.
//
// The TeamSource product/invoice layer stores S / Z / E / O. NRS expects the
// long-form category IDs. Any other value (e.g. classification metadata such as
// "LOCAL_SALES_TAX" leaking in from a product import) is INVALID and must never
// silently overwrite the tax category.

export type TaxCategoryShort = "S" | "Z" | "E" | "O";

/** Codes from the NRS tax-categories resource. NRS lists none for out-of-scope supplies. */
export const TAX_CATEGORY_ID: Record<TaxCategoryShort, string | null> = {
  S: "STANDARD_VAT",
  Z: "ZERO_VAT",
  E: "EXEMPTED",
  O: null,
};

export const OUT_OF_SCOPE_MESSAGE =
  "NRS has no tax code for \"Out of scope\". Choose Standard, Zero rated or Exempt before sending.";

const LONG_TO_SHORT: Record<string, TaxCategoryShort> = {
  STANDARD_VAT: "S",
  ZERO_VAT: "Z",
  EXEMPTED: "E",
  // Names this app used before it followed the NRS list.
  ZERO_RATED: "Z",
  VAT_EXEMPT: "E",
  OUT_OF_SCOPE: "O",
};

/** Returns the canonical short code, or null when the value is not a valid NRS category. */
export function normalizeTaxCategory(value: unknown): TaxCategoryShort | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toUpperCase();
  if (v === "S" || v === "Z" || v === "E" || v === "O") return v;
  return LONG_TO_SHORT[v] ?? null;
}

/** NRS tax category ID for a raw stored value; null when NRS has no code for it. */
export function taxCategoryId(value: unknown): string | null {
  const short = normalizeTaxCategory(value);
  return short ? TAX_CATEGORY_ID[short] : null;
}

/** Only standard-rated lines accrue VAT. */
export function isTaxable(short: TaxCategoryShort): boolean {
  return short === "S";
}
