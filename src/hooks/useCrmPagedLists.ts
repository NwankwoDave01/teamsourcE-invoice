import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmAccountSearchRow, CrmActivitySearchRow, CrmContactSearchRow, CrmDealSearchRow, CrmLeadSearchRow, CrmLeadStatus } from "@/integrations/supabase/appSchema";
import { applyCrmFilterQuery, type CrmFilterConfig } from "@/lib/crm/filterEngine";
import { useCrmListDefinition } from "@/hooks/useCrmCustomFields";
import { ACCOUNT_LIST } from "@/lib/crm/accounts";
import { CRM_MODULE_REGISTRY, usesCustomFields } from "@/lib/crm/filterRegistry";
import { getCrmPageRange, normalizeCrmPage, normalizeCrmPageSize } from "@/lib/crm/pagination";
import type { CrmListQueryOptions } from "@/hooks/useCrm";

export interface CrmPagedQueryOptions extends CrmListQueryOptions {
  page: number;
  pageSize: number;
  enabled?: boolean;
  /** One board column: only records with this value, or with none when it is null. */
  group?: { column: string; value: string | null };
}

function inGroup<T>(query: T, group: { column: string; value: string | null } | undefined): T {
  if (!group) return query;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each list has its own query type
  const q = query as any;
  return group.value === null ? q.is(group.column, null) : q.eq(group.column, group.value);
}

export interface CrmPageResult<T> {
  rows: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function useDebouncedCrmSearch(value: string | undefined, delay = 275) {
  const [debounced, setDebounced] = useState(value?.trim() ?? "");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value?.trim() ?? ""), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** The same list, with the company's own fields beside it only when a filter or the order needs them. */
export function crmListSource<T extends "crm_leads_search" | "crm_contacts_search" | "crm_deals_search" | "crm_accounts_search">(view: T, options: Pick<CrmListQueryOptions, "filters" | "sort">): T {
  return (usesCustomFields(options.filters, options.sort) ? `${view}_custom` : view) as T;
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
  const definition = useCrmListDefinition("leads");
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-leads", companyId, user?.id, "server-page", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null, options.status ?? "All", options.group ?? null],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmLeadSearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      let query = supabase.from(crmListSource("crm_leads_search", options)).select("*", { count: "exact" }).eq("company_id", companyId);
      if (options.status && options.status !== "All") query = query.eq("status", options.status);
      query = applyCrmFilterQuery(inGroup(query, options.group), definition, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmLeadSearchRow[], count, page, pageSize);
    },
  });
}

export function useCrmContactsPage(
  options: CrmPagedQueryOptions & { activeOnly?: boolean },
) {
  const definition = useCrmListDefinition("contacts");
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-contacts", companyId, user?.id, "server-page", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null, options.activeOnly ?? false, options.group ?? null],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmContactSearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      let query = supabase.from(crmListSource("crm_contacts_search", options)).select("*", { count: "exact" }).eq("company_id", companyId);
      if (options.activeOnly) query = query.eq("is_active", true);
      query = applyCrmFilterQuery(inGroup(query, options.group), definition, { ...options, search: debouncedSearch });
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

const CALENDAR_LIMIT = 500;

/** Every activity due in a stretch of days, with the same search and filters as the list. */
export function useCrmActivityCalendar(options: CrmListQueryOptions & { from: string; to: string; assignedTo?: string }) {
  const { companyId, user } = useAuth();
  const { from, to, assignedTo } = options;
  const debouncedSearch = useDebouncedCrmSearch(options.search);
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "calendar", from, to, assignedTo ?? null, debouncedSearch, options.filters ?? null],
    enabled: Boolean(companyId && user),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let base = supabase.from("crm_activities_search").select("*", { count: "exact" }).eq("company_id", companyId!).gte("due_at", from).lte("due_at", to);
      if (assignedTo) base = base.eq("assigned_user_id", assignedTo);
      const { data, count, error } = await applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.activities, { filters: options.filters, sort: { field: "due_at", direction: "asc" }, search: debouncedSearch }).limit(CALENDAR_LIMIT);
      if (error) throw error;
      const rows = (data ?? []) as CrmActivitySearchRow[];
      return { rows, totalCount: count ?? rows.length };
    },
  });
}

export function useCrmDealsPage(pipelineId: string | undefined, options: CrmPagedQueryOptions) {
  const definition = useCrmListDefinition("deals");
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
      let base = supabase.from(crmListSource("crm_deals_search", options)).select("*", { count: "exact" }).eq("company_id", companyId);
      if (pipelineId) base = base.eq("pipeline_id", pipelineId);
      const query = applyCrmFilterQuery(base, definition, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmDealSearchRow[], count, page, pageSize);
    },
  });
}

