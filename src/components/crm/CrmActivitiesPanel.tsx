import { addDays, endOfDay, format, isSameDay, startOfDay } from "date-fns";
import { CountUp } from "@/components/home/CountUp";
import { useActivitiesDue } from "@/hooks/useCrmListPanels";
import { useCrmActivityCalendar } from "@/hooks/useCrmPagedLists";
import { cn } from "@/lib/utils";

const DOTS = [
  { type: "Call", dot: "bg-emerald-400" },
  { type: "Email", dot: "bg-sky-300" },
  { type: "Meeting", dot: "bg-violet-300" },
  { type: "Task", dot: "bg-amber-400" },
] as const;
const dotOf = (type: string) => DOTS.find((item) => item.type === type)?.dot ?? "bg-slate-300";

/** What is waiting today, and how busy the next seven days are. Choosing a day opens it in the calendar. */
export function CrmActivitiesPanel({ onLate, onDay }: { onLate: () => void; onDay: (day: Date) => void }) {
  const today = startOfDay(new Date());
  const due = useActivitiesDue(true, endOfDay(today).toISOString()).data;
  const week = useCrmActivityCalendar({ search: "", from: today.toISOString(), to: endOfDay(addDays(today, 6)).toISOString() }).data?.rows;
  if (!due) return null;
  return (
    <section aria-label="At a glance" className="panel-in grid gap-4 rounded-2xl bg-gradient-brand p-4 text-white shadow-elegant-lg sm:px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)] lg:items-center lg:gap-6">
      <div>
        <p className="text-sm text-white/90">Still to do today</p>
        <p className="mt-0.5 text-4xl font-semibold tabular-nums"><CountUp value={due.today} format={(value) => String(Math.round(value))} /></p>
        {due.late > 0
          ? <button type="button" onClick={onLate} className="mt-1 rounded text-sm underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">and {due.late} late</button>
          : <p className="mt-1 text-sm text-white/90">Nothing is late</p>}
      </div>
      <div className="min-w-0">
        <ul aria-label="The next seven days" className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {Array.from({ length: 7 }, (_, index) => addDays(today, index)).map((day, index) => {
            const items = (week ?? []).filter((item) => !item.completed_at && item.due_at && isSameDay(new Date(item.due_at), day));
            return (
              <li key={day.toISOString()} className="min-w-0">
                <button type="button" onClick={() => onDay(day)}
                  aria-label={`${format(day, "EEEE d MMMM")}, ${items.length === 0 ? "nothing planned" : `${items.length} planned`}`}
                  className={cn("w-full rounded-xl px-0.5 py-2 text-center transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white", index === 0 ? "bg-white text-foreground shadow-elegant-md" : "bg-white/10 hover:-translate-y-0.5 hover:bg-white/20")}>
                  <span className={cn("block text-[11px] sm:text-xs", index === 0 ? "text-muted-foreground" : "text-white/90")}>{index === 0 ? "Today" : format(day, "EEE")}</span>
                  <span className="block text-lg font-semibold tabular-nums">{format(day, "d")}</span>
                  <span aria-hidden className="mt-1 flex h-2 justify-center gap-1">
                    {items.slice(0, 4).map((item) => <i key={item.id} className={cn("h-2 w-2 rounded-full", dotOf(item.activity_type))} />)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p aria-hidden className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/90">
          {DOTS.map((item) => <span key={item.type} className="inline-flex items-center gap-1.5"><i className={cn("h-2 w-2 rounded-full", item.dot)} />{item.type}</span>)}
        </p>
      </div>
    </section>
  );
}
