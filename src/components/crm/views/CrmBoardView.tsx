import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { CrmRowMenu } from "@/components/crm/CrmListParts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import type { CrmGroup, CrmGrouping } from "@/lib/crm/listViews";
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
  onMove: (row: T, group: CrmGroup) => Promise<unknown>;
  /** The record open in the preview. */
  selected: T | null;
  onOpen: (row: T) => void;
  /** The open record came back newer, for example after an edit or a move. */
  onSelectedRefresh: (row: T) => void;
  /** Shown above the columns, such as a note about records the board cannot show. */
  note?: ReactNode;
}

type Drag<T> = { row: T; from: string | null };

export function CrmBoardView<T extends { id: string }>(props: BoardProps<T>) {
  const { grouping, groupings, onGroupingChange, note } = props;
  const [drag, setDrag] = useState<Drag<T> | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const move = async (row: T, group: CrmGroup) => {
    setMovingId(row.id);
    try {
      await props.onMove(row, group);
    } finally {
      setMovingId(null);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CrmGroupBySelect value={grouping.key} groupings={groupings} onChange={onGroupingChange} />
        {note}
      </div>
      <div className="relative flex items-start gap-3 overflow-x-auto pb-3">
        {grouping.groups.map((group) => (
          <BoardColumn key={`${grouping.key}:${group.value ?? ""}`} {...props} group={group} drag={drag} setDrag={setDrag} movingId={movingId} move={move} />
        ))}
      </div>
    </div>
  );
}

function BoardColumn<T extends { id: string }>({ noun, grouping, useRows, resetKey, card, canMove, canReceive = () => true, selected, onOpen, onSelectedRefresh, group, drag, setDrag, movingId, move }: BoardProps<T> & {
  group: CrmGroup;
  drag: Drag<T> | null;
  setDrag: (next: Drag<T> | null) => void;
  movingId: string | null;
  move: (row: T, group: CrmGroup) => Promise<void>;
}) {
  const [step, setStep] = useState(0);
  const [isOver, setIsOver] = useState(false);
  useEffect(() => setStep(0), [resetKey]);
  const query = useRows(group, STEPS[step]);
  const rows = query.data?.rows ?? [];
  const latest = useRef({ selected, onSelectedRefresh });
  latest.current = { selected, onSelectedRefresh };
  const data = query.data;
  // Runs only when this column loads, so two columns can never fight over the open record.
  useEffect(() => {
    const open = latest.current.selected;
    const fresh = open && data?.rows.find((row) => row.id === open.id);
    if (fresh && fresh !== open) latest.current.onSelectedRefresh(fresh);
  }, [data]);
  const total = query.data?.totalCount ?? 0;
  const accepts = drag !== null && drag.from !== group.value && canReceive(group);
  const targets = grouping.groups.filter((item) => item.value !== group.value && canReceive(item));

  return (
    <section
      aria-label={`${grouping.label}: ${group.label}`}
      className={cn("flex w-[272px] shrink-0 flex-col rounded-lg border bg-muted/30 p-2 transition-colors", accepts && "border-dashed border-primary/50", accepts && isOver && "bg-primary/10")}
      onDragOver={(event) => { if (accepts) { event.preventDefault(); setIsOver(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false); }}
      onDrop={(event) => {
        event.preventDefault();
        setIsOver(false);
        setDrag(null);
        if (drag && accepts) void move(drag.row, group);
      }}
    >
      <h3 className="flex items-center justify-between gap-2 px-1 pb-2 text-sm font-semibold">
        <span className="truncate" title={group.label}>{group.label}</span>
        <span className="rounded-full bg-muted px-2 text-xs font-medium tabular-nums text-muted-foreground">{query.data ? total : "…"}</span>
      </h3>
      {query.isError && <p role="alert" className="mb-2 px-1 text-xs text-destructive">These {noun.many} couldn’t be loaded.</p>}
      <div className="relative flex max-h-[70vh] min-h-24 flex-col gap-2 overflow-y-auto">
        {query.isLoading ? <div className="flex items-center justify-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
          : rows.map((row) => {
            const details = card(row);
            const movable = canMove(row);
            return (
              <Card
                key={row.id}
                draggable={movable}
                onDragStart={(event) => { event.dataTransfer.setData("text/plain", row.id); event.dataTransfer.effectAllowed = "move"; setDrag({ row, from: group.value }); }}
                onDragEnd={() => setDrag(null)}
                onClick={(event) => { if (isRowClick(event)) onOpen(row); }}
                data-state={selected?.id === row.id ? "selected" : undefined}
                className={cn("min-w-0 cursor-pointer p-3 shadow-sm transition-[border-color,opacity] hover:border-primary/40 data-[state=selected]:border-primary", movingId === row.id && "opacity-50")}
              >
                <div className="flex items-start gap-1">
                  <Link className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug hover:text-primary hover:underline" to={details.href}>{details.title}</Link>
                  <div className="-mr-1.5 -mt-1.5">
                    <CrmRowMenu label={details.title}>
                      <DropdownMenuItem onClick={() => onOpen(row)}>Preview</DropdownMenuItem>
                      <DropdownMenuItem asChild><Link to={details.href}>Open full record</Link></DropdownMenuItem>
                      {details.menu}
                      {movable && targets.length > 0 && (
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                            {targets.map((target) => <DropdownMenuItem key={target.value ?? ""} onClick={() => void move(row, target)}>{target.label}</DropdownMenuItem>)}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      )}
                    </CrmRowMenu>
                  </div>
                </div>
                {details.lines.filter(Boolean).map((line, index) => <p key={index} className="mt-0.5 truncate text-xs text-muted-foreground" title={line ?? undefined}>{line}</p>)}
                {details.footer && <div className="mt-2">{details.footer}</div>}
              </Card>
            );
          })}
        {query.data && rows.length === 0 && <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">No {noun.many} here.</p>}
      </div>
      {rows.length < total && (step < STEPS.length - 1
        ? <Button className="mt-2 w-full" size="sm" variant="outline" disabled={query.isFetching} onClick={() => setStep(step + 1)}>{query.isFetching ? "Loading…" : `Load more (${rows.length} of ${total})`}</Button>
        : <p className="mt-2 px-1 text-center text-xs text-muted-foreground">Showing {rows.length} of {total}. Use List view or filters to see the rest.</p>)}
    </section>
  );
}
