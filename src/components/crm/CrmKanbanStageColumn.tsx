import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCrmDealsStage } from "@/hooks/useCrmPagedLists";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { CrmFilterConfig, CrmSortConfig } from "@/lib/crm/filterEngine";

export interface CrmKanbanStageStats {
  dealCount: number;
  averageAgeDays: number | null;
  oldestAgeDays: number | null;
  valueByCurrency: Array<{ currency: string; amount: number }>;
}

function currencyLabel(items: CrmKanbanStageStats["valueByCurrency"]) {
  if (items.length === 0) return "No deal value";
  return items.map(({ currency, amount }) => {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
    } catch {
      return `${currency} ${amount.toLocaleString()}`;
    }
  }).join(" · ");
}

export function CrmKanbanStageColumn({
  pipelineId,
  stage,
  search,
  filters,
  sort,
  renderDeal,
  onDropDeal,
  stats,
}: {
  pipelineId: string;
  stage: CrmPipelineStage;
  search: string;
  filters: CrmFilterConfig;
  sort: CrmSortConfig;
  renderDeal: (deal: CrmDealSearchRow) => ReactNode;
  onDropDeal: (dealId: string) => void;
  stats?: CrmKanbanStageStats;
}) {
  const [visibleLimit, setVisibleLimit] = useState(25);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setVisibleLimit(25), [pipelineId, stage.id, search, filters, sort]);
  const query = useCrmDealsStage(pipelineId, stage.id, { search, filters, sort, limit: visibleLimit });
  const deals = query.data?.rows ?? [];
  const totalCount = query.data?.totalCount ?? 0;
  const pipelineCount = stats?.dealCount ?? totalCount;

  return (
    <section
      aria-label={`${stage.name} stage`}
      className="w-[300px] shrink-0 rounded-lg border bg-muted/20 p-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const dealId = event.dataTransfer.getData("text/plain");
        if (dealId) onDropDeal(dealId);
      }}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <button type="button" className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed}>
          {collapsed ? <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{stage.name}</span>
            <span className="mt-1 block text-xs text-muted-foreground">{pipelineCount} {pipelineCount === 1 ? "deal" : "deals"} · {Number(stage.probability)}% probability</span>
          </span>
        </button>
        <Badge variant="outline">{pipelineCount}</Badge>
      </div>

      <div className="mb-3 space-y-1 border-b pb-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">{currencyLabel(stats?.valueByCurrency ?? [])}</p>
        <p>
          {stats?.averageAgeDays === null || stats?.averageAgeDays === undefined
            ? "Average stage age unavailable"
            : `Average ${stats.averageAgeDays.toFixed(1)} days in stage`}
          {stats?.oldestAgeDays !== null && stats?.oldestAgeDays !== undefined ? ` · Oldest ${stats.oldestAgeDays}d` : ""}
        </p>
        {!collapsed && <p>{deals.length} of {totalCount} matching cards loaded</p>}
      </div>

      {!collapsed && <>
        {query.isError && <p role="alert" className="mb-2 text-xs text-destructive">Could not load this stage.</p>}
        <div className="flex min-h-24 flex-col gap-2">
          {query.isLoading
            ? <div className="flex items-center justify-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
            : deals.map((deal) => <div key={deal.id}>{renderDeal(deal)}</div>)}
          {!query.isLoading && deals.length === 0 && <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">No matching deals. Drop a deal here to move it into this stage.</p>}
        </div>
        {deals.length < totalCount && (
          <Button className="mt-3 w-full" size="sm" variant="outline" onClick={() => setVisibleLimit((limit) => Math.min(limit + 25, 250, totalCount))} disabled={query.isFetching || visibleLimit >= 250}>
            {query.isFetching ? "Loading…" : visibleLimit >= 250 ? "Card limit reached" : `Load more (${deals.length} of ${totalCount})`}
          </Button>
        )}
      </>}
    </section>
  );
}
