import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Trophy } from "lucide-react";
import { Link } from "react-router-dom";
import { CrmRowMenu } from "@/components/crm/CrmListParts";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useBoardDrag, type BoardDrag } from "@/hooks/useBoardDrag";
import { useSlidingCards } from "@/hooks/useSlidingCards";
import { boardColor, landCard, liftCard } from "@/lib/crm/boardMotion";
import type { CrmGroup, CrmGrouping } from "@/lib/crm/listViews";
import { initialsOf, softColor } from "@/lib/crm/look";
import { isRowClick } from "@/lib/crm/rowClick";
import { cn } from "@/lib/utils";
import { CrmGroupBySelect } from "./CrmGroupBySelect";

export interface CrmBoardCard {
  title: string;
  href: string;
  lines: Array<string | null | undefined>;
  footer?: ReactNode;
  /** Menu entries, after Preview and before Move to. */
  menu?: ReactNode;
}

export interface CrmBoardRows<T> {
  data?: { rows: T[]; totalCount: number };
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
}

// The page sizes the list queries accept.
const STEPS = [25, 50, 100];
const NO_VALUE_COLOR = "rgb(82, 97, 120)";

interface BoardProps<T> {
  noun: { one: string; many: string };
  grouping: CrmGrouping;
  groupings: CrmGrouping[];
  onGroupingChange: (key: string) => void;
  /** Loads one column. It is a hook, so it must do the same work on every render. */
  useRows: (group: CrmGroup, limit: number) => CrmBoardRows<T>;
  /** Changes whenever search or filters do, so columns go back to their first cards. */
  resetKey: string;
  card: (row: T) => CrmBoardCard;
  canMove: (row: T) => boolean;
  canReceive?: (group: CrmGroup) => boolean;
  /** Saves the move and waits for the fresh lists. Answers false when it did not work, and the card goes back. */
  onMove: (row: T, group: CrmGroup) => Promise<boolean>;
  /** The record open in the preview. */
  selected: T | null;
  onOpen: (row: T) => void;
  /** The open record came back newer, for example after an edit or a move. */
  onSelectedRefresh: (row: T) => void;
  /** Shown above the columns, such as a note about records the board cannot show. */
  note?: ReactNode;
}

const keyOf = (group: CrmGroup) => group.value === null ? "none" : `v:${group.value}`;

/** Cards shown in their new column while the move is being saved. */
type Placed<T> = Readonly<Record<string, { row: T; from: string; to: string }>>;
type Flights = Map<string, { copy: HTMLElement; column: string }>;

export function CrmBoardView<T extends { id: string }>(props: BoardProps<T>) {
  const { grouping, groupings, onGroupingChange, note, canReceive = () => true } = props;
  const boardRef = useRef<HTMLDivElement>(null);
  const flights = useRef<Flights>(new Map());
  const [placed, setPlaced] = useState<Placed<T>>({});

  const findCard = (id: string) => [...boardRef.current?.querySelectorAll<HTMLElement>("[data-board-card]") ?? []].find((card) => card.dataset.boardCard === id) ?? null;
  const findColumn = (key: string) => [...boardRef.current?.querySelectorAll<HTMLElement>("[data-stage-id]") ?? []].find((column) => column.dataset.stageId === key) ?? null;
  const groupOf = (key: string) => grouping.groups.find((group) => keyOf(group) === key);

  const settle = (id: string) => setPlaced((current) => {
    const { [id]: _done, ...rest } = current;
    return rest;
  });
  const lift = (id: string, column: string) => {
    const card = !flights.current.has(id) && findCard(id);
    if (card) flights.current.set(id, { copy: liftCard(card), column });
  };
  const move = async (row: T, from: string, group: CrmGroup) => {
    lift(row.id, keyOf(group));
    setPlaced((current) => ({ ...current, [row.id]: { row, from, to: keyOf(group) } }));
    const moved = await props.onMove(row, group).catch(() => false);
    if (!moved) lift(row.id, from);
    settle(row.id);
  };

  const { drag, start } = useBoardDrag<T>({
    boardRef,
    onRelease: (row, from, to, copy) => {
      const group = to ? groupOf(to) : undefined;
      if (group && canReceive(group)) {
        flights.current.set(row.id, { copy, column: keyOf(group) });
        void move(row, from, group);
        return;
      }
      landCard(copy, findCard(row.id), findColumn(from));
    },
  });

  useLayoutEffect(() => {
    for (const [id, { copy, column }] of flights.current) landCard(copy, findCard(id), findColumn(column));
    flights.current.clear();
  }, [placed]);

  const named = grouping.groups.filter((group) => group.value !== null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CrmGroupBySelect value={grouping.key} groupings={groupings} onChange={onGroupingChange} />
        {note}
      </div>
      <div ref={boardRef} className="relative flex items-start gap-3 overflow-x-auto pb-4 pt-1">
        {grouping.groups.map((group, index) => (
          <BoardColumn
            key={`${grouping.key}:${group.value ?? ""}`}
            {...props}
            canReceive={canReceive}
            group={group}
            index={index}
            color={group.color ?? (group.value === null ? NO_VALUE_COLOR : boardColor(named.indexOf(group), named.length))}
            drag={drag}
            onPickUp={start}
            placed={placed}
            move={move}
          />
        ))}
      </div>
    </div>
  );
}

