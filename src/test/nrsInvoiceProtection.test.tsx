import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { InvoiceRejectionNotice } from "@/components/nrs/InvoiceRejectionNotice";
import { canReopenRejected, isSentToNrs, rejectionReasons, showsLastRejection } from "@/lib/nrs/invoiceProtection";
import { clearDeviceAttempt, hasDeviceAttempt, markDeviceAttempt } from "@/lib/nrs/submissionSafety";

describe("sent and rejected invoices", () => {
  it("treats anything with NRS evidence as sent", () => {
    expect(isSentToNrs({ status: "Draft" })).toBe(false);
    expect(isSentToNrs({ status: "Rejected" })).toBe(false);
    expect(isSentToNrs({ status: "Rejected", irn: "X" })).toBe(true);
    expect(isSentToNrs({ status: "Signed" })).toBe(true);
  });

  it("offers reopening only when nothing suggests NRS signed it", () => {
    expect(canReopenRejected({ status: "Rejected", submission_status: "rejected", irn: "X" })).toBe(true);
    expect(canReopenRejected({ status: "Rejected", submission_status: "timeout" })).toBe(false);
    expect(canReopenRejected({ status: "Rejected", nrs_signed_at: "2026-12-01" })).toBe(false);
    expect(canReopenRejected({ status: "Signed", submission_status: "signed" })).toBe(false);
  });

  it("reads the specific reason from both kinds of saved rejection", () => {
    expect(rejectionReasons({ status: "Rejected", submission_response: { errors: ["Customer TIN is required", "Customer city is required"] } }))
      .toEqual(["Customer TIN is required", "Customer city is required"]);
    expect(rejectionReasons({ status: "Rejected", submission_response: { response: { message: "error has occurred", error: { details: "telephone must start with +", public_message: "validation failed" } } } }))
      .toEqual(["telephone must start with +"]);
    expect(rejectionReasons({ status: "Rejected", submission_response: { response: { message: "error has occurred", error: { public_message: "unable to validate api key" } } } }))
      .toEqual(["unable to validate api key"]);
    expect(rejectionReasons({ status: "Rejected", submission_response: null })).toEqual([]);
  });

  it("keeps showing the reason after reopening, until the invoice is sent again", () => {
    const submission_response = { errors: ["Customer TIN is required"] };
    expect(showsLastRejection({ status: "Draft", nrs_reopen_count: 1, submission_response })).toBe(true);
    expect(showsLastRejection({ status: "Draft", nrs_reopen_count: 0, submission_response })).toBe(false);
    expect(showsLastRejection({ status: "Signed", nrs_reopen_count: 1, submission_response })).toBe(false);
  });

  it("links to the customer record", () => {
    render(<MemoryRouter><InvoiceRejectionNotice customerId="c1" invoice={{ status: "Rejected", submission_response: { errors: ["Customer TIN is required"] } }} /></MemoryRouter>);
    expect(screen.getByText("Customer TIN is required")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "the customer record" })).toHaveAttribute("href", "/app/customers/c1/edit");
  });
});

describe("device marker rounds", () => {
  beforeEach(() => localStorage.clear());

  it("blocks the same round and frees the next one after a server-checked reopen", () => {
    markDeviceAttempt("u", "c", "i", 0);
    expect(hasDeviceAttempt("u", "c", "i", 0)).toBe(true);
    expect(hasDeviceAttempt("u", "c", "i", 1)).toBe(false);
    markDeviceAttempt("u", "c", "i", 1);
    expect(hasDeviceAttempt("u", "c", "i", 1)).toBe(true);
  });

  it("reads older markers as the first round and unreadable ones as blocking", () => {
    localStorage.setItem("teamsource-nrs-attempt:u:c:i", "blocked");
    expect(hasDeviceAttempt("u", "c", "i")).toBe(true);
    expect(hasDeviceAttempt("u", "c", "i", 1)).toBe(false);
    localStorage.setItem("teamsource-nrs-attempt:u:c:i", "???");
    expect(hasDeviceAttempt("u", "c", "i", 5)).toBe(true);
  });

  it("can be cleared", () => {
    markDeviceAttempt("u", "c", "i");
    clearDeviceAttempt("u", "c", "i");
    expect(hasDeviceAttempt("u", "c", "i")).toBe(false);
  });
});
