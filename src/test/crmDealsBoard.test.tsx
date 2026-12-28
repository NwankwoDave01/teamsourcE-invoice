import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrmDealsBoard } from "@/components/crm/CrmDealsBoard";
import { useDealPlacements } from "@/hooks/useDealPlacements";
import type { CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import { insertAt, stageColor, statsWithPlaced } from "@/lib/crm/boardMotion";
import { createEmptyFilterConfig } from "@/lib/crm/filterEngine";

const mocks = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
vi.mock("@/hooks/useCrmPagedLists", () => ({
  useCrmDealsStage: (_pipeline: string, stageId: string) => {
    const rows = mocks.rows.filter((row) => row.stage_id === stageId);
    return { data: { rows, totalCount: rows.length }, isLoading: false, isError: false, isFetching: false };
  },
}));

const stage = (id: string, extra = {}) => ({ id, name: id, pipeline_id: "p", probability: 50, is_won: false, is_lost: false, ...extra }) as unknown as CrmPipelineStage;
const stages = [stage("New"), stage("Proposal"), stage("Won", { is_won: true })];
const deal = (id: string, stage_id: string, amount: number, close: string | null) => ({ id, title: id, stage_id, amount, currency: "NGN", expected_close_date: close }) as unknown as CrmDealSearchRow;
const filters = createEmptyFilterConfig();
const sort = { field: "expected_close_date", direction: "asc" as const };
const totals = (dealCount: number, amount: number) => ({ dealCount, averageAgeDays: null, valueByCurrency: [{ currency: "NGN", amount }] });
const stats = new Map([["New", totals(1, 100)], ["Proposal", totals(2, 500)]]);

const onMove = vi.fn();
const onOpen = vi.fn();
let board: ReturnType<typeof useDealPlacements>;
function Harness({ movable = true, accept = true }: { movable?: boolean; accept?: boolean }) {
  board = useDealPlacements();
  return (
    <CrmDealsBoard
      pipelineId="p" stages={stages} search="" filters={filters} sort={sort} stats={stats}
      placed={board.placed} flights={board.flights} canMove={() => movable}
      renderDeal={(row) => <div onClick={onOpen}><a href="#deal">{row.title}</a><button type="button">Menu</button></div>}
      onMove={(row, to) => { onMove(row.id, to); if (accept) board.place(row, to); return accept; }}
    />
  );
}

const column = (name: string) => screen.getByRole("region", { name: `${name} stage` });
const names = (name: string) => within(column(name)).queryAllByRole("link").map((link) => link.textContent);
const pointer = (target: Element | Window, type: string, x: number, extra = {}) =>
  act(() => { target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 50, button: 0 }), { pointerId: 1, pointerType: "mouse", ...extra })); });
/** Columns are 100 wide, side by side. */
function drag(title: string, to: number) {
  const card = screen.getByText(title);
  pointer(card, "pointerdown", 10);
  pointer(window, "pointermove", 30);
  pointer(window, "pointermove", to);
}