function BoardColumn<T extends { id: string }>({ noun, grouping, useRows, resetKey, card, canMove, canReceive, selected, onOpen, onSelectedRefresh, group, index, color, drag, onPickUp, placed, move }: BoardProps<T> & {
  canReceive: (group: CrmGroup) => boolean;
  group: CrmGroup;
  index: number;
  color: string;
  drag: BoardDrag<T> | null;
  onPickUp: (event: PointerEvent<HTMLElement>, row: T, from: string) => void;
  placed: Placed<T>;
  move: (row: T, from: string, group: CrmGroup) => Promise<void>;
}) {
  const key = keyOf(group);
  const [step, setStep] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [entering, setEntering] = useState(true);
  useEffect(() => setStep(0), [resetKey]);
  const query = useRows(group, STEPS[step]);
  const cards = useSlidingCards();
  const latest = useRef({ selected, onSelectedRefresh });
  latest.current = { selected, onSelectedRefresh };
  const data = query.data;
  // Runs only when this column loads, so two columns can never fight over the open record.
  useEffect(() => {
    const open = latest.current.selected;
    const fresh = open && data?.rows.find((row) => row.id === open.id);
    if (fresh && fresh !== open) latest.current.onSelectedRefresh(fresh);
  }, [data]);
  // Cards ease in once, when the column first fills.
  const hasLoaded = Boolean(data);
  useEffect(() => {
    if (!hasLoaded) return;
    const timer = window.setTimeout(() => setEntering(false), 1200);
    return () => window.clearTimeout(timer);
  }, [hasLoaded]);

  const loaded = data?.rows ?? [];
  const total = data?.totalCount ?? 0;
  const moving = Object.values(placed);
  const arriving = moving.filter((item) => item.to === key && !loaded.some((row) => row.id === item.row.id));
  const leaving = moving.filter((item) => item.to !== key && loaded.some((row) => row.id === item.row.id));
  const rows = [...arriving.map((item) => item.row), ...loaded.filter((row) => !leaving.some((item) => item.row.id === row.id))];
  const count = total + arriving.length - leaving.length;
  const receiving = drag !== null && drag.from !== key && canReceive(group);
  const isOver = receiving && drag.over === key;
  const targets = grouping.groups.filter((item) => item.value !== group.value && canReceive(item));

  return (
    <section
      aria-label={`${grouping.label}: ${group.label}`}
      data-stage-id={key}
      className={cn("board-column flex min-w-[232px] max-w-[380px] flex-1 flex-col rounded-2xl p-2", receiving && "board-column-open", isOver && "board-column-over")}
      style={{ "--stage": color, "--stage-soft": softColor(color, 0.09) } as CSSProperties}
    >
      <header className="board-column-head relative rounded-xl px-3 py-2.5 text-white">
        <button type="button" className="flex w-full items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed}>
          {collapsed ? <ChevronRight aria-hidden className="h-4 w-4 shrink-0" /> : <ChevronDown aria-hidden className="h-4 w-4 shrink-0" />}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={group.label}>{group.label}</span>
          {group.value === "Converted" && <Trophy aria-hidden className="h-4 w-4 shrink-0" />}
          <span key={count} aria-label={data ? `${count} ${count === 1 ? noun.one : noun.many}` : "Loading"} className="board-count flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-white px-2 text-xs font-semibold tabular-nums">{data ? count : "…"}</span>
        </button>
        {group.hint && <p className="mt-0.5 truncate pl-[22px] text-xs">{group.hint}</p>}
      </header>
      {!collapsed && <>
        {query.isError && <p role="alert" className="mt-2 px-1 text-xs text-destructive">These {noun.many} couldn’t be loaded.</p>}
        <div ref={cards} className="board-cards relative -mx-1 mt-1 flex max-h-[66vh] min-h-28 flex-col gap-2 overflow-y-auto px-1 pb-1 pt-1.5">
          {isOver && <div aria-hidden="true" className="board-gap shrink-0" style={{ height: drag.height }} />}
          {query.isLoading ? <div role="status" aria-label={`Loading ${group.label}`} className="space-y-2">{[0, 1].map((item) => <Skeleton key={item} className="h-24 rounded-xl bg-white/80" />)}</div>
            : rows.map((row, position) => {
              const details = card(row);
              const saving = Boolean(placed[row.id]);
              const movable = !saving && canMove(row);
              return (
                <div
                  key={row.id}
                  data-board-card={row.id}
                  data-slide={row.id}
                  aria-busy={saving || undefined}
                  className={cn("board-card min-w-0 shrink-0 cursor-pointer", movable && "board-card-movable", entering && "board-card-in", saving && "board-card-saving", drag?.item.id === row.id && "board-card-away")}
                  style={entering ? { animationDelay: `${index * 70 + Math.min(position, 8) * 55}ms` } : undefined}
                  onPointerDown={movable ? (event) => onPickUp(event, row, key) : undefined}
                  onDragStart={(event) => event.preventDefault()}
                >
                  <div onClick={(event) => { if (isRowClick(event)) onOpen(row); }} data-state={selected?.id === row.id ? "selected" : undefined} className="min-w-0 rounded-[inherit] p-3 data-[state=selected]:ring-2 data-[state=selected]:ring-primary">
                    <div className="flex items-start gap-2.5">
                      <span aria-hidden="true" className="board-card-tag flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold">{initialsOf(details.title)}</span>
                      <div className="min-w-0 flex-1">
                        <Link draggable={false} className="block break-words text-sm font-semibold leading-snug hover:text-primary hover:underline" to={details.href}>{details.title}</Link>
                        {details.lines.filter(Boolean).map((line, lineIndex) => <p key={lineIndex} className="truncate text-xs text-muted-foreground" title={line ?? undefined}>{line}</p>)}
                      </div>
                      <div className="-mr-1.5 -mt-1.5">
                        <CrmRowMenu label={details.title}>
                          <DropdownMenuItem onClick={() => onOpen(row)}>Preview</DropdownMenuItem>
                          <DropdownMenuItem asChild><Link to={details.href}>Open full record</Link></DropdownMenuItem>
                          {details.menu}
                          {movable && targets.length > 0 && (
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
                              <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                                {targets.map((target) => <DropdownMenuItem key={target.value ?? ""} onClick={() => void move(row, key, target)}>{target.label}</DropdownMenuItem>)}
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                          )}
                        </CrmRowMenu>
                      </div>
                    </div>
                    {details.footer && <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t pt-2 text-xs text-muted-foreground">{details.footer}</div>}
                  </div>
                </div>
              );
            })}
          {data && rows.length === 0 && !isOver && <p className="board-empty flex min-h-24 items-center justify-center rounded-xl p-4 text-center text-xs text-muted-foreground">{receiving ? `Drop here to move to ${group.label}` : `No ${noun.many} here.`}</p>}
        </div>
        {loaded.length < total && (step < STEPS.length - 1
          ? <Button className="mt-2 w-full" size="sm" variant="outline" disabled={query.isFetching} onClick={() => setStep(step + 1)}>{query.isFetching ? "Loading…" : `Load more (${loaded.length} of ${total})`}</Button>
          : <p className="mt-2 px-1 text-center text-xs text-muted-foreground">Showing {loaded.length} of {total}. Use List view or filters to see the rest.</p>)}
      </>}
    </section>
  );
}
