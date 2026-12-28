import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { needsOriginalInvoice } from "@/lib/nrs/invoiceTypeCode";

const PAGE = 1000;

/** Naira sold of each product on this year's signed sales invoices, before VAT. */
export function useProductSales() {
  const { companyId } = useAuth();
  const year = new Date().getFullYear();
  return useQuery({
    queryKey: ["product-sales", companyId, year],
    enabled: Boolean(companyId),
    queryFn: async () => {
      const sold = new Map<string, number>();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("invoice_lines")
          .select("id, product_id, net_amount, invoices!inner(invoice_type, currency)")
          .eq("invoices.company_id", companyId!)
          .in("invoices.status", ["Signed", "Confirmed"])
          .gte("invoices.issue_date", `${year}-01-01`)
          .lte("invoices.issue_date", `${year}-12-31`)
          .not("product_id", "is", null)
          .order("id")
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const line of data ?? []) {
          const { invoice_type, currency } = line.invoices;
          if (!line.product_id || needsOriginalInvoice(invoice_type) || (currency || "NGN").toUpperCase() !== "NGN") continue;
          sold.set(line.product_id, (sold.get(line.product_id) ?? 0) + Number(line.net_amount ?? 0));
        }
        if ((data ?? []).length < PAGE) return sold;
      }
    },
  });
}