describe("Deals board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows = [deal("Desk", "New", 100, "2026-12-15"), deal("Paper", "Proposal", 200, "2026-12-10"), deal("Toner", "Proposal", 300, "2026-12-20")] as never;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const index = stages.findIndex((item) => item.id === (this as HTMLElement).dataset?.stageId);
      const [left, width] = index >= 0 ? [index * 100, 100] : [0, 1000];
      return { left, width, right: left + width, top: 0, bottom: 400, height: 400 } as DOMRect;
    });
  });
  // The click that ends a drag is ignored for a moment; let that pass before the next test.
  afterEach(() => new Promise((resolve) => { setTimeout(resolve, 60); }));

  it("moves a card to its place in the new stage at once, with the totals", () => {
    render(<Harness />);
    drag("Desk", 150);
    pointer(window, "pointerup", 150);
    expect(onMove).toHaveBeenCalledWith("Desk", "Proposal");
    expect(names("New")).toEqual([]);
    expect(names("Proposal")).toEqual(["Paper", "Desk", "Toner"]);
    expect(within(column("Proposal")).getByLabelText("3 deals")).toBeInTheDocument();
    expect(column("Proposal")).toHaveTextContent("₦600");
    expect(within(column("New")).getByLabelText("0 deals")).toBeInTheDocument();
    expect(document.querySelector(".board-lifted")).toBeNull();
  });

  it("returns the card when a move is undone", () => {
    render(<Harness />);
    drag("Desk", 150);
    pointer(window, "pointerup", 150);
    act(() => board.putBack(board.placed.Desk.deal));
    expect(names("New")).toEqual(["Desk"]);
    expect(within(column("Proposal")).getByLabelText("2 deals")).toBeInTheDocument();
  });

  it("leaves the deal alone when it is dropped where it was, let go with Escape, or refused", () => {
    const { rerender } = render(<Harness />);
    drag("Desk", 60);
    pointer(window, "pointerup", 60);
    drag("Desk", 150);
    fireEvent.keyDown(window, { key: "Escape" });
    pointer(window, "pointerup", 150);
    expect(onMove).not.toHaveBeenCalled();
    rerender(<Harness accept={false} />);
    drag("Desk", 150);
    pointer(window, "pointerup", 150);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(names("New")).toEqual(["Desk"]);
    expect(document.querySelector(".board-lifted")).toBeNull();
  });

  it("does not pick up a card the person cannot move, or one pressed on its menu", () => {
    const { rerender } = render(<Harness movable={false} />);
    drag("Desk", 150);
    expect(document.querySelector(".board-lifted")).toBeNull();
    pointer(window, "pointerup", 150);
    rerender(<Harness />);
    pointer(within(column("New")).getByRole("button", { name: "Menu" }), "pointerdown", 10);
    pointer(window, "pointermove", 150);
    pointer(window, "pointerup", 150);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("still opens a card on a plain click", () => {
    render(<Harness />);
    const card = screen.getByText("Desk");
    pointer(card, "pointerdown", 10);
    pointer(window, "pointerup", 11);
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("needs a short hold on a touch screen, so scrolling still works", () => {
    vi.useFakeTimers();
    try {
      render(<Harness />);
      const touch = { pointerType: "touch" };
      pointer(screen.getByText("Desk"), "pointerdown", 10, touch);
      pointer(window, "pointermove", 40, touch);
      act(() => { vi.advanceTimersByTime(400); });
      expect(document.querySelector(".board-lifted")).toBeNull();
      pointer(screen.getByText("Desk"), "pointerdown", 10, touch);
      act(() => { vi.advanceTimersByTime(250); });
      expect(document.querySelector(".board-lifted")).not.toBeNull();
      pointer(window, "pointerup", 150, touch);
      expect(onMove).toHaveBeenCalledWith("Desk", "Proposal");
    } finally {
      vi.useRealTimers();
    }
  });

  it("works out order, totals and colours", () => {
    const rows = [deal("a", "x", 1, "2026-01-01"), deal("b", "x", 1, "2026-03-01"), deal("c", "x", 1, null)];
    const place = (close: string | null, column: string | undefined, ascending: boolean) => insertAt(rows, deal("n", "y", 1, close), column, ascending);
    expect(place("2026-02-01", "expected_close_date", true)).toBe(1);
    expect(place("2026-05-01", "expected_close_date", true)).toBe(2);
    expect(place("2026-05-01", "expected_close_date", false)).toBe(0);
    expect(place(null, "expected_close_date", true)).toBe(3);
    expect(place("2026-02-01", undefined, true)).toBe(0);
    const usd = { ...deal("d", "New", 40, null), currency: "USD" };
    expect(statsWithPlaced(stats, { d: { deal: usd, to: "Won" } }).get("Won")).toMatchObject({ dealCount: 1, valueByCurrency: [{ currency: "USD", amount: 40 }] });
    expect(new Set(stages.map((item) => stageColor(item, stages))).size).toBe(3);
  });
});
