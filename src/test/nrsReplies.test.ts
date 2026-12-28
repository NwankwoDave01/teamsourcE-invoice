import { describe, expect, it } from "vitest";
import { isNrsIrn, readCheckReply, readPaymentReply } from "../../supabase/functions/_shared/nrsReplies";
import { explainNrsError } from "@/lib/nrs/errorHelp";
import { currentNrsPayment, isResultUnknown, nextPaymentUpdate } from "@/lib/nrs/invoiceRecord";
import type { NrsInvoiceCheckRow, NrsPaymentUpdateRow } from "@/integrations/supabase/appSchema";

describe("reading NRS replies", () => {
  it.each([
    [200, { data: { payment_status: "PAID" } }, "found"],
    [200, { data: {} }, "unclear"],
    [200, null, "unclear"],
    [404, { message: "Invoice not found" }, "not_found"],
    [404, { message: "Endpoint not found" }, "unclear"],
    [404, { message: "Issuing business for this invoice not found" }, "unclear"],
    [404, null, "unclear"],
    [400, { message: "Invoice not found" }, "unclear"],
    [403, { message: "Resource access denied" }, "unclear"],
    [500, { message: "Invoice not found" }, "unclear"],
  ])("check %s %j is %s", (status, body, outcome) => {
    expect(readCheckReply(status, body).outcome).toBe(outcome);
  });

  it.each([
    [200, { data: { ok: true } }, "confirmed"],
    [200, { data: null }, "unknown"],
    [422, { message: "Partial payment exceeds the balance" }, "refused"],
    [400, { error: { details: "unable to complete this operation at this time, kindly try again later" } }, "unknown"],
    [502, null, "unknown"],
  ])("payment %s %j is %s", (status, body, result) => {
    expect(readPaymentReply(status, body)).toBe(result);
  });

  it("tells real references from practice ones", () => {
    expect(isNrsIrn("INV202600069-A66F5328-20261017")).toBe(true);
    expect(isNrsIrn("NRS-16VBD")).toBe(false);
  });
});

describe("explaining NRS errors", () => {
  // Wording NRS really sent.
  it.each([
    ["invoicerequest.invoice.accountingcustomerparty.telephone must start with the character +", /customer's phone number/, "customer"],
    ["invoicerequest.invoice.accountingcustomerparty.postaladdress.streetname is a required field since the following field is empty: id", /customer's street address/, "customer"],
    ["invoicerequest.invoice.accountingsupplierparty.telephone must start with the character +", /Your company's phone number/, "company"],
    ["invoicerequest.invoice.billingreference is required for credit note and debit note invoices", /name the invoice it corrects/, "invoice"],
    ["invoicerequest.invoice.invoiceline[0].hsncode must be a valid hsn code (format: 0000.00)", /product code/, "products"],
    ["invoicerequest.invoice.invoiceline[0].price.priceunit can not be more than in length or value 3", /unit/, "invoice"],
  ])("%s", (message, problem, where) => {
    expect(explainNrsError(message)).toMatchObject({ problem: expect.stringMatching(problem), where });
  });

  it("uses the status when the words say nothing", () => {
    expect(explainNrsError("error has occurred", 401)?.problem).toMatch(/keys/);
    expect(explainNrsError("error has occurred")).toBeNull();
  });
});

describe("what NRS knows about payments", () => {
  const invoice = { status: "Signed", irn: "A1-ABCDEFGH-20261201", nrs_signed_at: "2026-12-01", nrs_payment_status: "PENDING", amount_paid: 0, total: 100 };
  const update = (patch: Partial<NrsPaymentUpdateRow>) => ({ payment_status: "PARTIAL", amount: 40, status: "confirmed", created_at: "2026-12-02", ...patch }) as NrsPaymentUpdateRow;
  const check = (patch: Partial<NrsInvoiceCheckRow>) => ({ outcome: "found", nrs_payment_status: "PARTIAL", checked_at: "2026-12-03", ...patch }) as NrsInvoiceCheckRow;

  it("follows the newest thing NRS said", () => {
    expect(currentNrsPayment(invoice, [], [])).toBe("PENDING");
    expect(currentNrsPayment(invoice, [check({})], [update({ payment_status: "PAID", created_at: "2026-12-04" })])).toBe("PAID");
    expect(currentNrsPayment(invoice, [], [update({ status: "refused" })])).toBe("PENDING");
  });

  it.each([
    [0, [], { kind: "up_to_date" }],
    [40, [], { kind: "send", status: "PARTIAL", amount: 40 }],
    [70.1, [update({})], { kind: "send", status: "PARTIAL", amount: 30.1 }],
    [100, [update({})], { kind: "send", status: "PAID", amount: null }],
    [70, [update({ status: "unknown" })], { kind: "check_first" }],
    [100, [update({ status: "unknown" })], { kind: "send", status: "PAID", amount: null }],
    [20, [update({})], { kind: "nrs_ahead" }],
    [100, [update({ payment_status: "PAID", amount: null })], { kind: "up_to_date" }],
  ])("with %s recorded", (amount_paid, updates, next) => {
    expect(nextPaymentUpdate({ ...invoice, amount_paid }, [], updates)).toEqual(next);
  });

  it("asks about unconfirmed sends only", () => {
    const stuck = { ...invoice, status: "Validated", submission_status: "timeout", nrs_signed_at: null };
    expect(isResultUnknown(stuck)).toBe(true);
    expect(isResultUnknown({ ...stuck, irn: "NRS-16W9M" })).toBe(false);
    expect(isResultUnknown(invoice)).toBe(false);
  });
});
