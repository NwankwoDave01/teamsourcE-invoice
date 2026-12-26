import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmContact, CrmLead } from "@/integrations/supabase/appSchema";
import type { Json } from "@/integrations/supabase/types";
import type { CrmCustomFieldValues, CrmFieldModule } from "@/lib/crm/customFields";
import type { CrmMergeChoices, CrmMergeModule } from "@/lib/crm/mergeRecords";

/** Deleting, restoring or merging touches lists, boards, counts and record pages alike. */
export const refreshCrm = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.invalidateQueries({ predicate: (query) => String(query.queryKey[0]).startsWith("crm-") });

export function useDeleteCrmRecords(moduleKey: CrmFieldModule) {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.rpc("crm_delete_records", { _company_id: companyId, _module_key: moduleKey, _record_ids: ids });
      if (error) throw new Error(error.message);
      return Number(data);
    },
    onSuccess: () => refreshCrm(queryClient),
  });
}

export interface CrmDuplicateGroup { reasons: string[]; ids: string[]; size: number }

/** Possible duplicates, strongest matches first. Only a CRM administrator may ask for them. */
export function useCrmDuplicates(moduleKey: CrmMergeModule, enabled: boolean) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-duplicates", companyId, user?.id, moduleKey],
    enabled: Boolean(companyId && user && enabled),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_find_duplicate_records", { _company_id: companyId!, _module_key: moduleKey });
      if (error) throw new Error(error.message);
      return data as unknown as { total: number; groups: CrmDuplicateGroup[] };
    },
  });
}

export type CrmMergeRecord = (CrmLead | CrmContact) & { account_name?: string | null; values: CrmCustomFieldValues };

/** The records of one screen of duplicates, or of one merge, with the company's own fields. */
export function useCrmMergeRecords(moduleKey: CrmMergeModule, ids: string[]) {
  const { companyId, user } = useAuth();
  const wanted = [...new Set(ids)].sort();
  return useQuery({
    queryKey: ["crm-merge-records", companyId, user?.id, moduleKey, wanted],
    enabled: Boolean(companyId && user && wanted.length > 0),
    queryFn: async () => {
      const [records, values] = await Promise.all([
        moduleKey === "leads"
          ? supabase.from("crm_leads").select("*").eq("company_id", companyId!).in("id", wanted)
          : supabase.from("crm_contacts_search").select("*").eq("company_id", companyId!).in("id", wanted),
        supabase.rpc("crm_get_record_custom_values", { _company_id: companyId!, _module_key: moduleKey, _record_ids: wanted }),
      ]);
      if (records.error) throw records.error;
      if (values.error) throw values.error;
      const own = new Map((values.data ?? []).map((row) => [row.record_id, (row.values ?? {}) as CrmCustomFieldValues]));
      return new Map((records.data as Array<CrmLead | CrmContact>).map((record): [string, CrmMergeRecord] => [record.id, { ...record, values: own.get(record.id) ?? {} }]));
    },
  });
}

export function useMergeCrmRecords(moduleKey: CrmMergeModule) {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { keepId: string; mergeIds: string[]; choices: CrmMergeChoices }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.rpc("crm_merge_records", {
        _company_id: companyId, _module_key: moduleKey, _keep_id: input.keepId, _merge_ids: input.mergeIds, _choices: input.choices as Json,
      });
      if (error) throw new Error(error.message);
      return Number(data);
    },
    onSuccess: () => refreshCrm(queryClient),
  });
}
