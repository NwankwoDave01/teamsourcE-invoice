import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => ({
  currentTable: "",
  results: {} as Record<string, { data: unknown[]; error: null }>,
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  in: vi.fn(),
  order: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: query }));

import { getActiveBankAccounts, getInvoicePaymentHistory } from "@/lib/accounting/payments";

describe("accounting payment reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.from.mockImplementation((table: string) => { query.currentTable = table; return query; });
    query.select.mockReturnValue(query);
    query.eq.mockImplementation((column: string) => column === "invoice_id"
      ? Promise.resolve(query.results[query.currentTable] ?? { data: [], error: null })
      : query);
    query.in.mockReturnValue(query);
    query.order.mockImplementation(() => Promise.resolve(query.results[query.currentTable] ?? { data: [], error: null }));
  });

  it("limits bank account options to active accounts in the selected company", async () => {
    await getActiveBankAccounts("company-42");

    expect(query.from).toHaveBeenCalledWith("accounting_bank_accounts");
    expect(query.eq).toHaveBeenCalledWith("company_id", "company-42");
    expect(query.eq).toHaveBeenCalledWith("is_active", true);
  });

  it("reads numeric values as text and sums multiple allocations exactly per payment", async () => {
    query.results.accounting_customer_payment_allocations = { data: [
      { payment_id: "p1", amount_text: "90071992547409.9998" },
      { payment_id: "p1", amount_text: "0.0001" },
      { payment_id: "p2", amount_text: "0.0001" },
    ], error: null };
    query.results.accounting_customer_payments = { data: [
      { id: "p1", payment_number: "PAY-1", payment_date: "2026-12-01", amount_text: "90071992547409.9999", payment_method: "bank_transfer", reference: null, status: "confirmed", notes: null },
      { id: "p2", payment_number: "PAY-2", payment_date: "2026-12-02", amount_text: "0.0001", payment_method: "cash", reference: null, status: "refunded", notes: null },
    ], error: null };

    const rows = await getInvoicePaymentHistory("company-1", "invoice-1");

    expect(query.select).toHaveBeenNthCalledWith(1, "payment_id, amount_text:amount::text");
    expect(query.select).toHaveBeenNthCalledWith(2, "id, payment_number, payment_date, amount_text:amount::text, payment_method, reference, status, notes");
    expect(rows.map((row) => [row.id, row.amount, row.allocated_amount, row.status])).toEqual([
      ["p1", "90071992547409.9999", "90071992547409.9999", "confirmed"],
      ["p2", "0.0001", "0.0001", "refunded"],
    ]);
  });
});