export function useCrmAccountsPage(options: CrmPagedQueryOptions) {
  const { companyId, user } = useAuth();
  const page = normalizeCrmPage(options.page);
  const pageSize = normalizeCrmPageSize(options.pageSize);
  const range = getCrmPageRange(page, pageSize);
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-accounts", companyId, user?.id, "server-page", page, pageSize, debouncedSearch, options.filters ?? null, options.sort ?? null, options.group ?? null],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async (): Promise<CrmPageResult<CrmAccountSearchRow>> => {
      if (!companyId) throw new Error("An active company is required.");
      const base = supabase.from("crm_accounts_search").select("*", { count: "exact" }).eq("company_id", companyId);
      const query = applyCrmFilterQuery(inGroup(base, options.group), ACCOUNT_LIST, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(range.from, range.to);
      if (error) throw error;
      return toPageResult((data ?? []) as CrmAccountSearchRow[], count, page, pageSize);
    },
  });
}

/** How many accounts sit in each ready-made view. */
export function useCrmAccountViewCounts(views: Array<{ id: string; filters: CrmFilterConfig }>) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-accounts", companyId, user?.id, "view-counts", views],
    enabled: Boolean(companyId && user),
    queryFn: async () => Object.fromEntries(await Promise.all(views.map(async ({ id, filters }): Promise<[string, number]> => {
      const { count, error } = await applyCrmFilterQuery(supabase.from("crm_accounts_search").select("id", { count: "exact", head: true }).eq("company_id", companyId!), ACCOUNT_LIST, { filters });
      if (error) throw error;
      return [id, count ?? 0];
    }))),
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
  const definition = useCrmListDefinition("deals");
  const { companyId, user } = useAuth();
  const limit = Math.min(250, Math.max(1, Math.floor(options.limit || 25)));
  const debouncedSearch = useDebouncedCrmSearch(options.search);

  return useQuery({
    queryKey: ["crm-deals", companyId, user?.id, "kanban-stage", pipelineId ?? "", stageId ?? "", limit, debouncedSearch, options.filters ?? null, options.sort ?? null],
    enabled: Boolean(companyId && user && pipelineId && stageId),
    queryFn: async (): Promise<CrmPageResult<CrmDealSearchRow>> => {
      if (!companyId || !pipelineId || !stageId) throw new Error("An active company, pipeline and stage are required.");
      let query = supabase.from(crmListSource("crm_deals_search", options)).select("*", { count: "exact" })
        .eq("company_id", companyId).eq("pipeline_id", pipelineId).eq("stage_id", stageId);
      query = applyCrmFilterQuery(query, definition, { ...options, search: debouncedSearch });
      const { data, count, error } = await query.range(0, limit - 1);
      if (error) throw error;
      const totalCount = count ?? data?.length ?? 0;
      return { rows: (data ?? []) as CrmDealSearchRow[], totalCount, page: 1, pageSize: limit, pageCount: 1 };
    },
  });
}

const GROUP_SOURCES = {
  leads: { table: "crm_leads_search", queryKey: "crm-leads" },
  contacts: { table: "crm_contacts_search", queryKey: "crm-contacts" },
  deals: { table: "crm_deals_search", queryKey: "crm-deals" },
  accounts: { table: "crm_accounts_search", queryKey: "crm-accounts" },
} as const;

/** How many records fall in each group, with the same search and filters as the list. Counts only; no records are loaded. */
export function useCrmGroupCounts(moduleKey: keyof typeof GROUP_SOURCES, options: CrmListQueryOptions & {
  column: string;
  values: Array<string | null>;
  /** Fixed conditions that sit outside the filters, such as the pipeline. */
  where?: Record<string, string | boolean>;
  enabled: boolean;
}) {
  const { companyId, user } = useAuth();
  const debouncedSearch = useDebouncedCrmSearch(options.search);
  const source = GROUP_SOURCES[moduleKey];
  const moduleDefinition = useCrmListDefinition(moduleKey === "accounts" ? "activities" : moduleKey);
  const definition = moduleKey === "accounts" ? ACCOUNT_LIST : moduleDefinition;
  return useQuery({
    queryKey: [source.queryKey, companyId, user?.id, "group-counts", options.column, options.values, options.where ?? null, debouncedSearch, options.filters ?? null],
    enabled: Boolean(companyId && user && options.enabled),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const count = async (group?: { column: string; value: string | null }) => {
        let query = supabase.from(crmListSource(source.table, { filters: options.filters })).select("id", { count: "exact", head: true }).eq("company_id", companyId);
        for (const [column, value] of Object.entries(options.where ?? {})) query = query.eq(column as "company_id", value as string);
        const result = await applyCrmFilterQuery(inGroup(query, group), definition, { filters: options.filters, search: debouncedSearch });
        if (result.error) throw result.error;
        return result.count ?? 0;
      };
      const [total, ...counts] = await Promise.all([count(), ...options.values.map((value) => count({ column: options.column, value }))]);
      return { total, counts: Object.fromEntries(options.values.map((value, index) => [value ?? "", counts[index]])) };
    },
  });
}
