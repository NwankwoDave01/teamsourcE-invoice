import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmSavedViewPreference } from "@/integrations/supabase/appSchema";

const favoriteQueryKey = (companyId?: string | null, userId?: string | null) => [
  "crm-saved-view-favorites",
  companyId,
  userId,
] as const;

/** Returns saved-view IDs favourited by the signed-in user across CRM modules. */
export function useCrmSavedViewFavorites() {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: favoriteQueryKey(companyId, user?.id),
    enabled: Boolean(companyId && user),
    queryFn: async (): Promise<string[]> => {
      if (!companyId || !user) {
        throw new Error("Authentication and an active company are required.");
      }

      const { data, error } = await supabase
        .from("crm_saved_view_preferences")
        .select("saved_view_id")
        .eq("company_id", companyId)
        .eq("user_id", user.id);

      if (error) throw error;
      return ((data ?? []) as Pick<CrmSavedViewPreference, "saved_view_id">[])
        .map((row) => row.saved_view_id);
    },
  });
}

export function useSetCrmSavedViewFavorite() {
  const { companyId, user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ savedViewId, favorite }: { savedViewId: string; favorite: boolean }) => {
      if (!companyId || !user) {
        throw new Error("Authentication and an active company are required.");
      }
      if (!savedViewId) throw new Error("A saved view is required.");

      if (favorite) {
        const { error } = await supabase.from("crm_saved_view_preferences").insert({
          company_id: companyId,
          user_id: user.id,
          saved_view_id: savedViewId,
        });
        // A repeated click/retry that races an existing insert is idempotent.
        if (error && error.code !== "23505") throw error;
      } else {
        const { error } = await supabase
          .from("crm_saved_view_preferences")
          .delete()
          .eq("company_id", companyId)
          .eq("user_id", user.id)
          .eq("saved_view_id", savedViewId);
        if (error) throw error;
      }

      return { savedViewId, favorite };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: favoriteQueryKey(companyId, user?.id) });
    },
  });
}
