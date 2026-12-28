import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { format, isSameDay, isSameMonth, isToday, startOfDay } from "date-fns";
import { ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useUpdateCrmActivity } from "@/hooks/useCrm";
import { useRemembered } from "@/hooks/useCrmListView";
import { useCrmActivityCalendar } from "@/hooks/useCrmPagedLists";
import type { CrmActivitySearchRow } from "@/integrations/supabase/appSchema";
import { CALENDAR_MODES, calendarDays, calendarRange, calendarTitle, EVENT_MINUTES, layoutDay, minutesOfDay, moveToDay, moveToMinutes, stepCalendar, type CalendarMode } from "@/lib/crm/calendar";
import type { CrmFilterConfig } from "@/lib/crm/filterEngine";
import { cn } from "@/lib/utils";
import { CrmCalendarEvent } from "./CrmCalendarEvent";

const HOUR_HEIGHT = 48;
const DAY_START_HOUR = 7;
const MONTH_LIMIT = 3;
const GRID_CLASS = "relative max-h-[calc(100svh-15rem)] min-h-80 overflow-auto";
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MODE_LABEL: Record<CalendarMode, string> = { month: "Month", week: "Week", day: "Day" };
const noActivities: CrmActivitySearchRow[] = [];
type Drag = { activity: CrmActivitySearchRow; grabY: number };

interface DayProps {
  drag: Drag | null;
  canCreate: boolean;
  onCreate: (dueAt: string) => void;
  onDrop: (dueAt: string) => void;
  event: (activity: CrmActivitySearchRow, compact: boolean) => ReactNode;
}

