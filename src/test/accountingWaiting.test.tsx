import { readdirSync, readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountingGate } from "@/components/accounting/AccountingGate";
import { AccountingSwitchCard } from "@/components/accounting/AccountingSwitchCard";
import { buildWaiting, waitingReason } from "@/lib/accounting/waiting";

const mocks = vi.hoisted(() => ({ state: { on: false, isLoading: false, isError: false, refetch: vi.fn() }, change: vi.fn() }));
vi.mock("@/hooks/useAccountingSwitch", () => ({
  useAccountingSwitch: () => mocks.state,
  useSetAccountingEnabled: () => ({ mutateAsync: mocks.change, isPending: false }),
}));

const invoice = (id: string) => ({ id, number: `INV-${id}`, customer_name: "Buyer Ltd", total: 100, currency: "NGN" });
const queued = { last_error: null, next_attempt_at: null };

describe("waiting for accounting", () => {
  it.each([
    ["Insufficient stock for Rice 50kg (SKU R-1): location Main Warehouse, required quantity 2, available quantity 0. Record a", "Not enough stock is recorded for Rice 50kg."],
    ["Insufficient stock for product b1ecb9e0-3092-48fa-96f4-217ba1276142 at location d46828e0-e81d-4cd2-abe5-0587c0", "Not enough stock is recorded for the goods on this invoice."],
    ["Invoice currency must match company base currency (NGN)", "This invoice is not in NGN, the currency of your accounts."],
    ["No open accounting period contains invoice issue date", "No open accounting period covers its date."],
    ["No open period contains the reversal date", "No open accounting period covers its date."],
    ["Choose the bank or cash account that receives customer payments", "We don't know which bank or cash account the money went into."],
    ["Configure Accounts Receivable and Sales Revenue control accounts before invoice posting", "An account needed for this entry is missing."],
    ["function min(uuid) does not exist", "Something went wrong while adding this."],
  ])("explains %s", (error, reason) => {
    expect(waitingReason(error).reason).toBe(reason);
    expect(Object.values(waitingReason(error)).join(" ")).not.toMatch(/SKU R|uuid|function|control account/);
  });

  it("covers every reason the worker can give for a payment", () => {
    const sql = readFileSync(`supabase/migrations/${readdirSync("supabase/migrations").find((f) => f.endsWith("invoicing_accounting_split.sql"))}`, "utf8");
    const part = sql.slice(sql.indexOf("FUNCTION private.accounting_post_payment"), sql.indexOf("FUNCTION private.accounting_next_attempt"));
    const reasons = [...part.matchAll(/RAISE EXCEPTION '([^']+)'/g)].map((m) => m[1].replace("%", "NGN")).filter((text) => !/was not found/.test(text));
    expect(reasons.length).toBeGreaterThan(4);
    for (const text of reasons) expect(waitingReason(text).reason).not.toBe("Something went wrong while adding this.");
  });

  it("puts what needs somebody first and keeps a payment behind its invoice", () => {
    const items = buildWaiting(
      [{ status: "queued", ...queued, invoices: invoice("1") }, { status: "dead_letter", last_error: "No open accounting period contains invoice issue date", next_attempt_at: "2026-12-29T10:00:00Z", invoices: invoice("2") }],
      [{ status: "failed", step: "payment", last_error: "old", next_attempt_at: null, invoice_payments: { id: "p1", amount: 40, payment_number: "PAY-1", invoices: invoice("2") } },
        { status: "queued", step: "reversal", ...queued, invoice_payments: { id: "p2", amount: 10, payment_number: "PAY-2", invoices: invoice("3") } }],
    );
    expect(items.map((item) => [item.title, item.stuck])).toEqual([
      ["Invoice INV-2", true], ["Invoice INV-1", false], ["Payment for INV-2", false], ["Reversed payment for INV-3", false],
    ]);
    expect(items[2].reason).toBe("Its invoice is still waiting.");
    expect(items[0].nextTry).toBe("2026-12-29T10:00:00Z");
  });
});

describe("the accounting switch", () => {
  beforeEach(() => { mocks.state.on = false; mocks.change.mockReset().mockResolvedValue(undefined); });
  afterEach(cleanup);
  const gate = () => render(<MemoryRouter initialEntries={["/a"]}><Routes><Route element={<AccountingGate />}><Route path="/a" element={<p>Journals</p>} /></Route></Routes></MemoryRouter>);

  it("keeps accounting pages closed while it is off", () => {
    gate();
    expect(screen.queryByText("Journals")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/app/settings?tab=accounting");
    cleanup();
    mocks.state.on = true;
    gate();
    expect(screen.getByText("Journals")).toBeInTheDocument();
  });

  it("asks before changing anything", async () => {
    render(<AccountingSwitchCard canChange />);
    fireEvent.click(screen.getByRole("switch", { name: "Use accounting" }));
    expect(mocks.change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Switch on" }));
    await vi.waitFor(() => expect(mocks.change).toHaveBeenCalledWith(true));
  });

  it("cannot be changed by others", () => {
    render(<AccountingSwitchCard canChange={false} />);
    expect(screen.getByRole("switch", { name: "Use accounting" })).toBeDisabled();
  });
});

describe("the split itself", () => {
  it("keeps accounting out of the code that records and shows invoice payments", () => {
    for (const file of ["src/lib/invoicePayments.ts", "src/components/invoices/InvoicePayments.tsx"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/from "@\/(lib|hooks|components)\/(accounting|useAccounting)/);
    }
  });
});
