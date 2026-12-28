import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import type { CrmCellEdit } from "@/components/crm/CrmEditableCell";
import type { CrmFact } from "@/components/crm/CrmRecordLayout";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { CrmModuleKey } from "@/integrations/supabase/appSchema";
import type { CrmColumnDefinition, CrmModuleDefinition } from "@/lib/crm/filterEngine";
import { withCustomFields } from "@/lib/crm/filterRegistry";
import {
  customColumnKey,
  formatFieldValue,
  parseOptions,
  toFieldValue,
  type CrmCustomFieldType,
  type CrmCustomFieldValue,
  type CrmCustomFieldValues,
  type CrmFieldModule,
  type CrmRecordField,
} from "@/lib/crm/customFields";

const noFields: CrmRecordField[] = [];
const noValues = new Map<string, CrmCustomFieldValues>();

/** The database function is missing until the phase 9 migration is applied. */
const isNotInstalled = (error: { code?: string }) => error.code === "PGRST202" || error.code === "42883";

export async function loadCrmRecordFields(companyId: string, moduleKey: CrmFieldModule): Promise<{ installed: boolean; fields: CrmRecordField[] }> {
  const { data, error } = await supabase.rpc("crm_list_record_fields", { _company_id: companyId, _module_key: moduleKey });
  if (error) {
    if (isNotInstalled(error)) return { installed: false, fields: noFields };
    throw error;
  }
  return {
    installed: true,
    fields: (data ?? []).map((row) => ({ ...row, field_type: row.field_type as CrmCustomFieldType, options: parseOptions(row.options) })),
  };
}

export function useCrmRecordFields(moduleKey: CrmFieldModule, enabled = true) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-record-fields", companyId, user?.id, moduleKey],
    enabled: Boolean(companyId && user && enabled),
    staleTime: 60_000,
    queryFn: () => loadCrmRecordFields(companyId!, moduleKey),
  });
}

/** What a list can be filtered and sorted by, the company's own fields included. */
export function useCrmListDefinition(moduleKey: CrmModuleKey): CrmModuleDefinition {
  const holdsFields = moduleKey !== "activities";
  const { data } = useCrmRecordFields(holdsFields ? moduleKey : "leads", holdsFields);
  const fields = holdsFields && data ? data.fields : noFields;
  return useMemo(() => withCustomFields(moduleKey, fields), [moduleKey, fields]);
}

/** Values for up to 100 records, which is the largest list page. */
export function useCrmRecordValues(moduleKey: CrmFieldModule, recordIds: string[], enabled = true) {
  const { companyId, user } = useAuth();
  const ids = useMemo(() => [...recordIds].sort(), [recordIds]);
  return useQuery({
    queryKey: ["crm-record-values", companyId, user?.id, moduleKey, ids],
    enabled: Boolean(companyId && user && enabled && ids.length > 0),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_get_record_custom_values", { _company_id: companyId!, _module_key: moduleKey, _record_ids: ids });
      if (error) throw error;
      return new Map((data ?? []).map((row) => [row.record_id, (row.values ?? {}) as CrmCustomFieldValues]));
    },
  });
}

/** One record's fields and values together. */
export function useCrmRecordCustomFields(moduleKey: CrmFieldModule, recordId: string | undefined, enabled = true) {
  const fieldsQuery = useCrmRecordFields(moduleKey);
  const fields = fieldsQuery.data?.fields ?? noFields;
  const ids = useMemo(() => recordId ? [recordId] : [], [recordId]);
  const needsValues = enabled && fields.length > 0 && ids.length > 0;
  const valuesQuery = useCrmRecordValues(moduleKey, ids, needsValues);
  return {
    fields,
    values: (recordId && valuesQuery.data?.get(recordId)) || undefined,
    isLoading: fieldsQuery.isLoading || (needsValues && valuesQuery.isLoading),
    /** Older values may still be on screen while newer ones load. */
    isRefreshing: needsValues && valuesQuery.isFetching,
    isError: (fieldsQuery.isError && !fieldsQuery.data) || (needsValues && valuesQuery.isError && !valuesQuery.data),
    retry: () => { void (fieldsQuery.isError ? fieldsQuery.refetch() : valuesQuery.refetch()); },
  };
}

