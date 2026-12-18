import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type {
  CrmActivity,
  CrmContact,
  CrmDealSearchRow,
  CrmDealTimelineRow,
  CrmLead,
} from "@/integrations/supabase/appSchema";
import type { DBCustomer } from "@/hooks/useCompanyData";

export type CrmLeadDetailRecord = {
  lead: CrmLead;
  convertedAccount: DBCustomer | null;
  convertedContact: CrmContact | null;
  relatedDeals: CrmDealSearchRow[];
};

export function useCrmLeadDetail(leadId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-lead-detail", companyId, leadId, user?.id],
    enabled: Boolean(companyId && user && leadId),
    queryFn: async (): Promise<CrmLeadDetailRecord | null> => {
      if (!companyId || !leadId) throw new Error("An active company and lead are required.");

      const { data: leadData, error: leadError } = await supabase
        .from("crm_leads")
        .select("*")
        .eq("company_id", companyId)
        .eq("id", leadId)
        .maybeSingle();
      if (leadError) throw leadError;
      if (!leadData) return null;

      let convertedAccount: DBCustomer | null = null;
      let convertedContact: CrmContact | null = null;
      let relatedDeals: CrmDealSearchRow[] = [];

      if (leadData.converted_customer_id) {
        const { data, error } = await supabase.from("customers").select("*")
          .eq("company_id", companyId).eq("id", leadData.converted_customer_id).maybeSingle();
        if (error) throw error;
        convertedAccount = data as DBCustomer | null;
        if (convertedAccount) {
          const { data: deals, error: dealsError } = await supabase.from("crm_deals_search").select("*")
            .eq("company_id", companyId).eq("account_id", convertedAccount.id)
            .order("created_at", { ascending: false }).limit(15);
          if (dealsError) throw dealsError;
          relatedDeals = (deals ?? []) as CrmDealSearchRow[];
        }
      }

      if (leadData.converted_contact_id) {
        const { data, error } = await supabase.from("crm_contacts").select("*")
          .eq("company_id", companyId).eq("id", leadData.converted_contact_id).maybeSingle();
        if (error) throw error;
        convertedContact = data as CrmContact | null;
      }

      return { lead: leadData as CrmLead, convertedAccount, convertedContact, relatedDeals };
    },
  });
}

export function useCrmLeadTimeline(leadId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-lead-timeline", companyId, leadId, user?.id],
    enabled: Boolean(companyId && user && leadId),
    queryFn: async (): Promise<CrmActivity[]> => {
      if (!companyId || !leadId) throw new Error("An active company and lead are required.");

      const { data: leadData, error: leadError } = await supabase.from("crm_leads").select("converted_customer_id,converted_contact_id")
        .eq("company_id", companyId).eq("id", leadId).maybeSingle();
      if (leadError) throw leadError;
      if (!leadData) throw new Error("Lead not found or unavailable.");

      const activityRequests = [
        supabase.from("crm_activities").select("*").eq("company_id", companyId).eq("lead_id", leadId)
          .order("created_at", { ascending: false }).limit(150),
      ];
      if (leadData.converted_contact_id) {
        activityRequests.push(
          supabase.from("crm_activities").select("*").eq("company_id", companyId).eq("contact_id", leadData.converted_contact_id)
            .order("created_at", { ascending: false }).limit(150),
        );
      }
      if (leadData.converted_customer_id) {
        activityRequests.push(
          supabase.from("crm_activities").select("*").eq("company_id", companyId)
            .eq("customer_id", leadData.converted_customer_id).is("contact_id", null).is("deal_id", null)
            .order("created_at", { ascending: false }).limit(150),
        );
        activityRequests.push(
          supabase.from("crm_activities").select("*").eq("company_id", companyId)
            .eq("customer_id", leadData.converted_customer_id).not("deal_id", "is", null)
            .order("created_at", { ascending: false }).limit(150),
        );
      }

      const results = await Promise.all(activityRequests);
      const failed = results.find((result) => result.error);
      if (failed?.error) throw failed.error;

      const unique = new Map<string, CrmActivity>();
      for (const result of results) {
        for (const row of result.data ?? []) unique.set(row.id, row as CrmActivity);
      }
      return [...unique.values()].sort((a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      ).slice(0, 150);
    },
  });
}

