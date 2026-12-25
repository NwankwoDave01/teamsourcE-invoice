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
      className="flex w-[272px] shrink-0 flex-col rounded-lg border bg-muted/30 p-2"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const dealId = event.dataTransfer.getData("text/plain");
        if (dealId) onDropDeal(dealId);
      }}
    >
      <div className="px-1 pb-2">
        <button type="button" className="flex w-full items-center gap-1.5 text-left" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed}>
          {collapsed ? <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{stage.name}</span>
          <Badge variant="outline" className="shrink-0 bg-background tabular-nums" aria-label={`${pipelineCount} ${pipelineCount === 1 ? "deal" : "deals"}`}>{pipelineCount}</Badge>
        </button>
        <p className="mt-1 break-words text-xs font-medium tabular-nums">{currencyLabel(stats?.valueByCurrency ?? [])}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {Number(stage.probability)}% likely
          {stats?.averageAgeDays !== null && stats?.averageAgeDays !== undefined && pipelineCount > 0 ? ` · ${stats.averageAgeDays.toFixed(1)} days here on average` : ""}
        </p>
      </div>

      {!collapsed && <>
        {query.isError && <p role="alert" className="mb-2 px-1 text-xs text-destructive">This stage couldn’t be loaded.</p>}
        <div className="relative flex max-h-[70vh] min-h-24 flex-col gap-2 overflow-y-auto">
          {query.isLoading
            ? <div className="flex items-center justify-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
            : deals.map((deal) => <div key={deal.id}>{renderDeal(deal)}</div>)}
          {!query.isLoading && deals.length === 0 && <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">No deals here. Drop one to move it to this stage.</p>}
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
