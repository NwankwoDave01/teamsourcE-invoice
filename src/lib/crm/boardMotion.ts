import type { CrmKanbanStageStats } from "@/components/crm/CrmKanbanStageColumn";
import type { PlacedDeals } from "@/hooks/useDealPlacements";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import { prefersReducedMotion } from "@/lib/motion";

export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
const EASE_SPRING = "cubic-bezier(0.34, 1.4, 0.5, 1)";

export const canAnimate = (element: Element) => typeof element.animate === "function" && !prefersReducedMotion();

const START = [10, 126, 164];
const MIDDLE = [10, 110, 212];
const END = [11, 71, 221];

/** Open stages deepen from teal to the brand blue as a deal gets closer; won is green and lost is red. White text is readable on all of them. */
export function stageColor(stage: Pick<CrmPipelineStage, "id" | "is_won" | "is_lost">, stages: Array<Pick<CrmPipelineStage, "id" | "is_won" | "is_lost">>): string {
  if (stage.is_won) return "rgb(17, 122, 70)";
  if (stage.is_lost) return "rgb(190, 52, 62)";
  const open = stages.filter((item) => !item.is_won && !item.is_lost);
  return boardColor(open.findIndex((item) => item.id === stage.id), open.length);
}

/** One step on the way from teal to the brand blue. */
export function boardColor(index: number, count: number): string {
  const position = count < 2 ? 0.5 : index / (count - 1);
  const [from, to, share] = position < 0.5 ? [START, MIDDLE, position * 2] : [MIDDLE, END, position * 2 - 1];
  return `rgb(${from.map((value, index) => Math.round(value + (to[index] - value) * share)).join(", ")})`;
}

/** Where a deal belongs in a column, using the order the list is in. The next load has the final say. */
export function insertAt(rows: readonly CrmDealSearchRow[], deal: CrmDealSearchRow, column: string | undefined, ascending: boolean): number {
  const valueOf = (row: CrmDealSearchRow) => (column ? (row as unknown as Record<string, unknown>)[column] : undefined);
  const value = valueOf(deal);
  if (value === undefined) return 0;
  if (value === null) return rows.length;
  const index = rows.findIndex((row) => {
    const other = valueOf(row);
    if (other === null || other === undefined) return true;
    const order = typeof value === "number" && typeof other === "number" ? value - other : String(value).localeCompare(String(other));
    return ascending ? order < 0 : order > 0;
  });
  return index === -1 ? rows.length : index;
}

/** A copy of a card that floats above the whole page, so no column can cut it off. */
export function liftCard(card: HTMLElement): HTMLElement {
  const rect = card.getBoundingClientRect();
  const copy = card.cloneNode(true) as HTMLElement;
  const colors = getComputedStyle(card);
  for (const name of ["--stage", "--stage-soft"]) copy.style.setProperty(name, colors.getPropertyValue(name));
  copy.removeAttribute("data-deal-card");
  copy.removeAttribute("data-board-card");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.classList.add("board-lifted");
  Object.assign(copy.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  document.body.appendChild(copy);
  return copy;
}

/** Flies a lifted card to where the real one now is, then hands over to it. */
export function landCard(copy: HTMLElement, target: HTMLElement | null, fallback: HTMLElement | null) {
  const home = target ?? fallback;
  if (!home || !canAnimate(copy)) {
    copy.remove();
    return;
  }
  const scroller = target?.parentElement;
  if (target && scroller) {
    const above = target.offsetTop - scroller.scrollTop;
    const below = above + target.offsetHeight - scroller.clientHeight;
    if (above < 0) scroller.scrollTop += above;
    else if (below > 0) scroller.scrollTop += below;
  }
  const to = home.getBoundingClientRect();
  const x = to.left - Number.parseFloat(copy.style.left);
  const y = to.top - Number.parseFloat(copy.style.top);
  if (target) target.style.visibility = "hidden";
  const flight = copy.animate(
    [{ transform: getComputedStyle(copy).transform }, target ? { transform: `translate(${x}px, ${y}px)` } : { transform: `translate(${x}px, ${y}px) scale(0.6)`, opacity: 0 }],
    { duration: 380, easing: target ? EASE_SPRING : EASE_OUT, fill: "forwards" },
  );
  const done = () => {
    copy.remove();
    if (target) target.style.visibility = "";
  };
  flight.onfinish = done;
  flight.oncancel = done;
}

const CONFETTI = ["#0b57f0", "#08a4fb", "#22b573", "#ffc940", "#ffffff"];

/** A short burst over the stage where a deal was won. */
export function celebrate(column: Element | null) {
  if (!column || !canAnimate(column)) return;
  const { left, top, width } = column.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.className = "board-confetti";
  document.body.appendChild(layer);
  const flights = Array.from({ length: 44 }, (_, index) => {
    const piece = document.createElement("i");
    piece.style.left = `${left + width / 2}px`;
    piece.style.top = `${top + 50}px`;
    piece.style.background = CONFETTI[index % CONFETTI.length];
    if (index % 3 === 0) piece.style.borderRadius = "50%";
    layer.appendChild(piece);
    const angle = Math.PI * (1.05 + Math.random() * 0.9);
    const reach = 110 + Math.random() * 190;
    const x = Math.cos(angle) * reach;
    const y = Math.sin(angle) * reach * 0.75;
    const turn = (Math.random() - 0.5) * 900;
    return piece.animate([
      { transform: "translate(0, 0) scale(0.4)", opacity: 1, easing: "cubic-bezier(0.1, 0.8, 0.3, 1)" },
      { transform: `translate(${x}px, ${y}px) rotate(${turn / 2}deg)`, opacity: 1, offset: 0.35, easing: "cubic-bezier(0.4, 0, 0.9, 0.6)" },
      { transform: `translate(${x * 1.25}px, ${y + 340}px) rotate(${turn}deg)`, opacity: 0 },
    ], { duration: 1300 + Math.random() * 600, fill: "forwards" }).finished;
  });
  void Promise.allSettled(flights).then(() => layer.remove());
}

const emptyStats: CrmKanbanStageStats = { dealCount: 0, averageAgeDays: null, valueByCurrency: [] };

/** Moves a deal's count and value from its old stage to its new one. */
export function statsWithPlaced(stats: ReadonlyMap<string, CrmKanbanStageStats>, placed: PlacedDeals): Map<string, CrmKanbanStageStats> {
  const next = new Map(stats);
  const add = (stageId: string, deal: CrmDealSearchRow, sign: 1 | -1) => {
    const current = next.get(stageId) ?? emptyStats;
    const values = new Map(current.valueByCurrency.map((item) => [item.currency, item.amount]));
    values.set(deal.currency, Math.max(0, (values.get(deal.currency) ?? 0) + sign * Number(deal.amount)));
    next.set(stageId, {
      ...current,
      dealCount: Math.max(0, current.dealCount + sign),
      valueByCurrency: [...values].filter(([, amount]) => amount > 0).map(([currency, amount]) => ({ currency, amount })),
    });
  };
  for (const { deal, to } of Object.values(placed)) {
    add(deal.stage_id, deal, -1);
    add(to, deal, 1);
  }
  return next;
}
