import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmActivitySearchRow, CrmContactSearchRow, CrmDealSearchRow, CrmLeadSearchRow, CrmLeadStatus } from "@/integrations/supabase/appSchema";
import { applyCrmFilterQuery } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { getCrmPageRange, normalizeCrmPage, normalizeCrmPageSize } from "@/lib/crm/pagination";
import type { CrmListQueryOptions } from "@/hooks/useCrm";

export interface CrmPagedQueryOptions extends CrmListQueryOptions {
  page: number;
  pageSize: number;
  enabled?: boolean;
}

export interface CrmPageResult<T> {
  rows: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

function useDebouncedCrmSearch(value: string | undefined, delay = 275) {
  const [debounced, setDebounced] = useState(value?.trim() ?? "");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value?.trim() ?? ""), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function toPageResult<T>(rows: T[] | null, count: number | null, page: number, pageSize: number): CrmPageResult<T> {
  const totalCount = count ?? rows?.length ?? 0;
  return {
    rows: rows ?? [],
    totalCount,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(totalCount / pageSize)),
  };
}

export function useCrmLeadsPage(
  options: CrmPagedQueryOptions & { status?: CrmLeadStatus | "All" },
) {
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-leads", companyId, user?.id, "server-page", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null, options.status ?? "All"],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmLeadSearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      let query = supabase.from("crm_leads_search").select("*", { count: "exact" }).eq("company_id", companyId);
      if (options.status && options.status !== "All") query = query.eq("status", options.status);
      query = applyCrmFilterQuery(query, CRM_MODULE_REGISTRY.leads, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmLeadSearchRow[], count, page, pageSize);
    },
  });
}

export function useCrmContactsPage(
  options: CrmPagedQueryOptions & { activeOnly?: boolean },
) {
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-contacts", companyId, user?.id, "server-page", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null, options.activeOnly ?? false],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmContactSearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      let query = supabase.from("crm_contacts_search").select("*", { count: "exact" }).eq("company_id", companyId);
      if (options.activeOnly) query = query.eq("is_active", true);
      query = applyCrmFilterQuery(query, CRM_MODULE_REGISTRY.contacts, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmContactSearchRow[], count, page, pageSize);
    },
  });
}

export function useCrmActivitiesPage(options: CrmPagedQueryOptions) {
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "server-page", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmActivitySearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      const base = supabase.from("crm_activities_search").select("*", { count: "exact" }).eq("company_id", companyId);
      const query = applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.activities, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmActivitySearchRow[], count, page, pageSize);
    },
  });
}

export function useCrmDealsPage(pipelineId: string | undefined, options: CrmPagedQueryOptions) {
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-deals", companyId, user?.id, "server-page", pipelineId ?? "all", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmDealSearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      let base = supabase.from("crm_deals_search").select("*", { count: "exact" }).eq("company_id", companyId);
      if (pipelineId) base = base.eq("pipeline_id", pipelineId);
      const query = applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.deals, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmDealSearchRow[], count, page, pageSize);
    },
  });
}

/**
 * Bounded Kanban stage query. The UI increases `limit` in small increments so
 * every stage can reveal more cards without loading the entire pipeline.
 */
export function useCrmDealsStage(
  pipelineId: string | undefined,
  stageId: string | undefined,
  options: CrmListQueryOptions & { limit: number },
) {
  const { companyId, user } = useAuth();
  const limit = Math.min(250, Math.max(1, Math.floor(options.limit || 25)));
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-deals", companyId, user?.id, "kanban-stage", pipelineId ?? "", stageId ?? "", limit, debouncedSearch, options.filters ?? null, options.sort ?? null],
    enabled: Boolean(companyId && user && pipelineId && stageId),
    queryFn: async (): Promise<CrmPageResult<CrmDealSearchRow>> => {
      if (!companyId || !pipelineId || !stageId) throw new Error("An active company, pipeline and stage are required.");
      let query = supabase.from("crm_deals_search").select("*", { count: "exact" })
        .eq("company_id", companyId).eq("pipeline_id", pipelineId).eq("stage_id", stageId);
      query = applyCrmFilterQuery(query, CRM_MODULE_REGISTRY.deals, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(0, limit - 1);
      if (error) throw error;
      const totalCount = count ?? data?.length ?? 0;
      return { rows: (data ?? []) as CrmDealSearchRow[], totalCount, page: 1, pageSize: limit, pageCount: 1 };
    },
  });
}
