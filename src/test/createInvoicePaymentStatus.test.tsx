import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InitialPaymentStatus } from "@/components/invoices/InitialPaymentStatus";

describe("initial NRS invoice payment status", () => {
  it("offers only NRS statuses implemented for invoice creation and does not create accounting data", async () => {
    const onChange = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
    render(<InitialPaymentStatus value="PENDING" onChange={onChange} />);

    expect(screen.getByText("Payment status")).toBeInTheDocument();
    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveTextContent("Pending");
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    expect(await screen.findByRole("option", { name: "Pending" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Paid" })).toBeInTheDocument();
    // NRS accepts only Pending or Paid on a new invoice.
    expect(screen.queryByRole("option", { name: "Rejected" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Partial" })).toBeNull();
    expect(screen.getByText(/does not record a payment in your accounts/i)).toBeInTheDocument();
    expect(screen.getByText(/as not paid until you record a payment/i)).toBeInTheDocument();
  });
});
