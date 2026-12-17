import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvoicePayments } from "@/components/accounting/InvoicePayments";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  roles: ["finance_officer"] as string[],
  companyId: "company-1" as string | null,
  history: [] as unknown[],
  bankAccounts: [] as unknown[],
  record: vi.fn(),
  reverse: vi.fn(),
  createBank: vi.fn(),
  posting: { hasPostedJournal: true, queue: { status: "posted", attempts: 0, journal_id: "journal-1", last_error: null } } as { hasPostedJournal: boolean; queue: { status: string; attempts: number; journal_id: string | null; last_error: string | null } | null },
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ companyId: mocks.companyId, roles: mocks.roles }) }));
vi.mock("@/lib/accounting/payments", () => ({
  getActiveBankAccounts: async () => mocks.bankAccounts,
  getActiveAssetAccounts: async () => [],
  getInvoicePaymentHistory: async () => mocks.history,
  recordInvoicePayment: mocks.record,
  reverseCustomerPayment: mocks.reverse,
  createBankAccount: mocks.createBank,
}));
vi.mock("@/lib/accounting/operations", () => ({ getAccountingSettings: async () => ({ base_currency: "NGN" }) }));
vi.mock("@/hooks/useInvoiceAccountingPosting", () => ({ useInvoiceAccountingPosting: () => ({ data: mocks.posting, isLoading: false, isError: false }) }));

function renderPayments() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(<MemoryRouter><QueryClientProvider client={queryClient}>
    <InvoicePayments invoiceId="invoice-1" invoiceStatus="Confirmed" invoiceTotal="100" currency="NGN" />
  </QueryClientProvider></MemoryRouter>);
  return { ...view, queryClient };
}

describe("invoice payment workflow", () => {
  beforeEach(() => {
    mocks.roles = ["finance_officer"];
    mocks.companyId = "company-1";
    mocks.history = [];
    mocks.bankAccounts = [{ id: "bank-1", account_name: "Main account", institution_name: null, account_number_masked: null, currency: "NGN", gl_account_id: "gl-1" }];
    mocks.record.mockReset().mockResolvedValue({ payment_id: "payment-1", payment_number: "PAY-1", journal_id: "journal-1", invoice_id: "invoice-1", amount_paid: 100, payment_status: "Paid", outstanding_balance: 0 });
    mocks.reverse.mockReset().mockResolvedValue({ payment_id: "payment-1", status: "refunded", reversal_journal_id: "journal-2" });
    mocks.posting = { hasPostedJournal: true, queue: { status: "posted", attempts: 0, journal_id: "journal-1", last_error: null } };
  });

  it("hides payment controls from unauthorized roles", () => {
    mocks.roles = ["staff_user"];
    const { container } = renderPayments();
    expect(container).toBeEmptyDOMElement();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("shows payment history and totals from confirmed allocations", async () => {
    mocks.history = [{ id: "payment-1", payment_number: "PAY-1", payment_date: "2026-12-01", amount: "60", allocated_amount: "60", payment_method: "bank_transfer", reference: "REF-1", status: "confirmed", notes: null }];
    renderPayments();
    expect(await screen.findByText("PAY-1")).toBeInTheDocument();
    expect(screen.getByText("REF-1")).toBeInTheDocument();
    expect(screen.getAllByText("₦60.00")).toHaveLength(2);
    expect(screen.getByText("₦40.00")).toBeInTheDocument();
  });

  it("does not count refunded allocations in the outstanding balance", async () => {
    mocks.history = [
      { id: "confirmed", payment_number: "PAY-OK", payment_date: "2026-12-01", amount: "50.25", allocated_amount: "50.25", payment_method: "bank_transfer", reference: null, status: "confirmed", notes: null },
      { id: "refunded", payment_number: "PAY-REFUNDED", payment_date: "2026-12-02", amount: "49.75", allocated_amount: "49.75", payment_method: "cash", reference: null, status: "refunded", notes: null },
    ];
    renderPayments();
    expect(await screen.findByText("PAY-REFUNDED")).toBeInTheDocument();
    expect(screen.getAllByText("₦50.25")).toHaveLength(2);
    expect(screen.getAllByText("₦49.75")).toHaveLength(2);
  });

  it("blocks entry and explains how to resolve missing active bank accounts", async () => {
    mocks.bankAccounts = [];
    renderPayments();
    expect(await screen.findByText("No active bank or cash account is configured.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
  });

  it("requires a reversal reason before invoking the reversal RPC", async () => {
    mocks.history = [{ id: "payment-1", payment_number: "PAY-1", payment_date: "2026-12-01", amount: "60", allocated_amount: "60", payment_method: "cash", reference: null, status: "confirmed", notes: null }];
    renderPayments();
    fireEvent.click(await screen.findByRole("button", { name: /Reverse/ }));
    const form = screen.getByRole("heading", { name: /Reverse payment/ }).closest("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a reversal date and a reason of at least 3 characters.");
    expect(mocks.reverse).not.toHaveBeenCalled();
  });

  it("blocks payment entry until an invoice journal is posted", async () => {
    mocks.posting = { hasPostedJournal: false, queue: { status: "failed", attempts: 4, journal_id: null, last_error: "Insufficient stock for Safety Wear (SKU ATF001)" } };
    renderPayments();
    expect(await screen.findByText(/Payment entry is locked until the invoice journal is posted/i)).toBeInTheDocument();
    expect(screen.getByText(/Insufficient stock for Safety Wear/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("records a valid allocation through the RPC and invalidates related reads", async () => {
    const { queryClient } = renderPayments();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.change(await screen.findByLabelText("Amount"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({
      companyId: "company-1", invoiceId: "invoice-1", amount: "100", bankAccountId: "bank-1", paymentMethod: "bank_transfer",
    })));
    expect(await screen.findByRole("status")).toHaveTextContent("Payment recorded and accounting journal posted.");
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["invoices"] }));
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["accounting-report", "accounting_receivables_aging", "company-1"] }));
  });
});
