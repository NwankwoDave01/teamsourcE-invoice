import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmActivity, CrmContact } from "@/integrations/supabase/appSchema";
import type { DBCustomer } from "@/hooks/useCompanyData";
import { getCrmPageRange, normalizeCrmPage, normalizeCrmPageSize } from "@/lib/crm/pagination";
import type { CrmPageResult } from "@/hooks/useCrmPagedLists";

export function useCrmContactDetail(contactId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-contact-detail", companyId, user?.id, contactId],
    enabled: Boolean(companyId && user && contactId),
    queryFn: async (): Promise<{ contact: CrmContact | null; account: DBCustomer | null }> => {
      if (!companyId || !contactId) throw new Error("An active company and contact are required.");
      const { data: contact, error: contactError } = await supabase.from("crm_contacts").select("*")
        .eq("company_id", companyId).eq("id", contactId).maybeSingle();
      if (contactError) throw contactError;
      if (!contact) return { contact: null, account: null };
      const { data: account, error: accountError } = await supabase.from("customers").select("*")
        .eq("company_id", companyId).eq("id", contact.customer_id).maybeSingle();
      if (accountError) throw accountError;
      return { contact: contact as CrmContact, account: account as DBCustomer | null };
    },
  });
}

export function useCrmContactActivitiesPage(contactId: string | undefined, page: number, pageSize: number) {
  const { companyId, user } = useAuth();
  const normalizedPage = normalizeCrmPage(page);
  const normalizedPageSize = normalizeCrmPageSize(pageSize);
  const range = getCrmPageRange(normalizedPage, normalizedPageSize);

  return useQuery({
    queryKey: ["crm-contact-activities", companyId, user?.id, contactId, normalizedPage, normalizedPageSize],
    enabled: Boolean(companyId && user && contactId),
    queryFn: async (): Promise<CrmPageResult<CrmActivity>> => {
      if (!companyId || !contactId) throw new Error("An active company and contact are required.");
      const { data, count, error } = await supabase.from("crm_activities").select("*", { count: "exact" })
        .eq("company_id", companyId).eq("contact_id", contactId)
        .order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(range.from, range.to);
      if (error) throw error;
      const totalCount = count ?? data?.length ?? 0;
      return {
        rows: (data ?? []) as CrmActivity[],
        totalCount,
        page: normalizedPage,
        pageSize: normalizedPageSize,
        pageCount: Math.max(1, Math.ceil(totalCount / normalizedPageSize)),
      };
    },
  });
}

/** The newest deals this person is the contact for. */
export function useCrmContactDeals(contactId: string | undefined) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-deals", companyId, user?.id, "contact", contactId],
    enabled: Boolean(companyId && user && contactId),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_deals").select("id,title,amount,currency,stage_id")
        .eq("company_id", companyId!).eq("contact_id", contactId!).order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });
}
