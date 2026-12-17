
import type { NrsValidationIssue } from "./types";
import type { AppDatabase } from "@/integrations/supabase/appSchema";
import { ALLOWED_CURRENCIES } from "./codes";
import { validateForNrsStrict } from "../../../supabase/functions/_shared/strictValidators.ts";

interface ValidateInput {
  invoice: AppDatabase["public"]["Tables"]["invoices"]["Row"];
  lines: AppDatabase["public"]["Tables"]["invoice_lines"]["Row"][];
  company: AppDatabase["public"]["Tables"]["companies"]["Row"] | null;
  customer: AppDatabase["public"]["Tables"]["customers"]["Row"] | null;
}

export function validateForNrs({
  invoice,
  lines,
  company,
  customer,
}: ValidateInput): NrsValidationIssue[] {
  const strictIssues = validateForNrsStrict({
    invoice: invoice as unknown as Record<string, unknown>,
    lines: lines as unknown as Record<string, unknown>[],
    company: company as unknown as Record<string, unknown> | null,
    customer: customer as unknown as Record<string, unknown> | null,
  });

  const issues: NrsValidationIssue[] = strictIssues.map((issue) => ({
    field: issue.field,
    code: issue.code,
    message: issue.message,
    severity: issue.severity,
  }));

  const currency = String(invoice.currency ?? "NGN").trim().toUpperCase();

  if (/^[A-Z]{3}$/.test(currency) && !ALLOWED_CURRENCIES.has(currency)) {
    issues.push({
      field: "invoice.currency",
      code: "CURRENCY_NOT_IN_LOCAL_HINT_LIST",
      message: `Currency ${currency} is not in the application's local hint list. Confirm it against NRS-supported currencies; this local list is not authoritative.`,
      severity: "warning",
    });
  }

  return issues;
}
