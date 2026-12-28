import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NrsRecordCard } from "@/components/nrs/NrsRecordCard";
import { useNrsAsk } from "@/hooks/useNrsAsk";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

const signed = { id: "inv-1", status: "Signed", irn: "A1-ABCDEFGH-20261201", submission_status: "signed", nrs_signed_at: "2026-12-01", nrs_payment_status: "PENDING", amount_paid: 0, total: 100, currency: "NGN" };
const stuck = { ...signed, status: "Validated", submission_status: "timeout", nrs_signed_at: null };

function Subject({ invoice, canManage }: { invoice: typeof signed | typeof stuck; canManage: boolean }) {
  const ask = useNrsAsk(invoice.id);
  // The button for an unconfirmed invoice is on the panel above the card.
  return <><button onClick={() => void ask.run("check")}>Panel check</button><NrsRecordCard invoice={invoice} checks={[]} updates={[]} loadFailed={false} canManage={canManage} ask={ask} /></>;
}
const open = (invoice: typeof signed | typeof stuck, canManage = true) => render(
  <QueryClientProvider client={new QueryClient()}><Subject invoice={invoice} canManage={canManage} /></QueryClientProvider>);

describe("NRS record", () => {
  beforeEach(() => { invoke.mockReset(); });

  it("is not shown for an invoice that was never sent", () => {
    open({ ...stuck, status: "Draft", submission_status: "not_submitted", irn: "" });
    expect(screen.queryByRole("region", { name: "NRS record" })).not.toBeInTheDocument();
  });

  it("asks NRS once and explains the answer", async () => {
    invoke.mockResolvedValue({ data: { ok: true, outcome: "found", result: "signed" }, error: null });
    open(stuck);
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Panel check" }));
    expect(await screen.findByText(/it is signed.*Do not send it again/)).toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([["nrs-status", { body: { invoice_id: "inv-1", action: "check" } }]]);
  });

  it("shows why NRS gave no clear answer", async () => {
    invoke.mockResolvedValue({ data: { ok: true, outcome: "unclear", http_status: 401, message: "error has occurred" }, error: null });
    open(stuck);
    fireEvent.click(screen.getByRole("button", { name: "Panel check" }));
    expect(await screen.findByText("NRS didn't accept your keys.")).toBeInTheDocument();
    expect(screen.getByText("NRS said: error has occurred")).toBeInTheDocument();
  });

  it("offers a payment update only when there is a new payment", () => {
    const { unmount } = open(signed);
    expect(screen.queryByRole("button", { name: /Tell NRS/ })).not.toBeInTheDocument();
    unmount();
    open({ ...signed, amount_paid: 100 });
    expect(screen.getByRole("button", { name: "Tell NRS it's paid" })).toBeInTheDocument();
  });

  it("gives staff nothing that contacts NRS", () => {
    open({ ...signed, amount_paid: 40 }, false);
    expect(screen.queryByRole("button", { name: /NRS/ })).not.toBeInTheDocument();
  });
});
