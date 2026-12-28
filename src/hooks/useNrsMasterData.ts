import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface NRSResource {
  code: string;
  label: string;
  metadata?: Record<string, unknown> | null;
}

// The database returns at most 1,000 rows at a time; NRS lists over 5,000 product codes.
const PAGE = 1000;

export function useNrsMasterData(resourceType: string) {
  return useQuery<NRSResource[]>({
    queryKey: ["nrs-master-data", resourceType],
    queryFn: async () => {
      const rows: NRSResource[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("nrs_master_data")
          .select("code, label, metadata")
          .eq("resource_type", resourceType)
          .order("label")
          .order("code")
          .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data ?? []).map((item) => ({
          code: item.code,
          label: item.label,
          metadata: item.metadata as Record<string, unknown> | null,
        })));
        if ((data ?? []).length < PAGE) return rows;
      }
    },
    staleTime: 1000 * 60 * 60 * 24, // Cache for 24 hours
  });
}
