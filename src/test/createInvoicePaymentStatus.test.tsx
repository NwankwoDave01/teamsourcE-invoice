import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InitialPaymentStatus } from "@/components/invoices/InitialPaymentStatus";

describe("initial invoice payment status", () => {
  it("shows Pending as an informational system-assigned state with no editable control", () => {
    const { container } = render(<InitialPaymentStatus />);

    expect(screen.getByText("Payment status")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText(/start as Pending.*update this status automatically/i)).toBeInTheDocument();
    expect(container.querySelector("button, input, select, textarea")).toBeNull();
  });
});
