import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mapNrsInvoicePayload } from "../../supabase/functions/_shared/nrsMap";
import { toNrsPaymentStatus } from "../../supabase/functions/_shared/nrsPaymentStatus";

const nrsSubmitSource = readFileSync(
  resolve(process.cwd(), "supabase/functions/nrs-submit/index.ts"),
  "utf8",
);
const payloadBuilder = nrsSubmitSource.slice(
  nrsSubmitSource.indexOf("function buildPayload("),
  nrsSubmitSource.indexOf("/* -----------------------------------------------", nrsSubmitSource.indexOf("function buildPayload(")),
);

describe("NRS payment status mapping", () => {
  it.each([
    [undefined, "PENDING"],
    [null, "PENDING"],
    ["Pending", "PENDING"],
    ["Paid", "PAID"],
    ["REJECTED", "REJECTED"],
  ])("maps the existing status %s to the supported NRS value %s", (value, expected) => {
    expect(toNrsPaymentStatus(value)).toBe(expected);
  });

  it("rejects unknown values instead of sending an invented NRS status", () => {
    expect(() => toNrsPaymentStatus("Settled"))
      .toThrow("Unsupported NRS payment status");
    expect(() => toNrsPaymentStatus("PARTIAL"))
      .toThrow("Unsupported NRS payment status");
  });

  it.each([
    ["PENDING", "PENDING"],
    ["PAID", "PAID"],
    ["REJECTED", "REJECTED"],
  ])("maps NRS invoice status %s in the NRS request payload", (status, expected) => {
    const payload = mapNrsInvoicePayload({
      invoice: {
        id: "synthetic-invoice",
        number: "INV-TEST-1",
        invoice_type: "commercial",
        payment_status: "Pending",
        nrs_payment_status: status,
        payment_means_code: "30",
        due_date: "2026-12-31",
      },
      lines: [],
      company: { name: "Synthetic Test Company", nrs_business_id: "synthetic-business" },
      customer: { name: "Synthetic Test Customer" },
      irn: "INVTEST1-SERVICE1-20261210",
    });

    expect(payload.payment_status).toBe(expected);
    expect(payload.payment_means).toEqual([
      { payment_means_code: "30", payment_due_date: "2026-12-31" },
    ]);
    expect(payload).not.toHaveProperty("bank_account_id");
    expect(payload).not.toHaveProperty("journal_id");
  });

  it("keeps NRS Paid independent from internal Pending accounting status", () => {
    const payload = mapNrsInvoicePayload({
      invoice: { invoice_type: "commercial", payment_status: "Pending", nrs_payment_status: "PAID" },
      lines: [],
      company: { name: "Synthetic Test Company", nrs_business_id: "synthetic-business" },
      customer: { name: "Synthetic Test Customer" },
      irn: "INVTEST2-SERVICE1-20261210",
    });

    expect(payload.payment_status).toBe("PAID");
  });

  it("preserves the live signing payload keys, payment means mapping, and validate/sign isolation", () => {
    const requiredKeys = [
      "business_id:", "irn:", "issue_date:", "due_date:", "invoice_type_code:",
      "invoice_kind:", "payment_status:", "document_currency_code:", "tax_currency_code:",
      "accounting_cost:", "buyer_reference:", "accounting_supplier_party:",
      "accounting_customer_party:", "payment_means:", "tax_total:",
      "legal_monetary_total:", "invoice_line:",
    ];

    for (const key of requiredKeys) expect(payloadBuilder).toContain(key);
    expect(payloadBuilder).toContain("toNrsPaymentStatus(invoice.nrs_payment_status)");
    expect(payloadBuilder).toContain("invoice.payment_means_code");
    expect(nrsSubmitSource).not.toMatch(/accounting_bank_accounts|accounting_process_invoice|accounting_customer_payments/);

    const validateIndex = nrsSubmitSource.indexOf("/api/v1/invoice/validate");
    const signIndex = nrsSubmitSource.indexOf("/api/v1/invoice/sign");
    expect(validateIndex).toBeGreaterThan(-1);
    expect(signIndex).toBeGreaterThan(validateIndex);
  });
});
