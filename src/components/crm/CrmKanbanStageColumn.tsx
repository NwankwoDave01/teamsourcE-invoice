import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Trophy } from "lucide-react";
import { CountUp } from "@/components/home/CountUp";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { BoardDrag } from "@/hooks/useBoardDrag";
import { useCrmDealsStage } from "@/hooks/useCrmPagedLists";
import type { PlacedDeals } from "@/hooks/useDealPlacements";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import { canAnimate, EASE_OUT, insertAt } from "@/lib/crm/boardMotion";
import type { CrmFilterConfig, CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface CrmKanbanStageStats {
  dealCount: number;
  averageAgeDays: number | null;
  valueByCurrency: Array<{ currency: string; amount: number }>;
}

/** Slides cards to their new places whenever the order or the gap between them changes. */
function useSlidingCards() {
  const ref = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    for (const element of ref.current?.querySelectorAll<HTMLElement>("[data-slide]") ?? []) {
      const key = element.dataset.slide!;
      const top = element.offsetTop;
      const before = tops.current.get(key);
      next.set(key, top);
      // Added to any slide still running, so a quick change of mind stays smooth.
      if (before !== undefined && before !== top && canAnimate(element)) {
        element.animate([{ transform: `translateY(${before - top}px)` }, { transform: "translateY(0)" }], { duration: 260, easing: EASE_OUT, composite: "add" });
      }
    }
    tops.current = next;
  });
  return ref;
}

function StageValue({ values }: { values: CrmKanbanStageStats["valueByCurrency"] }) {
  if (values.length > 1) return <>{values.map(({ currency, amount }) => formatCurrency(amount, currency, 0)).join(" · ")}</>;
  const currency = values[0]?.currency ?? "NGN";
  return <CountUp key={currency} value={values[0]?.amount ?? 0} format={(value) => formatCurrency(Math.round(value), currency, 0)} />;
}