/** Calls, meetings and tasks by the day and time they are due. Drag one to move it. */
export function CrmActivityCalendar({ search, filters, canEdit, canCreate, ownerName, openOn, onCreate, onEdit }: {
  search: string;
  filters: CrmFilterConfig;
  canEdit: (activity: CrmActivitySearchRow) => boolean;
  canCreate: boolean;
  ownerName: (id: string | null) => string;
  /** The day to open on. Today when left out. */
  openOn?: Date;
  onCreate: (dueAt: string) => void;
  onEdit: (activity: CrmActivitySearchRow) => void;
}) {
  const { user } = useAuth();
  const updateActivity = useUpdateCrmActivity();
  const [mode, setMode] = useRemembered<CalendarMode>("tsflow-crm-calendar", CALENDAR_MODES, window.innerWidth < 640 ? "day" : "week");
  const [whose, setWhose] = useRemembered<"everyone" | "mine">("tsflow-crm-calendar-whose", ["everyone", "mine"], "everyone");
  const [date, setDate] = useState(() => startOfDay(openOn ?? new Date()));
  const [drag, setDrag] = useState<Drag | null>(null);
  // Shows a moved activity in its new place while the change is being saved.
  const [moved, setMoved] = useState<{ id: string; due_at: string } | null>(null);
  const days = useMemo(() => calendarDays(mode, date), [mode, date]);
  const range = useMemo(() => calendarRange(days), [days]);
  const query = useCrmActivityCalendar({ search, filters, ...range, assignedTo: whose === "mine" ? user?.id : undefined });
  const rows = query.data?.rows ?? noActivities;
  const hidden = (query.data?.totalCount ?? 0) - rows.length;
  useEffect(() => setMoved(null), [rows]);

  const byDay = useMemo(() => {
    const groups = new Map<string, CrmActivitySearchRow[]>();
    for (const row of rows) {
      const activity = moved?.id === row.id ? { ...row, due_at: moved.due_at } : row;
      if (!activity.due_at) continue;
      const key = format(new Date(activity.due_at), "yyyy-MM-dd");
      groups.set(key, [...(groups.get(key) ?? []), activity]);
    }
    for (const list of groups.values()) list.sort((a, b) => new Date(a.due_at!).getTime() - new Date(b.due_at!).getTime());
    return groups;
  }, [rows, moved]);

  const reschedule = async (activity: CrmActivitySearchRow, dueAt: string, canUndo = true) => {
    const before = activity.due_at!;
    if (new Date(before).getTime() === new Date(dueAt).getTime()) return;
    setMoved({ id: activity.id, due_at: dueAt });
    try {
      await updateActivity.mutateAsync({ id: activity.id, due_at: dueAt });
      toast.success(`Moved to ${format(new Date(dueAt), "EEE, d MMM · h:mm a")}`, canUndo ? { action: { label: "Undo", onClick: () => void reschedule({ ...activity, due_at: dueAt }, before, false) } } : undefined);
    } catch (error) {
      setMoved(null);
      toast.error("The activity could not be moved", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const dayProps: DayProps = {
    drag, canCreate, onCreate,
    onDrop: (dueAt) => { setDrag(null); if (drag) void reschedule(drag.activity, dueAt); },
    event: (activity, compact) => (
      <CrmCalendarEvent
        key={activity.id}
        activity={activity}
        compact={compact}
        editable={canEdit(activity)}
        ownerName={ownerName(activity.assigned_user_id)}
        onEdit={() => onEdit(activity)}
        onDragStart={(event: DragEvent<HTMLElement>) => {
          event.dataTransfer.setData("text/plain", activity.id);
          event.dataTransfer.effectAllowed = "move";
          setDrag({ activity, grabY: event.clientY - event.currentTarget.getBoundingClientRect().top });
        }}
        onDragEnd={() => setDrag(null)}
      />
    ),
  };
  const openDay = (day: Date) => { setDate(day); setMode("day"); };

  return (
    <Card className="overflow-hidden" role="region" aria-label="Activity calendar">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setDate(startOfDay(new Date()))}>Today</Button>
        <div className="flex">
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Previous ${mode}`} onClick={() => setDate(stepCalendar(mode, date, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Next ${mode}`} onClick={() => setDate(stepCalendar(mode, date, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <h2 aria-live="polite" className="text-base font-semibold">{calendarTitle(mode, date)}</h2>
        {query.isFetching && <Loader2 aria-label="Loading" className="h-4 w-4 animate-spin text-muted-foreground" />}
        <div className="ml-auto flex items-center gap-2">
          <Select value={whose} onValueChange={(value) => setWhose(value as typeof whose)}>
            <SelectTrigger className="h-8 w-36" aria-label="Whose activities"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="everyone">Everyone’s</SelectItem><SelectItem value="mine">Only mine</SelectItem></SelectContent>
          </Select>
          <div role="group" aria-label="Show" className="flex h-8 rounded-md border border-border p-0.5">
            {CALENDAR_MODES.map((item) => (
              <button key={item} type="button" aria-pressed={mode === item} onClick={() => setMode(item)}
                className={cn("rounded px-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === item && "bg-primary/10 font-medium text-primary hover:text-primary")}>
                {MODE_LABEL[item]}
              </button>
            ))}
          </div>
        </div>
      </div>
      {query.isError && query.data && <RefreshFailedNotice subject="activities" onRetry={() => void query.refetch()} retrying={query.isFetching} />}
      {hidden > 0 && <p className="border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">Showing the first {rows.length} activities. Choose Week or Day, or add a filter, to see the other {hidden}.</p>}
      {query.isError && !query.data ? <LoadError subject="activities" onRetry={() => void query.refetch()} retrying={query.isFetching} />
        : mode === "month" ? <MonthGrid {...dayProps} days={days} month={date} byDay={byDay} onOpenDay={openDay} />
          : <TimeGrid {...dayProps} days={days} byDay={byDay} onOpenDay={mode === "week" ? openDay : undefined} />}
    </Card>
  );
}

function AddButton({ day, onClick, className }: { day: Date; onClick: () => void; className?: string }) {
  return (
    <button type="button" aria-label={`Add an activity on ${format(day, "d MMMM")}`} title="Add an activity" onClick={onClick}
      className={cn("rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
      <Plus aria-hidden="true" className="h-3.5 w-3.5" />
    </button>
  );
}

const dayNumber = (day: Date) => <span className={cn("inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-medium tabular-nums", isToday(day) && "bg-primary text-primary-foreground")}>{format(day, "d")}</span>;
const nineOClock = (day: Date) => moveToMinutes(day, 9 * 60);

function MonthGrid({ days, month, byDay, drag, canCreate, onCreate, onDrop, event, onOpenDay }: DayProps & { days: Date[]; month: Date; byDay: Map<string, CrmActivitySearchRow[]>; onOpenDay: (day: Date) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const today = useRef<HTMLElement>(null);
  const monthKey = format(month, "yyyy-MM");
  // Starts on this week, or at the top of any other month.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = today.current?.offsetTop ?? 0; }, [monthKey]);
  return (
    <div ref={scroller} className={GRID_CLASS}>
      <div className="min-w-[760px]">
        <div aria-hidden="true" className="sticky top-0 z-10 grid grid-cols-7 border-b border-border bg-muted text-xs font-medium text-muted-foreground">
          {days.slice(0, 7).map((day) => <div key={day.toISOString()} className="px-2 py-1.5">{format(day, "EEE")}</div>)}
        </div>
        <div className="relative grid grid-cols-7">
          {days.map((day) => {
            const key = format(day, "yyyy-MM-dd");
            const activities = byDay.get(key) ?? noActivities;
            const shown = activities.length > MONTH_LIMIT ? activities.slice(0, MONTH_LIMIT - 1) : activities;
            return (
              <section key={key} ref={isToday(day) ? today : undefined} aria-label={`${format(day, "EEEE d MMMM")}, ${activities.length} ${activities.length === 1 ? "activity" : "activities"}`}
                onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(key); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
                onDrop={(e) => { e.preventDefault(); setOver(null); if (drag) onDrop(moveToDay(drag.activity.due_at!, day)); }}
                onClick={(e) => { if (canCreate && e.target === e.currentTarget) onCreate(nineOClock(day)); }}
                className={cn("group/day flex min-h-24 min-w-0 flex-col gap-0.5 border-b border-r border-border p-1 [&:nth-child(7n)]:border-r-0", !isSameMonth(day, month) && "bg-muted/30 text-muted-foreground", canCreate && "cursor-pointer", drag && over === key && "bg-primary/10")}>
                <div className="flex items-center justify-between">
                  <button type="button" aria-label={`Open ${format(day, "d MMMM")}`} onClick={() => onOpenDay(day)} className="rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{dayNumber(day)}</button>
                  {canCreate && <AddButton day={day} onClick={() => onCreate(nineOClock(day))} className="opacity-0 group-hover/day:opacity-100" />}
                </div>
                {shown.map((activity) => event(activity, true))}
                {activities.length > shown.length && <button type="button" onClick={() => onOpenDay(day)} className="rounded px-1 text-left text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">+{activities.length - shown.length} more</button>}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TimeGrid({ days, byDay, drag, canCreate, onCreate, onDrop, event, onOpenDay }: DayProps & { days: Date[]; byDay: Map<string, CrmActivitySearchRow[]>; onOpenDay?: (day: Date) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = DAY_START_HOUR * HOUR_HEIGHT; }, []);
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(timer); }, []);
  const toPixels = (minutes: number) => (minutes / 60) * HOUR_HEIGHT;
  const columns = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div ref={scroller} className={GRID_CLASS}>
      <div className={cn(days.length > 1 && "min-w-[760px]")}>
        <div className="sticky top-0 z-20 grid border-b border-border bg-card" style={columns}>
          <div />
          {days.map((day) => (
            <div key={day.toISOString()} className="group/day flex items-center gap-1 border-l border-border px-2 py-1 text-xs text-muted-foreground">
              <span>{format(day, "EEE")}</span>
              {onOpenDay ? <button type="button" aria-label={`Open ${format(day, "d MMMM")}`} onClick={() => onOpenDay(day)} className="rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{dayNumber(day)}</button> : dayNumber(day)}
              {canCreate && <AddButton day={day} onClick={() => onCreate(nineOClock(day))} className="ml-auto opacity-0 group-hover/day:opacity-100" />}
            </div>
          ))}
        </div>
        <div className="grid" style={columns}>
          <div aria-hidden="true" className="relative" style={{ height: 24 * HOUR_HEIGHT }}>
            {HOURS.slice(1).map((hour) => <span key={hour} className="absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground" style={{ top: hour * HOUR_HEIGHT }}>{format(new Date(2000, 0, 1, hour), "h a")}</span>)}
          </div>
          {days.map((day) => {
            const activities = byDay.get(format(day, "yyyy-MM-dd")) ?? noActivities;
            const minutesAt = (e: { clientY: number; currentTarget: HTMLElement }) => ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR_HEIGHT) * 60;
            return (
              <section key={day.toISOString()} aria-label={`${format(day, "EEEE d MMMM")}, ${activities.length} ${activities.length === 1 ? "activity" : "activities"}`}
                onDragOver={(e) => { if (drag) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); if (drag) onDrop(moveToMinutes(day, minutesAt(e) - (drag.grabY / HOUR_HEIGHT) * 60)); }}
                // The slot that was clicked, rather than the nearest one.
                onClick={(e) => { if (canCreate && e.target === e.currentTarget) onCreate(moveToMinutes(day, Math.floor(minutesAt(e) / 30) * 30)); }}
                className={cn("relative border-l border-border", canCreate && "cursor-pointer", drag && "bg-primary/5")}
                style={{ height: 24 * HOUR_HEIGHT, backgroundImage: "linear-gradient(to bottom, hsl(var(--border)) 1px, transparent 1px)", backgroundSize: `100% ${HOUR_HEIGHT}px` }}>
                {isSameDay(day, now) && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-destructive" style={{ top: toPixels(now.getHours() * 60 + now.getMinutes()) }} />}
                {layoutDay(activities, (activity) => minutesOfDay(activity.due_at!)).map(({ item, start, column, columns: count }) => (
                  <div key={item.id} className="absolute p-px" style={{ top: toPixels(start), height: toPixels(EVENT_MINUTES), left: `${(column / count) * 100}%`, width: `${100 / count}%` }}>
                    {event(item, false)}
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