export function useCrmLeadNextAction(leadId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-lead-next-action", companyId, leadId, user?.id],
    enabled: Boolean(companyId && user && leadId),
    queryFn: async (): Promise<CrmActivity | null> => {
      if (!companyId || !leadId) throw new Error("An active company and lead are required.");
      const { data: lead, error: leadError } = await supabase.from("crm_leads")
        .select("converted_customer_id,converted_contact_id")
        .eq("company_id", companyId).eq("id", leadId).maybeSingle();
      if (leadError) throw leadError;
      if (!lead) throw new Error("Lead not found or unavailable.");

      // Keep Supabase query-builder types isolated inside functions. Storing the
      // builders themselves in one array makes TypeScript compare deeply nested
      // PostgREST generic types for each filter combination (TS2589).
      const activeCompanyId = companyId;
      const convertedContactId = lead.converted_contact_id;
      const convertedCustomerId = lead.converted_customer_id;
      const requests: Array<() => Promise<CrmActivity[]>> = [
        async () => {
          const { data, error } = await supabase.from("crm_activities").select("*")
            .eq("company_id", activeCompanyId).eq("lead_id", leadId)
            .is("completed_at", null).not("due_at", "is", null)
            .order("due_at", { ascending: true }).limit(1);
          if (error) throw error;
          return (data ?? []) as CrmActivity[];
        },
      ];
      if (convertedContactId) {
        requests.push(async () => {
          const { data, error } = await supabase.from("crm_activities").select("*")
            .eq("company_id", activeCompanyId).eq("contact_id", convertedContactId)
            .is("completed_at", null).not("due_at", "is", null)
            .order("due_at", { ascending: true }).limit(1);
          if (error) throw error;
          return (data ?? []) as CrmActivity[];
        });
      }
      if (convertedCustomerId) {
        requests.push(async () => {
          const { data, error } = await supabase.from("crm_activities").select("*")
            .eq("company_id", activeCompanyId).eq("customer_id", convertedCustomerId)
            .is("contact_id", null).is("deal_id", null).is("completed_at", null).not("due_at", "is", null)
            .order("due_at", { ascending: true }).limit(1);
          if (error) throw error;
          return (data ?? []) as CrmActivity[];
        });
        requests.push(async () => {
          const { data, error } = await supabase.from("crm_activities").select("*")
            .eq("company_id", activeCompanyId).eq("customer_id", convertedCustomerId)
            .not("deal_id", "is", null).is("completed_at", null).not("due_at", "is", null)
            .order("due_at", { ascending: true }).limit(1);
          if (error) throw error;
          return (data ?? []) as CrmActivity[];
        });
      }

      const results = await Promise.all(requests.map((request) => request()));
      return results.flat()
        .sort((a, b) => new Date(a.due_at ?? 0).getTime() - new Date(b.due_at ?? 0).getTime())[0] ?? null;
    },
  });
}

export function useCrmDealDetail(dealId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-deal-detail", companyId, dealId, user?.id],
    enabled: Boolean(companyId && user && dealId),
    queryFn: async (): Promise<CrmDealSearchRow | null> => {
      if (!companyId || !dealId) throw new Error("An active company and deal are required.");
      const { data, error } = await supabase.from("crm_deals_search").select("*")
        .eq("company_id", companyId).eq("id", dealId).maybeSingle();
      if (error) throw error;
      return data as CrmDealSearchRow | null;
    },
  });
}

export function useCrmDealTimeline(dealId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-deal-timeline", companyId, dealId, user?.id],
    enabled: Boolean(companyId && user && dealId),
    queryFn: async (): Promise<CrmDealTimelineRow[]> => {
      if (!companyId || !dealId) throw new Error("An active company and deal are required.");
      const { data, error } = await supabase.from("crm_deal_timeline").select("*")
        .eq("company_id", companyId).eq("deal_id", dealId)
        .order("occurred_at", { ascending: false }).order("event_id", { ascending: false }).limit(150);
      if (error) throw error;
      return (data ?? []) as CrmDealTimelineRow[];
    },
  });
}

export function useCrmDealNextAction(dealId: string | undefined) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-deal-next-action", companyId, dealId, user?.id],
    enabled: Boolean(companyId && user && dealId),
    queryFn: async (): Promise<CrmActivity | null> => {
      if (!companyId || !dealId) throw new Error("An active company and deal are required.");
      const { data, error } = await supabase.from("crm_activities").select("*")
        .eq("company_id", companyId).eq("deal_id", dealId)
        .is("completed_at", null).not("due_at", "is", null)
        .order("due_at", { ascending: true }).limit(1).maybeSingle();
      if (error) throw error;
      return data as CrmActivity | null;
    },
  });
}
