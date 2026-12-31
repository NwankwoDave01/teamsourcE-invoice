import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as csvExportModule from "@/lib/csvExport";
import { owingReport, salesReport, type ReportInvoice } from "@/lib/invoiceReports";
import { moneyOwed } from "@/lib/homeFigures";
import Reports from "@/pages/tenant/Reports";

const mocks = vi.hoisted(() => ({ invoices: [] as unknown[], locked: false }));
vi.mock("@/hooks/useAccountingSwitch", () => ({ useAccountingSwitch: () => ({ on: !mocks.locked }) }));
vi.mock("@/hooks/useCompanyData", () => ({ useInvoices: () => ({ data: mocks.invoices, isLoading: false }), useCurrentCompany: () => ({ data: { name: "Acme", nrs_environment: "sandbox" } }) }));
vi.mock("@/hooks/usePlan", () => ({ usePlan: () => ({ pro: !mocks.locked, locked: mocks.locked }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ roles: ["company_admin"] }) }));

const today = new Date(2026, 9, 29, 12);
let next = 0;
const invoice = (values: Partial<ReportInvoice> = {}): ReportInvoice => ({
  id: `i${next += 1}`, number: `INV-${next}`, customer_id: "c1", customer_name: "Acme", status: "Signed", invoice_type: "381", currency: "NGN",
  issue_date: "2026-10-15", due_date: "2026-11-15", subtotal: 1000, tax: 75, total: 1075, amount_paid: 0, irn: `INV${next}-ABCDEFGH-20261015`, nrs_signed_at: "2026-10-15T10:00:00Z", ...values,
});
const october = { from: "2026-10-01", to: "2026-10-31" };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(today); mocks.locked = false; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("invoice reports", () => {
  it("counts signed Naira invoices only, and takes credit notes off", () => {
    const report = salesReport([
      invoice({ amount_paid: 1075 }), invoice({ due_date: "2026-10-20", amount_paid: 75 }),
      invoice({ invoice_type: "380", subtotal: 100, tax: 7.5, total: 107.5 }),
      invoice({ invoice_type: "384", subtotal: 200, tax: 15, total: 215 }),
      invoice({ status: "Draft", irn: null, nrs_signed_at: null }), invoice({ status: "Rejected" }), invoice({ irn: null, nrs_signed_at: null }),
      invoice({ currency: "USD" }), invoice({ issue_date: "2026-09-30" }),
    ], october, today);
    expect(report).toMatchObject({ count: 2, credits: 1, otherCurrencies: 1, invoiced: 2257.5, paid: 1150, unpaid: 1000, late: 1000, beforeVat: 2200, vatCharged: 165, vatCredited: 7.5, vat: 157.5, paidCount: 1 });
    expect(report.customers).toEqual([{ id: "c1", name: "Acme", value: 2257.5 }]);
  });

  it("sorts what is owed by how late it is and always adds up to the total", () => {
    const open = [
      invoice({ due_date: "2026-10-29" }), invoice({ due_date: "2026-10-28", customer_id: "c2", customer_name: "Bola" }), invoice({ due_date: "2026-09-28", customer_id: "c2", customer_name: "Bola" }),
      invoice({ due_date: "2026-08-01", customer_id: "c3", customer_name: "Chi" }), invoice({ payment_status: "Paid" }),
    ];
    const report = owingReport(open, today);
    expect(moneyOwed(open, today)).toMatchObject({ total: report.total, count: report.count });
    expect(report.waits.map((row) => row.amount)).toEqual([1075, 1075, 1075, 1075]);
    expect(report.waits.reduce((sum, row) => sum + row.amount, 0)).toBe(report.total);
    expect(report.customers.map(({ name, count, days }) => [name, count, days])).toEqual([["Chi", 1, 89], ["Bola", 2, 31], ["Acme", 1, 0]]);
  });

  it("downloads the report on screen with formula-like names made harmless", () => {
    mocks.invoices = [invoice({ customer_name: "=2+2, Acme" }), invoice({ status: "Draft", customer_name: "Nobody", customer_id: "c9", irn: null, nrs_signed_at: null })];
    const download = vi.spyOn(csvExportModule, "downloadCsv").mockImplementation(() => {});
    render(<MemoryRouter><Reports /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    const [csv, name] = download.mock.calls[0];
    expect(name).toBe("Overview 2026-01-01 to 2026-12-31.csv");
    expect(csv).toContain('"\'=2+2, Acme",1075');
    expect(csv).toContain("Oct,1,1075,0,1075,75");
    expect(csv).not.toContain("Nobody");
    fireEvent.click(screen.getByRole("tab", { name: "VAT" }));
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(download.mock.calls[1][0]).toContain("Oct 2026,1,1000,75,0,75");
  });

  it("says when test invoices are counted, and keeps the Pro reports in sight on Basic", () => {
    mocks.locked = true;
    render(<MemoryRouter><Reports /></MemoryRouter>);
    expect(screen.getByText(/these figures include test invoices/)).toBeInTheDocument();
    for (const name of [/^Sales reports ?Pro/, /^Financial reports ?Pro/]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
  });
});
