import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmListDefinition } from "@/hooks/useCrmCustomFields";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { supabase } from "@/integrations/supabase/client";
import type { AppDatabase, CrmModuleKey, CrmSavedView, CrmSavedViewVisibility } from "@/integrations/supabase/appSchema";
import type { Json } from "@/integrations/supabase/types";
import {
  createEmptyFilterConfig,
  parseSavedFilterConfig,
  validateFilterConfig,
  type CrmFilterConfig,
  type CrmModuleDefinition,
  type CrmSortConfig,
} from "@/lib/crm/filterEngine";
import {
  CRM_MODULE_REGISTRY,
  sanitizeColumnsForModule,
  sanitizeSortForModule,
} from "@/lib/crm/filterRegistry";

export interface ParsedCrmSavedView {
  id: string;
  company_id: string;
  module_key: CrmModuleKey;
  name: string;
  visibility: CrmSavedViewVisibility;
  filters: CrmFilterConfig;
  columns: string[];
  sort: CrmSortConfig;
  is_default: boolean;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  hasInvalidFilters: boolean;
}

export function hydrateSavedView(row: CrmSavedView, def: CrmModuleDefinition = CRM_MODULE_REGISTRY[row.module_key]): ParsedCrmSavedView {
  const parsedFilters = parseSavedFilterConfig(row.filters, def.fields);
  return {
    ...row,
    filters: parsedFilters ?? createEmptyFilterConfig(),
    columns: sanitizeColumnsForModule(row.module_key, row.columns),
    sort: sanitizeSortForModule(row.module_key, row.sort, def),
    hasInvalidFilters: parsedFilters === null,
  };
}

export function useCrmSavedViews(moduleKey: CrmModuleKey) {
  const { companyId, user } = useAuth();
  const definition = useCrmListDefinition(moduleKey);
  const select = useCallback((rows: CrmSavedView[]) => rows.map((row) => hydrateSavedView(row, definition)), [definition]);
  return useQuery({
    queryKey: ["crm-saved-views", companyId, user?.id, moduleKey],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_saved_views")
        .select("*")
        .eq("company_id", companyId)
        .eq("module_key", moduleKey)
        .order("visibility", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as CrmSavedView[];
    },
    select,
  });
}

export interface CreateCrmSavedViewInput {
  moduleKey: CrmModuleKey;
  name: string;
  visibility: CrmSavedViewVisibility;
  filters: CrmFilterConfig;
  columns: string[];
  sort: CrmSortConfig;
}

export function useCreateCrmSavedView(definition: CrmModuleDefinition) {
  const { companyId, user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const queryClient = useQueryClient();
  const canManageSharedViews = Boolean(crmAccess.data?.canManageSharedViews) || roles.includes("company_admin");

  return useMutation({
    mutationFn: async (input: CreateCrmSavedViewInput) => {
      if (!companyId || !user) throw new Error("Authentication and active company are required.");
      const trimmed = input.name.trim();
      if (!trimmed || trimmed.length > 80) {
        throw new Error("View name must be between 1 and 80 characters.");
      }
      if (input.visibility === "shared" && !canManageSharedViews) {
        throw new Error("Only company or CRM administrators can create shared views.");
      }
      const check = validateFilterConfig(input.filters, definition.fields);
      if (check.valid === false) {
        throw new Error(check.errors[0] ?? "Invalid filter configuration.");
      }

      const safeColumns = sanitizeColumnsForModule(input.moduleKey, input.columns);
      const safeSort = sanitizeSortForModule(input.moduleKey, input.sort, definition);

      const { data, error } = await supabase
        .from("crm_saved_views")
        .insert({
          company_id: companyId,
          module_key: input.moduleKey,
          name: trimmed,
          visibility: input.visibility,
          filters: input.filters as unknown as Json,
          columns: safeColumns as unknown as Json,
          sort: safeSort as unknown as Json,
          is_default: false,
          created_by: user.id,
          updated_by: user.id,
        })
        .select("*")
        .single();
      if (error) throw error;
      return hydrateSavedView(data as CrmSavedView, definition);
    },
    onSuccess: (_view, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-saved-views", companyId, user?.id, variables.moduleKey] });
    },
  });
}

export interface UpdateCrmSavedViewInput {
  id: string;
  moduleKey: CrmModuleKey;
  name?: string;
  visibility?: CrmSavedViewVisibility;
  filters?: CrmFilterConfig;
  columns?: string[];
  sort?: CrmSortConfig;
}

export function useUpdateCrmSavedView(definition: CrmModuleDefinition) {
  const { companyId, user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const queryClient = useQueryClient();
  const canManageSharedViews = Boolean(crmAccess.data?.canManageSharedViews) || roles.includes("company_admin");

  return useMutation({
    mutationFn: async (input: UpdateCrmSavedViewInput) => {
      if (!companyId || !user) throw new Error("Authentication and active company are required.");
      const patch: AppDatabase["public"]["Tables"]["crm_saved_views"]["Update"] = { updated_by: user.id };

      if (input.name !== undefined) {
        const trimmed = input.name.trim();
        if (!trimmed || trimmed.length > 80) {
          throw new Error("View name must be between 1 and 80 characters.");
        }
        patch.name = trimmed;
      }
      if (input.visibility !== undefined) {
        if (input.visibility === "shared" && !canManageSharedViews) {
          throw new Error("Only company or CRM administrators can manage shared views.");
        }
        patch.visibility = input.visibility;
      }
      if (input.filters !== undefined) {
        const check = validateFilterConfig(input.filters, definition.fields);
        if (check.valid === false) {
          throw new Error(check.errors[0] ?? "Invalid filter configuration.");
        }
        patch.filters = input.filters as unknown as Json;
      }
      if (input.columns !== undefined) {
        patch.columns = sanitizeColumnsForModule(input.moduleKey, input.columns) as unknown as Json;
      }
      if (input.sort !== undefined) {
        patch.sort = sanitizeSortForModule(input.moduleKey, input.sort, definition) as unknown as Json;
      }

      const { data, error } = await supabase
        .from("crm_saved_views")
        .update(patch)
        .eq("id", input.id)
        .eq("company_id", companyId)
        .select("*")
        .single();
      if (error) throw error;
      return hydrateSavedView(data as CrmSavedView, definition);
    },
    onSuccess: (_view, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-saved-views", companyId, user?.id, variables.moduleKey] });
    },
  });
}

export function useDeleteCrmSavedView() {
  const { companyId, user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string; moduleKey: CrmModuleKey }) => {
      if (!companyId || !user) throw new Error("Authentication and active company are required.");
      const { error } = await supabase
        .from("crm_saved_views")
        .delete()
        .eq("id", id)
        .eq("company_id", companyId);
      if (error) throw error;
    },
    onSuccess: (_res, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-saved-views", companyId, user?.id, variables.moduleKey] });
    },
  });
}
