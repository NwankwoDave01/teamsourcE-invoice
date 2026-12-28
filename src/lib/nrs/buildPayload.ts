import { supabase } from "@/integrations/supabase/client";
import type { AppDatabase } from "@/integrations/supabase/appSchema";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NrsBuildResult } from "./types";
import { mapNrsInvoicePayload } from "../../../supabase/functions/_shared/nrsMap";
import { hasStrictErrors, validateForNrsStrict } from "../../../supabase/functions/_shared/strictValidators";

const appSupabase = supabase as SupabaseClient<AppDatabase>;

/**
 * Runs the sending function's own check on an invoice and builds the request it would
 * send. Nothing leaves the app; the function checks everything again before sending.
 */
export async function buildNrsPayload(invoiceId: string): Promise<NrsBuildResult> {
  const { data: invoice, error } = await appSupabase.from("invoices").select("*").eq("id", invoiceId).maybeSingle();
  if (error) throw error;
  if (!invoice) {
    return { payload: null, issues: [{ field: "invoice", code: "NOT_FOUND", message: "Invoice not found.", severity: "error" }] };
  }

  const none = Promise.resolve({ data: null, error: null });
  const [lines, company, customer, original, places] = await Promise.all([
    appSupabase.from("invoice_lines").select("*").eq("invoice_id", invoiceId).order("position"),
    appSupabase.from("companies").select("*").eq("id", invoice.company_id).maybeSingle(),
    invoice.customer_id ? appSupabase.from("customers").select("*").eq("id", invoice.customer_id).maybeSingle() : none,
    invoice.original_invoice_id
      ? appSupabase.from("invoices").select("*").eq("id", invoice.original_invoice_id).eq("company_id", invoice.company_id).maybeSingle()
      : none,
    appSupabase.from("nrs_master_data").select("resource_type, code, label, metadata").in("resource_type", ["states", "lgas"]),
  ]);
  const failed = [lines, company, customer, original, places].find((result) => result.error);
  if (failed?.error) throw failed.error;

  const context = {
    invoice, lines: lines.data ?? [], company: company.data, customer: customer.data, original: original.data,
  };
  const issues = validateForNrsStrict(context);
  if (hasStrictErrors(issues)) return { payload: null, issues };

  return {
    issues,
    payload: mapNrsInvoicePayload({
      ...context,
      irn: invoice.irn ?? "Created when the invoice is sent",
      places: {
        states: (places.data ?? []).filter((place) => place.resource_type === "states"),
        lgas: (places.data ?? []).filter((place) => place.resource_type === "lgas"),
      },
    }),
  };
}
