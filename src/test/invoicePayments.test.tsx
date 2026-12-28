import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoicePayments } from "@/components/invoices/InvoicePayments";

const mocks = vi.hoisted(() => ({ roles: ["finance_officer"] as string[], rows: [] as unknown[], fails: false, rpc: vi.fn(), tables: [] as string[] }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ companyId: "company-1", roles: mocks.roles }) }));
vi.mock("@/integrations/supabase/client", () => {
  const query = {
    select: () => query, eq: () => query, order: () => query,
    then: (resolve: (value: unknown) => void) => resolve(mocks.fails ? { data: null, error: { message: "relation x", code: "42P01" } } : { data: mocks.rows, error: null }),
  };
  return { supabase: { from: (table: string) => { mocks.tables.push(table); return query; }, rpc: mocks.rpc } };
});

const row = (id: string, amount: number, extra = {}) => ({
  id, payment_number: `PAY-${id}`, amount, payment_date: "2026-12-01", method: "cash", reference: null, notes: null, status: "recorded", ...extra,
});
function show(props: Partial<Parameters<typeof InvoicePayments>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <InvoicePayments invoiceId="invoice-1" invoiceStatus="Signed" invoiceType="381" invoiceTotal="107.5000" currency="NGN" markedPaid={false} {...props} />
  </QueryClientProvider>);
}
const owed = async () => (await screen.findByText("Still owed")).nextSibling;

describe("payments on an invoice", () => {
  beforeEach(() => {
    mocks.roles = ["finance_officer"]; mocks.rows = []; mocks.fails = false; mocks.tables = [];
    mocks.rpc.mockReset().mockResolvedValue({ data: {}, error: null });
  });
  afterEach(cleanup);

  it("records a payment without asking accounting for anything", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Amount")).toHaveValue("107.50");
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "40" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("invoice_record_payment", expect.objectContaining({
      p_company_id: "company-1", p_invoice_id: "invoice-1", p_amount: 40, p_method: "bank_transfer", p_request_id: expect.any(String),
    })));
    expect(await screen.findByRole("status")).toHaveTextContent("₦40.00 recorded.");
    expect(new Set(mocks.tables)).toEqual(new Set(["invoice_payments"]));
  });

  it("sends the same request when an unconfirmed payment is tried again", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const save = within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("It won't be recorded twice");
    fireEvent.click(save);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    expect(mocks.rpc.mock.calls[1][1].p_request_id).toBe(mocks.rpc.mock.calls[0][1].p_request_id);
  });

  it("refuses more than is owed and shows a refusal in its own words", async () => {
    mocks.rows = [row("1", 100)];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Amount"), { target: { value: "8" } });
    fireEvent.click(dialog.getByRole("button", { name: "Record payment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That is more than the ₦7.50 still owed.");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "The payment date cannot be in the future" } });
    fireEvent.change(dialog.getByLabelText("Amount"), { target: { value: "7.5" } });
    fireEvent.click(dialog.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The payment date cannot be in the future."));
  });

  it("leaves reversed payments out of the total, and needs a reason to reverse one", async () => {
    mocks.rows = [row("1", 60), row("2", 47.5, { status: "reversed", reversal_date: "2026-12-02", reversal_reason: "Bounced" })];
    show();
    expect(await owed()).toHaveTextContent("₦47.50");
    expect(screen.getByText(/Bounced/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reverse PAY-2" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reverse PAY-1" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "x" } });
    fireEvent.click(dialog.getByRole("button", { name: "Reverse payment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Give a short reason");
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "Refunded" } });
    fireEvent.click(dialog.getByRole("button", { name: "Reverse payment" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("invoice_reverse_payment", expect.objectContaining({ p_payment_id: "1", p_reason: "Refunded" })));
  });

  it("points out an invoice sent as paid with no payment recorded", async () => {
    show({ markedPaid: true });
    expect(await screen.findByText(/marked as paid when it was sent to NRS/)).toBeInTheDocument();
  });

  it("offers nothing on a credit note, a draft or to staff", () => {
    expect(show({ invoiceType: "380" }).container).toBeEmptyDOMElement();
    expect(show({ invoiceStatus: "Draft" }).container).toBeEmptyDOMElement();
    mocks.roles = ["staff_user"];
    expect(show().container).toBeEmptyDOMElement();
  });

  it("shows no totals and no button when payments cannot be loaded", async () => {
    mocks.fails = true;
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("The payments could not be loaded.");
    expect(screen.queryByText("Still owed")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
  });
});