export function CrmKanbanStageColumn({ pipelineId, stage, color, index, search, filters, sort, stats, placed, drag, canMove, onPickUp, renderDeal }: {
  pipelineId: string;
  stage: CrmPipelineStage;
  color: string;
  index: number;
  search: string;
  filters: CrmFilterConfig;
  sort: CrmSortConfig;
  stats?: CrmKanbanStageStats;
  placed: PlacedDeals;
  drag: BoardDrag<CrmDealSearchRow> | null;
  canMove: (deal: CrmDealSearchRow) => boolean;
  onPickUp: (event: PointerEvent<HTMLElement>, deal: CrmDealSearchRow, stageId: string) => void;
  renderDeal: (deal: CrmDealSearchRow) => ReactNode;
}) {
  const [visibleLimit, setVisibleLimit] = useState(25);
  const [collapsed, setCollapsed] = useState(false);
  const [entering, setEntering] = useState(true);
  useEffect(() => setVisibleLimit(25), [pipelineId, stage.id, search, filters, sort]);
  const query = useCrmDealsStage(pipelineId, stage.id, { search, filters, sort, limit: visibleLimit });
  const loadedRows = query.data?.rows;
  const totalCount = query.data?.totalCount ?? 0;
  const pipelineCount = stats?.dealCount ?? totalCount;
  const cards = useSlidingCards();

  // Cards ease in once, when the column first fills.
  const hasLoaded = Boolean(query.data);
  useEffect(() => {
    if (!hasLoaded) return;
    const timer = window.setTimeout(() => setEntering(false), 1200);
    return () => window.clearTimeout(timer);
  }, [hasLoaded]);

  const receiving = drag !== null && drag.from !== stage.id;
  const isOver = receiving && drag.over === stage.id;
  const { deals, slot } = useMemo(() => {
    const field = CRM_MODULE_REGISTRY.deals.fields.find((item) => item.key === sort.field);
    const position = (rows: CrmDealSearchRow[], deal: CrmDealSearchRow) => insertAt(rows, deal, field?.column, sort.direction === "asc");
    const rows = (loadedRows ?? []).filter((deal) => !placed[deal.id] || placed[deal.id].to === stage.id);
    for (const { deal, to } of Object.values(placed)) {
      if (to !== stage.id || rows.some((row) => row.id === deal.id)) continue;
      rows.splice(position(rows, deal), 0, { ...deal, stage_id: to, stage_age_days: 0 });
    }
    return { deals: rows, slot: isOver ? position(rows, drag.item) : -1 };
  }, [loadedRows, placed, stage.id, sort, isOver, drag?.item]);

  const gap = <div key="gap" aria-hidden="true" className="board-gap shrink-0" style={{ height: drag?.height }} />;
  const list = deals.map((deal, position) => {
    const saving = Boolean(placed[deal.id]);
    const movable = !saving && canMove(deal);
    return (
      <div
        key={deal.id}
        data-deal-card={deal.id}
        data-slide={deal.id}
        aria-busy={saving || undefined}
        className={cn("board-card shrink-0", movable && "board-card-movable", entering && "board-card-in", saving && "board-card-saving", drag?.item.id === deal.id && "board-card-away")}
        style={entering ? { animationDelay: `${index * 70 + Math.min(position, 8) * 55}ms` } : undefined}
        onPointerDown={movable ? (event) => onPickUp(event, deal, stage.id) : undefined}
        onDragStart={(event) => event.preventDefault()}
      >
        {renderDeal(deal)}
      </div>
    );
  });
  if (slot >= 0) list.splice(slot, 0, gap);

  return (
    <section
      aria-label={`${stage.name} stage`}
      data-stage-id={stage.id}
      className={cn("board-column flex min-w-[272px] max-w-[380px] flex-1 flex-col rounded-2xl p-2", receiving && "board-column-open", isOver && "board-column-over")}
      style={{ "--stage": color, "--stage-soft": color.replace("rgb(", "rgba(").replace(")", ", 0.09)") } as CSSProperties}
    >
      <header className="board-column-head relative overflow-hidden rounded-xl px-3 pb-3 pt-2.5 text-white">
        <button type="button" className="flex w-full items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed}>
          {collapsed ? <ChevronRight aria-hidden className="h-4 w-4 shrink-0" /> : <ChevronDown aria-hidden className="h-4 w-4 shrink-0" />}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{stage.name}</span>
          {stage.is_won && <Trophy aria-hidden className="h-4 w-4 shrink-0" />}
          <span key={pipelineCount} className="board-count flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-white px-2 text-xs font-semibold tabular-nums" aria-label={`${pipelineCount} ${pipelineCount === 1 ? "deal" : "deals"}`}>{pipelineCount}</span>
        </button>
        <p className="mt-1.5 break-words text-lg font-semibold leading-tight tabular-nums"><StageValue values={stats?.valueByCurrency ?? []} /></p>
        <p className="mt-1 text-xs">
          {Number(stage.probability)}% likely
          {stats?.averageAgeDays !== null && stats?.averageAgeDays !== undefined && pipelineCount > 0 ? ` · ${stats.averageAgeDays.toFixed(1)} days here on average` : ""}
        </p>
        <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-white/25"><div className="board-likely h-full rounded-full bg-white" style={{ width: `${Number(stage.probability)}%` }} /></div>
      </header>

      {!collapsed && <>
        {query.isError && <p role="alert" className="mt-2 px-1 text-xs text-destructive">This stage couldn’t be loaded.</p>}
        <div ref={cards} className="board-cards relative -mx-1 mt-1 flex max-h-[66vh] min-h-28 flex-col gap-2 overflow-y-auto px-1 pb-1 pt-1.5">
          {query.isLoading
            ? <div role="status" aria-label={`Loading ${stage.name}`} className="space-y-2">{[0, 1].map((item) => <Skeleton key={item} className="h-28 rounded-xl bg-white/80" />)}</div>
            : list}
          {!query.isLoading && !query.isError && deals.length === 0 && slot < 0 && <p className="board-empty flex min-h-24 items-center justify-center rounded-xl p-4 text-center text-xs text-muted-foreground">{receiving ? `Drop here to move to ${stage.name}` : "No deals here yet. Drag one in."}</p>}
        </div>
        {(loadedRows?.length ?? 0) < totalCount && (
          <Button className="mt-2 w-full" size="sm" variant="outline" onClick={() => setVisibleLimit((limit) => Math.min(limit + 25, 250, totalCount))} disabled={query.isFetching || visibleLimit >= 250}>
            {query.isFetching ? "Loading…" : visibleLimit >= 250 ? "Card limit reached" : `Load more (${loadedRows?.length} of ${totalCount})`}
          </Button>
        )}
      </>}
    </section>
  );
}