export function useSaveCrmRecordValues(moduleKey: CrmFieldModule) {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordId, values }: { recordId: string; values: Record<string, CrmCustomFieldValue | null> }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { error } = await supabase.rpc("crm_save_record_custom_values", { _company_id: companyId, _module_key: moduleKey, _record_id: recordId, _values: values as Json });
      if (error) throw new Error(error.message);
    },
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["crm-record-values", companyId] }),
      // A list filtered or sorted by this field may now look different.
      queryClient.invalidateQueries({ queryKey: [`crm-${moduleKey}`, companyId] }),
    ]),
  });
}

/** Optional list columns: what the Columns menu offers, and the text for each cell. */
export function useCrmCustomColumns(moduleKey: CrmFieldModule, recordIds: string[], visibleColumns: string[], showAll = false) {
  const fields = useCrmRecordFields(moduleKey).data?.fields ?? noFields;
  const columns = useMemo<CrmColumnDefinition[]>(() => fields.map((field) => ({ key: customColumnKey(field.field_key), label: field.label })), [fields]);
  const visible = useMemo(() => fields.filter((field) => showAll || visibleColumns.includes(customColumnKey(field.field_key))), [fields, visibleColumns, showAll]);
  const valuesQuery = useCrmRecordValues(moduleKey, recordIds, visible.length > 0);
  const values = valuesQuery.data ?? noValues;
  const saveValues = useSaveCrmRecordValues(moduleKey);
  return {
    columns,
    visible,
    cell: (recordId: string, field: CrmRecordField) => valuesQuery.isError && !valuesQuery.data
      ? "Not loaded"
      : formatFieldValue(field, values.get(recordId)?.[field.field_key]) || "—",
    /** Nothing until the values have loaded, so an unseen value is never overwritten. */
    edit: (recordId: string, field: CrmRecordField): CrmCellEdit | null => {
      if (!field.can_write || !valuesQuery.data) return null;
      const base = {
        label: field.label,
        value: String(values.get(recordId)?.[field.field_key] ?? ""),
        required: field.is_required,
        save: (value: string) => saveValues.mutateAsync({ recordId, values: { [field.field_key]: toFieldValue(field.field_type, value) } }),
      };
      if (field.field_type === "text" || field.field_type === "number" || field.field_type === "date") return { ...base, type: field.field_type };
      const options = field.field_type === "boolean" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : field.options.map((option) => ({ value: option, label: option }));
      return { ...base, type: "select", options: field.is_required ? options : [{ value: "", label: "None" }, ...options] };
    },
  };
}

/** Filled-in fields only, to keep the preview panel short. */
export function useCrmCustomFacts(moduleKey: CrmFieldModule, recordId: string): CrmFact[] {
  const { fields, values, isError } = useCrmRecordCustomFields(moduleKey, recordId);
  if (isError) return [{ label: "More details", value: "Couldn’t be loaded" }];
  return fields
    .map((field) => ({ id: field.id, label: field.label, value: formatFieldValue(field, values?.[field.field_key]) }))
    .filter((fact) => fact.value);
}

/**
 * Sets what one CRM profile may do with a field. The database lets the browser change only
 * can_read and can_write on an existing row, so a plain upsert is refused.
 */
export async function saveCrmFieldAccess(
  key: { company_id: string; module_key: string; field_key: string; profile: string },
  access: { can_read: boolean; can_write: boolean },
) {
  const table = () => supabase.from("crm_custom_field_permissions");
  const { data, error } = await table().update(access)
    .eq("company_id", key.company_id).eq("module_key", key.module_key).eq("field_key", key.field_key).eq("profile", key.profile)
    .select("profile");
  if (error) throw error;
  if (data?.length) return;
  const { error: insertError } = await table().insert({ ...key, ...access });
  if (insertError) throw insertError;
}
