import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mapNrsLineClassification, deriveInvoiceKind, mapLine } from "../../supabase/functions/_shared/nrsMap";
import { validateForNrsStrict } from "../../supabase/functions/_shared/strictValidators";

const nrsSubmitSource = readFileSync(
  resolve(process.cwd(), "supabase/functions/nrs-submit/index.ts"),
  "utf8",
);

const validContext = {
  invoice: {
    number: "INV001", issue_date: "2026-12-16", due_date: "2026-12-20",
    transaction_type: "B2B", currency: "NGN", total: 107.5, discount_total: 0,
  },
  company: {
    name: "Supplier Company", tin: "12345678", email: "supplier@example.com",
    nrs_business_id: "business-id", nrs_service_id: "ABCDEFGH",
    address_line1: "1 Test Street", city: "Lagos", country_code: "NG",
  },
  customer: {
    name: "Buyer Company", buyer_type: "business", tin: "87654321",
    email: "buyer@example.com",
  },
};

describe("NRS goods and service classification mapping", () => {
  it("maps goods to HSN and product category only", () => {
    expect(mapNrsLineClassification({
      item_type: "goods", hsn_code: "1006.30", product_category: "Rice",
      isic_code: null, service_category: null,
    })).toEqual({ hsn_code: "1006.30", product_category: "Rice" });
  });

  it("normalizes a four-digit goods HSN code without guessing from the description", () => {
    expect(mapNrsLineClassification({ item_type: "goods", hsn_code: "5913", product_category: "Goods category" }))
      .toEqual({ hsn_code: "5913.00", product_category: "Goods category" });
  });

  it("maps services to ISIC and service category only", () => {
    expect(mapNrsLineClassification({
      item_type: "service", isic_code: "6201", service_category: "Computer programming activities",
      hsn_code: null, product_category: null,
    })).toEqual({ isic_code: "6201", service_category: "Computer programming activities" });
  });

  it("does not leak goods classification fields into a service payload", () => {
    const mapped = mapLine({ item_type: "service", isic_code: "7310", service_category: "Advertising", qty: 1, unit_price: 100, tax_rate: 7.5, tax_category: "S", unit_code: "EA" }, 0, "NGN").nrs;
    expect(mapped).toHaveProperty("isic_code", "7310");
    expect(mapped).toHaveProperty("service_category", "Advertising");
    expect(mapped).not.toHaveProperty("hsn_code");
    expect(mapped).not.toHaveProperty("product_category");
  });

  it("preserves the NRS transaction kind regardless of goods/service line composition", () => {
    const b2bHeader = { transaction_type: "B2B" };
    expect(deriveInvoiceKind(b2bHeader, [{ item_type: "goods" }])).toBe("B2B");
    expect(deriveInvoiceKind(b2bHeader, [{ item_type: "service" }])).toBe("B2B");
    expect(deriveInvoiceKind(b2bHeader, [{ item_type: "goods" }, { item_type: "service" }])).toBe("B2B");
    expect(deriveInvoiceKind({ transaction_type: "B2C" }, [{ item_type: "goods" }])).toBe("B2C");
    expect(deriveInvoiceKind({ invoice_kind: "G2B" }, [{ item_type: "service" }])).toBe("G2B");
    expect(deriveInvoiceKind({ transaction_type: "export" }, [{ item_type: "goods" }])).toBe("");
  });

  it("blocks a service line with no ISIC code or service category", () => {
    const issues = validateForNrsStrict({
      ...validContext,
      lines: [{ description: "Programming service", qty: 1, unit_price: 100, tax_rate: 7.5, tax_category: "S", unit_code: "EA", item_type: "service", isic_code: null, service_category: null }],
    });
    expect(issues.map((issue) => issue.code)).toContain("ISIC_CODE_INVALID");
    expect(issues.map((issue) => issue.code)).toContain("SERVICE_CATEGORY_INVALID");
  });

  it("accepts valid service classification and does not require HSN fields", () => {
    const issues = validateForNrsStrict({
      ...validContext,
      lines: [{ description: "Programming service", qty: 1, unit_price: 100, tax_rate: 7.5, tax_category: "S", unit_code: "EA", item_type: "service", isic_code: "6201", service_category: "Computer programming activities" }],
    });
    expect(issues.filter((issue) => ["ISIC_CODE_INVALID", "SERVICE_CATEGORY_INVALID", "HSN_CODE_INVALID", "PRODUCT_CATEGORY_INVALID"].includes(issue.code))).toEqual([]);
  });

  it("blocks unsupported NRS transaction kinds such as export", () => {
    const issues = validateForNrsStrict({
      ...validContext,
      invoice: { ...validContext.invoice, transaction_type: "export" },
      lines: [{ description: "Rice", qty: 1, unit_price: 100, tax_rate: 7.5, tax_category: "S", unit_code: "EA", item_type: "goods", hsn_code: "1006.30", product_category: "Rice" }],
    });
    expect(issues.map((issue) => issue.code)).toContain("INVOICE_KIND_REQUIRED");
  });

  it("requires goods classification for goods lines", () => {
    const issues = validateForNrsStrict({
      ...validContext,
      lines: [{ description: "Rice", qty: 1, unit_price: 100, tax_rate: 7.5, tax_category: "S", unit_code: "EA", item_type: "goods", hsn_code: null, product_category: null }],
    });
    expect(issues.map((issue) => issue.code)).toContain("HSN_CODE_INVALID");
    expect(issues.map((issue) => issue.code)).toContain("PRODUCT_CATEGORY_INVALID");
  });

  it("keeps the server submit function wired to the shared mapper and conditional checks", () => {
    expect(nrsSubmitSource).toContain("mapNrsLineClassification(line)");
    expect(nrsSubmitSource).toContain("deriveInvoiceKind(invoice, lines)");
    expect(nrsSubmitSource).toContain("service requires a four-digit NRS ISIC code");
    expect(nrsSubmitSource).toContain("goods requires an NRS HSN code");
    expect(nrsSubmitSource).toContain("NRS invoice_kind must be B2C, B2B, B2G or G2B");
  });
});
