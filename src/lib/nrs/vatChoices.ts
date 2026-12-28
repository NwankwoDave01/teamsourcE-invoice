import { normalizeTaxCategory } from "@/lib/nrs/taxCategory";

export type VatType = "S" | "Z" | "E";
export const STANDARD_VAT_RATE = 7.5;

/** The VAT type as chosen on screen. Null for older items saved as "Out of scope", which NRS does not accept. */
export function vatType(category: string | null | undefined): VatType | null {
  const code = normalizeTaxCategory(category ?? "S");
  return code === "O" ? null : code;
}

export function vatText(category: string | null | undefined, rate: number): string {
  const type = vatType(category);
  if (type === "Z") return "Zero rated";
  if (type === "E") return "No VAT";
  return type ? `${rate}% VAT` : "Choose VAT";
}

/** What to save when a VAT type is picked. Zero rated and exempt items carry no rate. */
export const vatPatch = (type: VatType) => ({ tax_category: type, tax_rate: type === "S" ? STANDARD_VAT_RATE : 0 });
