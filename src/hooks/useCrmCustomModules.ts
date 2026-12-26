import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useDebouncedCrmSearch } from "@/hooks/useCrmPagedLists";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { parseOptions, type CrmCustomFieldType, type CrmCustomFieldValue, type CrmRecordField } from "@/lib/crm/customFields";
import { toServerFilter, UPDATED_FIELD, type CrmCustomModule, type CrmModuleRecord } from "@/lib/crm/customModules";
import type { CrmFieldDefinition, CrmFilterConfig, CrmSortConfig } from "@/lib/crm/filterEngine";

const noModules: CrmCustomModule[] = [];
const noFields: CrmRecordField[] = [];

/** Every module this person may use. `installed` is false until the phase 10 migration is applied. */
export function useCrmCustomModules() {
  const { companyId, user } = useAuth();
  const canRead = Boolean(useCrmAccess().data?.canReadCustomRecords);
  const query = useQuery({
    queryKey: ["crm-custom-modules", companyId, "workspace", user?.id],
    enabled: Boolean(companyId && user && canRead),
    staleTime: 60_000,
    queryFn: async (): Promise<{ installed: boolean; modules: CrmCustomModule[] }> => {
      const { data, error } = await supabase.from("crm_custom_modules")
        .select("id,module_key,label,singular_label,icon,position,is_hidden,description")
        .eq("company_id", companyId!).order("position").order("label");
      if (error) {
        if (error.code === "42703") return { installed: false, modules: noModules };
        throw error;
      }
      return { installed: true, modules: data ?? noModules };
    },
  });
  const modules = query.data?.modules ?? noModules;
  return { ...query, modules, visibleModules: useMemo(() => modules.filter((module) => !module.is_hidden), [modules]) };
}

export function useSaveCrmModule() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, module_key, is_hidden, ...values }: { id?: string; module_key?: string } & Partial<Pick<CrmCustomModule, "label" | "singular_label" | "icon" | "description" | "position" | "is_hidden">>) => {
      if (!companyId) throw new Error("An active company is required.");
      const table = supabase.from("crm_custom_modules");
      const { error } = id
        ? await table.update(is_hidden === undefined ? values : { ...values, is_hidden }).eq("id", id).eq("company_id", companyId)
        : await table.insert({ ...values, company_id: companyId, module_key: module_key!, label: values.label! });
      if (error) throw new Error(error.code === "23505" ? "A module with this name already exists." : error.message);
    },
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["crm-custom-modules", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["crm-settings-audit", companyId] }),
    ]),
  });
}

/** The fields this person may see in a module, in the order set in Setup. */
export function useCrmModuleFields(moduleKey: string) {
  const { companyId, user } = useAuth();
  const query = useQuery({
    // Shares its first parts with the standard lists' fields, so changing a field in Setup refreshes both.
    queryKey: ["crm-record-fields", companyId, user?.id, "module", moduleKey],
    enabled: Boolean(companyId && user && moduleKey),
    staleTime: 60_000,
    queryFn: async (): Promise<CrmRecordField[]> => {
      const { data, error } = await supabase.rpc("crm_list_custom_fields", { _company_id: companyId!, _module_key: moduleKey, _owner_id: user!.id });
      if (error) throw error;
      return (data ?? []).map((row) => ({ ...row, field_type: row.field_type as CrmCustomFieldType, options: parseOptions(row.options) }));
    },
  });
  return { ...query, fields: query.data ?? noFields };
}

export interface CrmModuleQueryOptions {
  fields: CrmFieldDefinition[];
  search?: string;
  filters: CrmFilterConfig;
  sort?: CrmSortConfig;
  page?: number;
  pageSize: number;
  group?: { key: string; value: string | null };
  /** Also count records per value of this field. */
  countBy?: string;
  enabled?: boolean;
}

type QueryResult = { total: number; rows: CrmModuleRecord[]; groups: Record<string, number> | null };

export function useCrmModuleRecords(moduleKey: string, options: CrmModuleQueryOptions) {
  const { companyId, user } = useAuth();
  const search = useDebouncedCrmSearch(options.search);
  const { fields, filters, group, countBy, pageSize, page = 1, sort = { field: UPDATED_FIELD, direction: "desc" as const } } = options;
  return useQuery({
    queryKey: ["crm-module-records", companyId, user?.id, moduleKey, search, filters, sort, page, pageSize, group ?? null, countBy ?? null],
    enabled: Boolean(companyId && user && options.enabled !== false),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_query_custom_records", {
        _company_id: companyId!,
        _module_key: moduleKey,
        _search: search || null,
        _filters: toServerFilter(filters, fields, group) as unknown as Json,
        _sort_field: sort.field,
        _sort_desc: sort.direction === "desc",
        _limit: pageSize,
        _offset: (page - 1) * pageSize,
        _count_by: countBy ?? null,
      });
      if (error) throw error;
      const result = data as unknown as QueryResult;
      return { rows: result.rows, totalCount: result.total, groups: result.groups ?? {} };
    },
  });
}

/** One record, or null when it does not exist or this person may not see it. */
export function useCrmModuleRecord(moduleKey: string, recordId: string | undefined, enabled = true) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-module-records", companyId, user?.id, moduleKey, "record", recordId],
    enabled: Boolean(companyId && user && recordId && enabled),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_query_custom_records", { _company_id: companyId!, _module_key: moduleKey, _record_id: recordId!, _limit: 1 });
      if (error) {
        // A mistyped link is "not found", not a fault.
        if (error.code === "22P02") return null;
        throw error;
      }
      return (data as unknown as QueryResult).rows[0] ?? null;
    },
  });
}

/** People this person may hand records to. */
export function useCrmModuleOwners(moduleKey: string, enabled = true) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-module-owners", companyId, user?.id, moduleKey],
    enabled: Boolean(companyId && user && enabled),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_list_custom_record_owners", { _company_id: companyId!, _module_key: moduleKey });
      if (error) throw error;
      return (data ?? []).map((row) => ({ value: row.user_id, label: row.display_name || "Team member" }));
    },
  });
}

function useModuleMutation<T, R>(run: (companyId: string, input: T) => Promise<R>) {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: T) => {
      if (!companyId) throw new Error("An active company is required.");
      return run(companyId, input);
    },
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["crm-module-records", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["crm-recycle-bin", companyId] }),
    ]),
  });
}

/** Only the values given change; the rest of the record stays as it is. */
export const useSaveCrmModuleRecord = (moduleKey: string) => useModuleMutation(async (companyId, input: { id?: string; values: Record<string, CrmCustomFieldValue | null> }) => {
  const { data, error } = await supabase.rpc("crm_save_custom_record", { _company_id: companyId, _module_key: moduleKey, _record_id: input.id ?? null, _values: input.values as Json });
  if (error) throw new Error(error.message);
  return data as unknown as string;
});

export const useAssignCrmModuleRecords = (moduleKey: string) => useModuleMutation(async (companyId, input: { ids: string[]; ownerId: string }) => {
  const { data, error } = await supabase.rpc("crm_assign_custom_records", { _company_id: companyId, _module_key: moduleKey, _record_ids: input.ids, _owner_id: input.ownerId });
  if (error) throw new Error(error.message);
  return Number(data);
});

export const useDeleteCrmModuleRecords = (moduleKey: string) => useModuleMutation(async (companyId, ids: string[]) => {
  const { data, error } = await supabase.rpc("crm_delete_custom_records", { _company_id: companyId, _module_key: moduleKey, _record_ids: ids });
  if (error) throw new Error(error.message);
  return Number(data);
});
