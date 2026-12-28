import { useLayoutEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from "react";
import { CrmKanbanStageColumn, type CrmKanbanStageStats } from "@/components/crm/CrmKanbanStageColumn";
import { useBoardDrag } from "@/hooks/useBoardDrag";
import type { CardFlights, PlacedDeals } from "@/hooks/useDealPlacements";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import { landCard, stageColor, statsWithPlaced } from "@/lib/crm/boardMotion";
import type { CrmFilterConfig, CrmSortConfig } from "@/lib/crm/filterEngine";

export function CrmDealsBoard({ pipelineId, stages, search, filters, sort, stats, placed, flights, canMove, renderDeal, onMove }: {
  pipelineId: string;
  stages: CrmPipelineStage[];
  search: string;
  filters: CrmFilterConfig;
  sort: CrmSortConfig;
  stats: ReadonlyMap<string, CrmKanbanStageStats>;
  placed: PlacedDeals;
  flights: MutableRefObject<CardFlights>;
  canMove: (deal: CrmDealSearchRow) => boolean;
  renderDeal: (deal: CrmDealSearchRow) => ReactNode;
  /** Returns false when the move cannot start, so the card goes back. */
  onMove: (deal: CrmDealSearchRow, stageId: string) => boolean;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const findCard = (id: string) => boardRef.current?.querySelector<HTMLElement>(`[data-deal-card="${id}"]`) ?? null;
  const findColumn = (id: string) => boardRef.current?.querySelector<HTMLElement>(`[data-stage-id="${id}"]`) ?? null;

  const { drag, start } = useBoardDrag<CrmDealSearchRow>({
    boardRef,
    onRelease: (deal, from, to, copy) => {
      if (to) {
        flights.current.set(deal.id, { copy, stageId: to });
        if (onMove(deal, to)) return;
        flights.current.delete(deal.id);
      }
      landCard(copy, findCard(deal.id), findColumn(from));
    },
  });

  useLayoutEffect(() => {
    for (const [id, { copy, stageId }] of flights.current) landCard(copy, findCard(id), findColumn(stageId));
    flights.current.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a card lands when a placement changes, and only then
  }, [placed]);

  // While a deal is on its way the last loaded totals are kept, so it is never counted twice.
  const loaded = useRef(stats);
  if (Object.keys(placed).length === 0) loaded.current = stats;
  const base = loaded.current;
  const shownStats = useMemo(() => statsWithPlaced(base, placed), [base, placed]);

  return (
    <div ref={boardRef} className="relative flex items-start gap-3 overflow-x-auto pb-4 pt-1">
      {stages.map((stage, index) => (
        <CrmKanbanStageColumn
          key={stage.id}
          pipelineId={pipelineId}
          stage={stage}
          color={stageColor(stage, stages)}
          index={index}
          search={search}
          filters={filters}
          sort={sort}
          stats={shownStats.get(stage.id)}
          placed={placed}
          drag={drag}
          canMove={canMove}
          onPickUp={start}
          renderDeal={renderDeal}
        />
      ))}
    </div>
  );
}
