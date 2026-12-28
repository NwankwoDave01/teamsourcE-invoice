import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
    <Card className="space-y-3 border-border bg-card/40 p-5 shadow-elegant-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold">NRS lists</h4>
          <p className="mt-1 text-xs text-muted-foreground">
            States, local governments, units and codes used in your forms. Updating reads them from NRS. No invoice is sent.
            {lastUpdated && ` Last updated ${formatDate(lastUpdated)}.`}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={update} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          {busy ? "Updating…" : "Update NRS lists"}
        </Button>
      </div>
      {results.length > 0 && (
        <ul className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2" aria-label="NRS list results">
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
    </Card>
  );
}
