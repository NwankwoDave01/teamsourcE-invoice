import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import { invoiceDocument, type DocumentInvoice } from "@/lib/invoiceDocument";
import { downloadInvoicePdf, generateInvoicePdf } from "@/lib/pdfExport";

const company = { name: "Acme Nigeria Ltd", tin: "12345678-0001", address_line1: "12 Marina Street", city: "Lagos", state: "Lagos", email: "billing@acme.ng", phone: "+234 1 234 5678" };
const customer = { name: "Dangote Industries", tin: "98765432-0001", address_line1: "1 Alfred Rewane Road", city: "Ikoyi", state: "Lagos" };
const qrImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAF0lEQVR4nGNgYGD4//8/FhK7KAQMPh0AXXNfodQ6cUAAAAAASUVORK5CYII=";

const draft: DocumentInvoice = {
  number: "INV-2026-00042", customer_name: "Dangote Industries", invoice_type: "381", issue_date: "2026-10-20", due_date: "2026-11-20", currency: "NGN",
  subtotal: 499999.99, tax: 37500, total: 537499.99, status: "Draft", po_reference: "PO-2026-99", payment_means_code: "30", notes: "Payment due within 30 days.",
  lines: [{ description: "Cloud Architecture Advisory", qty: 1, unit_price: 500000, tax_rate: 7.5, tax_category: "S", discount_amount: 0.01, unit_code: "EA" }],
};
const signed: DocumentInvoice = { ...draft, status: "Signed", irn: "INV202600042-A66F5328-20261020", nrs_signed_at: "2026-10-20T09:00:00Z", qr_code: qrImage, qr_code_data: "encrypted-qr-payload" };
const paper = (invoice = draft, extra = {}) => invoiceDocument({ invoice, company, customer, ...extra });

describe("the invoice a customer receives", () => {
  it("names both sides in full and shows the amounts", () => {
    const doc = paper();
    expect(doc.title).toBe("Invoice");
    expect(doc.seller.facts).toEqual(["12 Marina Street, Lagos", "TIN 12345678-0001", "billing@acme.ng · +234 1 234 5678"]);
    expect(doc.buyer.facts).toEqual(["1 Alfred Rewane Road, Ikoyi, Lagos", "TIN 98765432-0001"]);
    expect(doc.lines[0]).toMatchObject({ quantity: "1", price: "₦500,000.00", vat: "7.5%", amount: "₦499,999.99", discount: "₦0.01 off" });
    expect(doc.total).toBe("₦537,499.99");
  });

  it("uses the right name for a credit note and says which invoice it corrects", () => {
    const doc = paper({ ...draft, invoice_type: "380" }, { original: { number: "INV-1" } });
    expect(doc.title).toBe("Credit note");
    expect(doc.facts).toContainEqual({ label: "Corrects invoice", value: "INV-1" });
  });

  it("says when a copy is not a real tax invoice", () => {
    expect(paper().mark).toBe("Not signed by NRS yet");
    expect(paper(signed, { mode: "sandbox" }).mark).toBe("Test. Not a real tax invoice");
    expect(paper(signed, { mode: "production" }).mark).toBeNull();
  });

  it("shows the NRS reference and QR code only once NRS has signed", () => {
    expect(paper(signed)).toMatchObject({ irn: signed.irn, qr: qrImage });
    expect(paper({ ...signed, status: "Ready", nrs_signed_at: null })).toMatchObject({ irn: null, qr: null });
    expect(paper({ ...signed, qr_code: null }).qr).toBeNull();
  });
});

describe("the PDF", () => {
  it("fits a normal invoice on one page and continues a long one", async () => {
    expect((await generateInvoicePdf(paper())).getNumberOfPages()).toBe(1);
    const long = paper({ ...draft, lines: Array.from({ length: 60 }, () => draft.lines![0]) });
    expect((await generateInvoicePdf(long)).getNumberOfPages()).toBeGreaterThan(1);
    expect((await generateInvoicePdf(paper({ ...draft, lines: [] }))).getNumberOfPages()).toBe(1);
  });

  it("uses a font that has the naira sign", async () => {
    const doc = await generateInvoicePdf(paper());
    expect(Object.keys(doc.getFontList())).toContain("Geologica");
    const { REGULAR, SEMIBOLD } = await import("@/lib/invoiceFont");
    expect(REGULAR.length).toBeGreaterThan(10_000);
    expect(SEMIBOLD.length).toBeGreaterThan(10_000);
  });

  it("includes the QR code image, and survives a damaged one", async () => {
    expect((await generateInvoicePdf(paper(signed))).output()).toContain("/Subtype /Image");
    expect((await generateInvoicePdf(paper())).output()).not.toContain("/Subtype /Image");
    await expect(generateInvoicePdf({ ...paper(signed), qr: "data:image/png;base64,broken" })).resolves.toBeDefined();
  });

  it("gives the file a safe name", async () => {
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});
    await downloadInvoicePdf(paper({ ...draft, number: "INV/2026/001 #Special!" }));
    expect(write).toHaveBeenCalledWith("invoice-INV_2026_001__Special_.pdf", expect.anything());
    write.mockRestore();
  });
});
