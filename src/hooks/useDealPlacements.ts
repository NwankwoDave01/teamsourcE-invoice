import { useCallback, useRef, useState } from "react";
import type { CrmDealSearchRow } from "@/integrations/supabase/appSchema";
import { liftCard } from "@/lib/crm/boardMotion";

/** A deal shown in its new stage while the change is being confirmed or saved. */
export interface PlacedDeal { deal: CrmDealSearchRow; to: string }
export type PlacedDeals = Readonly<Record<string, PlacedDeal>>;
export type CardFlights = Map<string, { copy: HTMLElement; stageId: string }>;

/** Which deals the board shows ahead of the saved data, and the cards in the air between stages. */
export function useDealPlacements() {
  const [placed, setPlaced] = useState<PlacedDeals>({});
  const flights = useRef<CardFlights>(new Map());

  // A card moved from its menu, or sent back, is lifted from where it is now. A dragged one is already in the air.
  const liftTo = useCallback((dealId: string, stageId: string) => {
    if (flights.current.has(dealId)) return;
    const card = document.querySelector<HTMLElement>(`[data-deal-card="${dealId}"]`);
    if (card) flights.current.set(dealId, { copy: liftCard(card), stageId });
  }, []);
  const place = useCallback((deal: CrmDealSearchRow, to: string) => {
    liftTo(deal.id, to);
    setPlaced((current) => ({ ...current, [deal.id]: { deal, to } }));
  }, [liftTo]);
  /** The saved data has caught up, so the deal is already where it is shown. */
  const settle = useCallback((dealId: string) => {
    setPlaced((current) => {
      if (!(dealId in current)) return current;
      const { [dealId]: _done, ...rest } = current;
      return rest;
    });
  }, []);
  /** The move was cancelled or refused. */
  const putBack = useCallback((deal: CrmDealSearchRow) => {
    liftTo(deal.id, deal.stage_id);
    settle(deal.id);
  }, [liftTo, settle]);

  return { placed, flights, place, settle, putBack };
}
