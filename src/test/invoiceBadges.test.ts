import { describe, expect, it } from "vitest";
import { submissionRepeatsStatus } from "@/lib/invoiceBadges";
import type { DBInvoiceStatus } from "@/hooks/useCompanyData";

const ALL: DBInvoiceStatus[] = ["Draft", "In Review", "Approved", "Ready", "Submitted", "Validated", "Signed", "Confirmed", "Rejected"];

describe("submission badge", () => {
  it.each([["Draft", "not_submitted"], ["In Review", "not_submitted"], ["Validated", "validated"], ["Signed", "signed"]] as const)(
    "is hidden when %s already says %s", (status, submission) => expect(submissionRepeatsStatus(status, submission)).toBe(true),
  );

  it.each(["rejected", "failed", "timeout", "pending", "something_new", "", null, undefined])("always shows for %s", (submission) => {
    for (const status of ALL) expect(submissionRepeatsStatus(status, submission)).toBe(false);
  });

  it("shows when the two disagree, or an approved invoice still has to be submitted", () => {
    for (const [status, submission] of [["Signed", "not_submitted"], ["Signed", "validated"], ["Validated", "signed"], ["Rejected", "signed"], ["Draft", "signed"], ["Approved", "not_submitted"], ["Ready", "not_submitted"]] as const) {
      expect(submissionRepeatsStatus(status, submission)).toBe(false);
    }
  });
});
