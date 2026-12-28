import { describe, expect, it } from "vitest";
import type { DBCustomer } from "@/hooks/useCompanyData";
import { customerRecord, draftFromCustomer, emptyCustomer, findSameCustomer, fullPhone } from "@/lib/customerDraft";
import { customerMoney } from "@/lib/customerMoney";
import { nextInvoiceNumber } from "@/lib/invoiceNumber";
import { readableCode, searchOptions, suggestCodes } from "@/lib/nrs/codes";
import { customerGap, needsNrsCode, productGap } from "@/lib/nrs/readiness";

const customer = { name: "A Ltd", buyer_type: "business", tin: "12345678-0001", email: "a@example.invalid", address_line1: "1 Road", city: "Ikeja", state: "Lagos", country_code: "NG" };
const rice = { name: "Rice", item_type: "goods", hsn_code: "1006.30", product_category: "Rice", unit_code: "XBG", price: 10, tax_category: "S", tax_rate: 7.5 };

describe("what a customer still needs", () => {
  it.each([
    [{}, null], [{ email: "" }, "Email missing"], [{ email: "nope" }, "Check email"], [{ email: "", city: "" }, "Email and city missing"],
    [{ email: "", city: "", state: "" }, "3 details missing"], [{ tin: "" }, "TIN missing"], [{ tin: "", rc_number: "RN-123" }, null],
    [{ phone: "0803" }, "Check phone number"], [{ buyer_type: "individual", tin: "", email: "", city: "" }, null],
  ])("%o gives %s", (change, gap) => expect(customerGap({ ...customer, ...change })).toBe(gap));

  it("writes a local phone number the way NRS wants it, and leaves others alone", () => {
    expect(fullPhone("0803 000 0000", "NG")).toBe("+2348030000000");
    expect(fullPhone("+44 20 7946 0000", "GB")).toBe("+44 20 7946 0000");
    expect(fullPhone("12345", "NG")).toBe("12345");
  });

  it("saves a CAC number the way NRS wants it, and reads it back", () => {
    const record = customerRecord({ ...emptyCustomer(), name: "A", idBy: "cac", rc_number: "RC 12345", tin: "left over" });
    expect(record).toMatchObject({ rc_number: "RN-12345", tin: "" });
    expect(record).not.toHaveProperty("idBy");
    expect(draftFromCustomer(record as unknown as DBCustomer)).toMatchObject({ idBy: "cac", rc_number: "12345" });
  });

  it("points out a customer who is already saved, but not the one being edited", () => {
    const saved = [{ ...customer, id: "one" }] as unknown as DBCustomer[];
    const draft = { ...emptyCustomer(), name: "Another name", tin: "123456780001" };
    expect(findSameCustomer(draft, saved)?.customer.id).toBe("one");
    expect(findSameCustomer(draft, saved, "one")).toBeNull();
  });
});

describe("what an item still needs", () => {
  it.each([
    [{}, null], [{ hsn_code: "1006" }, null], [{ hsn_code: null }, "NRS code missing"], [{ product_category: "" }, "NRS code missing"], [{ tax_category: "O" }, "Check VAT"], [{ tax_rate: 0 }, "Check VAT"],
    [{ item_type: "service", isic_code: "4923", service_category: "Transport" }, null], [{ item_type: "service" }, "NRS code missing"],
  ])("%o gives %s", (change, gap) => expect(productGap({ ...rice, ...change })).toBe(gap));

  it("agrees with what saving an invoice refuses", () => {
    expect(needsNrsCode({ ...rice, description: "Rice", qty: 1 })).toBe(false);
    expect(needsNrsCode({ ...rice, description: "Rice", qty: 1, product_category: null })).toBe(true);
  });
});

describe("figures and lists", () => {
  it("adds only signed, unpaid Naira sales to what a customer owes", () => {
    const invoice = { customer_id: "one", status: "Signed", invoice_type: "381", irn: "INV1-ABCDEFGH-20260101", signed_at: "2026-01-01", issue_date: "2026-01-01", due_date: "2026-01-31", currency: "NGN", total: 100, amount_paid: 40, nrs_payment_status: "PENDING" };
    const rows = [invoice, { ...invoice, status: "Draft", irn: null, signed_at: null }, { ...invoice, currency: "USD" }, { ...invoice, invoice_type: "380" }];
    expect(customerMoney(rows as never, new Date("2026-02-10")).get("one")).toEqual({ count: 4, owed: 60, otherCurrency: true });
  });

  it("numbers after the highest number this year, not after the count", () => {
    expect(nextInvoiceNumber(["INV-2026-00038", "INV-2026-000123", "INV-2025-00900", "OLD-7"], 2026)).toBe("INV-2026-00124");
    expect(nextInvoiceNumber([], 2027)).toBe("INV-2027-00001");
  });

  it("finds whole words before parts of words, and puts the item before its group", () => {
    const list = [{ code: "1", label: "Liquorice; dried" }, { code: "2", label: "Cereals; rice, broken" }];
    expect(searchOptions(list, "rice").map((row) => row.code)).toEqual(["2", "1"]);
    expect(readableCode(list[1])).toEqual({ name: "Rice, broken", group: "Cereals" });
  });

  it("suggests codes for an item's name, even when NRS words it another way", () => {
    const list = [{ code: "8471.30", label: "Automatic data processing machines; portable" }, { code: "1006.30", label: "Cereals; rice, semi-milled" }, { code: "1211.10", label: "Liquorice roots" }];
    const codes = (name: string) => suggestCodes(list, name).map((row) => row.code);
    expect(codes("HP Laptops 15")).toEqual(["8471.30"]);
    expect(codes("Long grain rice, 50kg")).toEqual(["1006.30"]);
    expect(codes("")).toEqual([]);
  });
});
