import { supabase } from "@/integrations/supabase/client";
import type { NrsCompanyExtra } from "@/integrations/supabase/nrsTypes";
import { useCurrentCompany, type useInvoices } from "@/hooks/useCompanyData";
import { useNrsMasterData } from "@/hooks/useNrsMasterData";
import { invoiceDocument, type InvoiceDocument } from "@/lib/invoiceDocument";
import { invoiceMode } from "@/lib/nrs/invoiceMode";
import { isSignedByNrs } from "@/lib/nrs/invoiceRecord";
import { UNIT_CODE_OPTIONS, unitsForPicking } from "@/lib/nrs/codes";

type ListedInvoice = NonNullable<ReturnType<typeof useInvoices>["data"]>[number];

/** Loads everything a printed invoice needs. Fails rather than producing an invoice with parts missing. */
export function useInvoiceDocuments() {
  const { data: company } = useCurrentCompany();
  const { data: invoiceTypes } = useNrsMasterData("invoice-types");
  const { data: paymentMeans } = useNrsMasterData("payment-means");
  const { data: units } = useNrsMasterData("unit-codes");

  return async (invoices: ListedInvoice[]): Promise<InvoiceDocument[]> => {
    if (!company) throw new Error("Your company details have not loaded yet.");
    const ids = invoices.map((invoice) => invoice.id);
    const customerIds = [...new Set(invoices.map((invoice) => invoice.customer_id).filter((id): id is string => Boolean(id)))];
    const originalIds = [...new Set(invoices.map((invoice) => invoice.original_invoice_id).filter((id): id is string => Boolean(id)))];
    const setting = (company as Partial<NrsCompanyExtra>).nrs_environment;
    const signedIds = invoices.filter((invoice) => isSignedByNrs(invoice)).map((invoice) => invoice.id);
    const askMode = setting !== "sandbox" && signedIds.length > 0;

    const [lines, customers, originals, checks, updates] = await Promise.all([
      supabase.from("invoice_lines").select("*, unit_price_text:unit_price::text").in("invoice_id", ids).order("position"),
      customerIds.length ? supabase.from("customers").select("*").eq("company_id", company.id).in("id", customerIds) : null,
      originalIds.length ? supabase.from("invoices").select("id, number").eq("company_id", company.id).in("id", originalIds) : null,
      askMode ? supabase.from("nrs_invoice_checks").select("*").eq("company_id", company.id).in("invoice_id", signedIds) : null,
      askMode ? supabase.from("nrs_payment_updates").select("*").eq("company_id", company.id).in("invoice_id", signedIds) : null,
    ]);
    const failed = [lines, customers, originals, checks, updates].find((result) => result?.error);
    if (failed?.error) throw failed.error;

    return invoices.map((invoice) => invoiceDocument({
      invoice: { ...invoice, lines: (lines.data ?? []).filter((line) => line.invoice_id === invoice.id) },
      company,
      customer: customers?.data?.find((customer) => customer.id === invoice.customer_id),
      original: originals?.data?.find((original) => original.id === invoice.original_invoice_id),
      mode: invoiceMode(isSignedByNrs(invoice), setting, (checks?.data ?? []).filter((row) => row.invoice_id === invoice.id), (updates?.data ?? []).filter((row) => row.invoice_id === invoice.id)),
      invoiceTypes, paymentMeans, units: unitsForPicking(units?.length ? units : UNIT_CODE_OPTIONS),
    }));
  };
}
