import type { DBCustomer } from "@/hooks/useCompanyData";
import type { CrmLead } from "@/integrations/supabase/appSchema";

function normalizeTin(value: string | null | undefined) {
  return (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeBusinessName(value: string | null | undefined) {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function findCustomerMatches(lead: CrmLead, customers: DBCustomer[]) {
  return customers.filter((customer) => {
    const sameEmail = !!lead.email && !!customer.email && lead.email.trim().toLowerCase() === customer.email.trim().toLowerCase();
    const leadTin = normalizeTin(lead.tin);
    const customerTin = normalizeTin(customer.tin);
    const sameTin = !!leadTin && !!customerTin && leadTin === customerTin;
    const sameBusinessName = !!lead.business_name && !!customer.name &&
      normalizeBusinessName(lead.business_name) === normalizeBusinessName(customer.name);
    return sameEmail || sameTin || sameBusinessName;
  });
}
