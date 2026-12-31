import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecks, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { formatDate } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";

const LISTS: Record<string, string> = {
  currencies: "Currencies",
  "invoice-types": "Invoice types",
  "payment-means": "Payment methods",
  "tax-categories": "VAT types",
  "hs-codes": "Product codes",
  "services-codes": "Service codes",
  states: "States",
  lgas: "Local governments",
  "unit-codes": "Units",
};

interface ListResult {
  type: string;
  status: string;
  count?: number;
}

/** Fetches the NRS code lists the forms use. It reads from NRS and sends no invoices. */
export function NrsListsCard({ companyId }: { companyId: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ListResult[]>([]);

  const { data: lastUpdated } = useQuery({
    queryKey: ["nrs-master-data", "last-updated"],
    queryFn: async () => {
      const { data, error } = await supabase.from("nrs_master_data").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data?.updated_at ?? null;
    },
  });

  const update = async () => {
    setBusy(true);
    setResults([]);
    try {
      const { data, error } = await supabase.functions.invoke("nrs-sync", { body: { company_id: companyId } });
      if (error) {
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(body?.error ?? "The NRS lists could not be updated. Try again.");
      }
      const rows: ListResult[] = Array.isArray(data?.results) ? data.results : [];
      if (!rows.length) throw new Error("The NRS lists could not be updated. Try again.");
      setResults(rows);
      if (rows.every((row) => row.status === "success")) toast.success("NRS lists updated");
      else toast.warning("Some NRS lists were not updated");
    } catch (e) {
      toast.error("NRS lists not updated", { description: e instanceof Error ? e.message : undefined });
    } finally {
      // Some lists may have been saved even when the call failed.
      await qc.invalidateQueries({ queryKey: ["nrs-master-data"] });
      setBusy(false);
    }
  };

  return (
    <SettingsCard icon={ListChecks} hue="cyan" title="NRS lists"
      note={`States, local governments, units and product codes. Updating never sends an invoice.${lastUpdated ? ` Last updated ${formatDate(lastUpdated)}.` : ""}`}
      action={<Button type="button" variant="outline" size="sm" onClick={update} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          {busy ? "Updating…" : "Update lists"}
        </Button>}>
      {results.length > 0 && (
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2" aria-label="NRS list results">
          {results.map((row) => (
            <li key={row.type} className="flex justify-between gap-3">
              <span>{LISTS[row.type] ?? row.type}</span>
              <span className={row.status === "success" ? "text-muted-foreground" : "text-destructive"}>
                {row.status === "success" ? `${(row.count ?? 0).toLocaleString()} loaded`
                  : row.status === "partial" ? `${(row.count ?? 0).toLocaleString()} loaded, some failed` : "Not updated"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
