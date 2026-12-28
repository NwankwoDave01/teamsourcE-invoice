import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { validateForNrsStrict } from "../../supabase/functions/_shared/strictValidators";
import { lgasOf, placeCodes } from "../../supabase/functions/_shared/nrsLocation";
import { UNIT_CODE_OPTIONS, searchOptions, transactionTypeFor } from "@/lib/nrs/codes";
import { NrsPlaceFields } from "@/components/nrs/NrsPlaceFields";

const lists = vi.hoisted(() => ({ states: [] as unknown[], lgas: [] as unknown[] }));
vi.mock("@/hooks/useNrsMasterData", () => ({
  useNrsMasterData: (type: "states" | "lgas") => ({ data: lists[type] }),
}));

const party = { name: "A", tin: "12345678", email: "a@example.invalid", address_line1: "1 Road", city: "Ikeja", state: "Lagos" };
const input = () => ({
  invoice: { id: "i", company_id: "c", number: "INV-1", invoice_type: "381", transaction_type: "B2B", issue_date: "2026-12-01",
    due_date: "2026-12-31", currency: "NGN", subtotal: 90, tax: 6.75, total: 96.75, discount_total: 10 } as Record<string, unknown>,
  lines: [{ description: "Rice", qty: 1, unit_price: 100, discount_amount: 10, tax_rate: 7.5, tax_category: "S", unit_code: "EA",
    hsn_code: "1006", product_category: "Rice" }] as Record<string, unknown>[],
  company: { ...party, nrs_business_id: "b", nrs_service_id: "ABCDEFGH" } as Record<string, unknown>,
  customer: { ...party, buyer_type: "business" } as Record<string, unknown>,
});
const codes = (value: ReturnType<typeof input>) => validateForNrsStrict(value).map((issue) => issue.code);

describe("the NRS check", () => {
  it("passes a good invoice, counting a line discount once", () => {
    expect(validateForNrsStrict(input())).toEqual([]);
  });

  it.each([
    ["phone without a country code", "PHONE_INVALID", (v: ReturnType<typeof input>) => { v.customer.phone = "08012345678"; }],
    ["unit longer than NRS accepts", "UNIT_INVALID", (v: ReturnType<typeof input>) => { v.lines[0].unit_code = "Carton"; }],
    ["product code in the wrong shape", "HSN_CODE_INVALID", (v: ReturnType<typeof input>) => { v.lines[0].hsn_code = "100630"; }],
    ["standard VAT at 0%", "TAX_RATE_REQUIRED", (v: ReturnType<typeof input>) => { v.lines[0].tax_rate = 0; }],
    ["impossible date", "DATE_INVALID", (v: ReturnType<typeof input>) => { v.invoice.issue_date = "2026-02-30"; }],
    ["totals that do not add up", "TOTAL_MISMATCH", (v: ReturnType<typeof input>) => { v.invoice.total = 100; }],
    ["no lines", "REQUIRED", (v: ReturnType<typeof input>) => { v.lines = []; }],
  ])("stops an invoice with %s", (_label, code, change) => {
    const value = input();
    change(value);
    expect(codes(value)).toEqual([code]);
  });

  it("warns, without blocking, when a business is billed as a consumer", () => {
    const value = input();
    value.invoice.transaction_type = "B2C";
    expect(validateForNrsStrict(value)).toMatchObject([{ code: "CUSTOMER_IS_NOT_A_CONSUMER", severity: "warning" }]);
  });
});

describe("NRS lists", () => {
  it("only offers fallback units NRS would accept in length", () => {
    expect(UNIT_CODE_OPTIONS.every((unit) => /^[A-Z0-9]{2,3}$/.test(unit.code))).toBe(true);
  });

  it("puts the exact match first", () => {
    const options = [{ code: "A1", label: "bag of kilograms" }, { code: "KGM", label: "kilogram" }, { code: "BG", label: "bag" }];
    expect(searchOptions(options, "kilogram").map((o) => o.code)).toEqual(["KGM", "A1"]);
    expect(searchOptions(options, "bg")[0].code).toBe("BG");
  });

  it("starts from the usual transaction type for the customer", () => {
    expect(["individual", "government", "business", null].map(transactionTypeFor)).toEqual(["B2C", "B2G", "B2B", "B2B"]);
  });

  it("keeps same-named local governments apart and leaves foreign addresses alone", () => {
    const places = {
      states: [{ code: "NG-OY", label: "Oyo" }, { code: "NG-KN", label: "Kano" }],
      lgas: [{ code: "NG-OY-SUR", label: "Surulere" }, { code: "NG-KN-SUR", label: "Surulere" }],
    };
    expect(lgasOf(places, "kano").map((lga) => lga.code)).toEqual(["NG-KN-SUR"]);
    expect(placeCodes({ state: "Kano", lga: "surulere", country_code: "NG" }, places)).toEqual({ state: "NG-KN", lga: "NG-KN-SUR" });
    expect(placeCodes({ state: "Kano", lga: null, country_code: "GH" }, places)).toEqual({ state: "Kano", lga: null });
  });
});

describe("state and local government fields", () => {
  it("allow typing until the NRS lists are loaded", () => {
    lists.states = []; lists.lgas = [];
    const onChange = vi.fn();
    render(<NrsPlaceFields state="" lga="Ikeja" country="NG" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "Lagos" } });
    expect(onChange).toHaveBeenCalledWith({ state: "Lagos", lga: "Ikeja" });
  });

  it("recognise a saved name and point out one that is not listed", () => {
    lists.states = [{ code: "NG-LA", label: "Lagos" }];
    lists.lgas = [{ code: "NG-LA-IKJ", label: "Ikeja", metadata: { state_code: "NG-LA" } }];
    render(<NrsPlaceFields state="Lagos " lga="Ikorodu Rd" country="NG" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "State" })).toHaveTextContent("Lagos");
    expect(screen.getByText(/"Ikorodu Rd" is not on the NRS list/)).toBeInTheDocument();
  });
});
