import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCrmDealsStage } from "@/hooks/useCrmPagedLists";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";

export function CrmKanbanStageColumn({
  pipelineId,
  stage,
  search,
  filters,
  sort,
  renderDeal,
  onDropDeal,
}: {
  pipelineId: string;
  stage: CrmPipelineStage;
  search: string;
  filters: import("@/lib/crm/filterEngine").CrmFilterConfig;
  sort: import("@/lib/crm/filterEngine").CrmSortConfig;
  renderDeal: (deal: CrmDealSearchRow) => ReactNode;
  onDropDeal: (dealId: string) => void;
}) {
  const [visibleLimit, setVisibleLimit] = useState(25);
  useEffect(() => setVisibleLimit(25), [pipelineId, stage.id, search, filters, sort]);
  const query = useCrmDealsStage(pipelineId, stage.id, { search, filters, sort, limit: visibleLimit });
  const deals = query.data?.rows ?? [];
  const totalCount = query.data?.totalCount ?? 0;

  return (
    <section
      aria-label={`${stage.name} stage`}
      className="w-[290px] shrink-0 rounded-lg border bg-muted/20 p-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const dealId = event.dataTransfer.getData("text/plain");
        if (dealId) onDropDeal(dealId);
      }}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{stage.name}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{deals.length} of {totalCount} deals loaded</p>
        </div>
        <Badge variant="outline">{Number(stage.probability)}%</Badge>
      </div>
      {query.isError && <p role="alert" className="mb-2 text-xs text-destructive">Could not load this stage.</p>}
      <div className="flex min-h-24 flex-col gap-2">
        {query.isLoading ? <div className="flex items-center justify-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
          : deals.map((deal) => <div key={deal.id}>{renderDeal(deal)}</div>)}
        {!query.isLoading && deals.length === 0 && <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">Drop a deal here</p>}
      </div>
      {deals.length < totalCount && (
        <Button className="mt-3 w-full" size="sm" variant="outline" onClick={() => setVisibleLimit((limit) => Math.min(limit + 25, totalCount))} disabled={query.isFetching}>
          {query.isFetching ? "Loading…" : `Load more (${deals.length} of ${totalCount})`}
        </Button>
      )}
    </section>
  );
}
