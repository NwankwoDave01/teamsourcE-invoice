import type { NRSResource } from "@/hooks/useNrsMasterData";
import { normalizeInvoiceTypeCode } from "@/lib/nrs/invoiceTypeCode";

/**
 * Frontend-only display labels for NRS master-data dropdowns.
 *
 * These helpers change ONLY the text a user sees in a <SelectItem>. They never
 * touch the `code` that is used as the select value, the form state, or the
 * payload, and they never write to nrs_master_data.
 */

export const INVOICE_TYPE_DISPLAY_LABELS: Record<string, string> = {
  "380": "Credit Note",
  "381": "Commercial Invoice",
  "384": "Debit Note",
};

function asText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** metadata.value when it is real text and not simply the code repeated back. */
function metadataValue(resource: NRSResource): string | null {
  const meta = asText(resource.metadata?.value);
  if (!meta) return null;
  if (meta.toLowerCase() === asText(resource.code)?.toLowerCase()) return null;
  return meta;
}

function labelOrCode(resource: NRSResource): string {
  const code = asText(resource.code) ?? "";
  const label = asText(resource.label);
  if (label && label.toLowerCase() !== code.toLowerCase()) return label;
  return code;
}

/** Display label for an invoice-type option. Value stays `resource.code`. */
export function invoiceTypeDisplayLabel(resource: NRSResource): string {
  const code = asText(resource.code) ?? "";

  const override = INVOICE_TYPE_DISPLAY_LABELS[code];
  if (override) return override;

  const meta = metadataValue(resource);
  if (meta) {
    // Another invoice-type code already owns this exact wording (e.g. 384 also
    // says "Debit Note"), so keep the list unambiguous by showing which code
    // this option actually carries.
    const ownedElsewhere = Object.entries(INVOICE_TYPE_DISPLAY_LABELS).some(
      ([ownedCode, ownedLabel]) =>
        ownedCode !== code && ownedLabel.toLowerCase() === meta.toLowerCase()
    );
    return ownedElsewhere ? `${meta} (${code})` : meta;
  }

  return labelOrCode(resource);
}

const PAYMENT_WORDS: Record<string, string> = { "10": "Cash", "20": "Cheque", "30": "Bank transfer", "48": "Bank card" };

/** How an invoice says it will be paid, in everyday words. Null when nothing was chosen. */
export function paymentMeansText(code: string | null | undefined, options: readonly NRSResource[] = []): string | null {
  if (!code) return null;
  const option = options.find((item) => item.code === code);
  return PAYMENT_WORDS[code] ?? (option ? paymentMeansDisplayLabel(option) : null);
}

const DOCUMENT_WORDS: Record<string, string> = {
  "380": "Credit note", "381": "Sales invoice", "384": "Debit note", "393": "Self-billed credit note", "394": "Self-billed debit note",
};

/** What kind of document this is, in everyday words. */
export function documentText(invoiceType: string | null | undefined, options: readonly NRSResource[] = []): string {
  const type = normalizeInvoiceTypeCode(invoiceType);
  if ("reason" in type) return "Invoice";
  const option = options.find((item) => item.code === type.code);
  return DOCUMENT_WORDS[type.code] ?? (option ? invoiceTypeDisplayLabel(option) : "Invoice");
}

/** Display label for a payment-means option. Value stays `resource.code`. */
export function paymentMeansDisplayLabel(resource: NRSResource): string {
  return metadataValue(resource) ?? labelOrCode(resource);
}
