import { describe, expect, it } from "vitest";
import { invoiceLineAmounts } from "@/lib/invoiceLineAmounts";

const line = { qty: 2, unit_price: 100, tax_rate: 7.5, discount_amount: 20 };

describe("invoiceLineAmounts", () => {
  it("takes the discount off before VAT", () => {
    expect(invoiceLineAmounts({ ...line, tax_category: "S" })).toEqual({ net: 180, tax: 13.5, total: 193.5 });
  });
  it.each(["Z", "E", "O"])("adds no VAT for category %s", (tax_category) => {
    expect(invoiceLineAmounts({ ...line, tax_category })).toEqual({ net: 180, tax: 0, total: 180 });
  });
});
