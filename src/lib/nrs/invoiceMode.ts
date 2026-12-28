import type { NrsInvoiceCheckRow, NrsPaymentUpdateRow } from "@/integrations/supabase/appSchema";

export type NrsMode = "sandbox" | "production";
export const NRS_MODE_TEXT: Record<NrsMode, { label: string; note: string }> = {
  sandbox: { label: "Test", note: "Test mode: this is not a real tax record." },
  production: { label: "Live", note: "Live mode: this is a real tax record." },
};

const known = (value: string | null | undefined): NrsMode | null => value === "sandbox" || value === "production" ? value : null;

/**
 * Whether this invoice is a test or a real tax record. Before sending it follows the company's setting.
 * Afterwards it follows what NRS was asked about this invoice, so moving to live never relabels an old test.
 */
export function invoiceMode(sent: boolean, setting: string | null | undefined, checks: NrsInvoiceCheckRow[], updates: NrsPaymentUpdateRow[]): NrsMode | null {
  if (!sent) return known(setting);
  const recorded = known([...checks, ...updates].find((row) => known(row.environment))?.environment);
  // A company still on test has only sent tests. Once it is live, an older invoice could be either.
  return recorded ?? (setting === "sandbox" ? "sandbox" : null);
}
