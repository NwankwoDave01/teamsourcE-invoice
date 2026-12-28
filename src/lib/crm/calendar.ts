import { addDays, addMonths, addWeeks, eachDayOfInterval, endOfDay, endOfMonth, endOfWeek, format, isSameMonth, set, startOfDay, startOfMonth, startOfWeek } from "date-fns";

export type CalendarMode = "month" | "week" | "day";
export const CALENDAR_MODES: readonly CalendarMode[] = ["month", "week", "day"];

/** Weeks start on Monday, the same as the "This week" filter. */
const WEEK = { weekStartsOn: 1 } as const;
/** Activities have a start but no length, so each takes this much room. */
export const EVENT_MINUTES = 45;
const SNAP_MINUTES = 30;
const LAST_SLOT = 24 * 60 - SNAP_MINUTES;

export function calendarDays(mode: CalendarMode, date: Date): Date[] {
  if (mode === "day") return [startOfDay(date)];
  const from = mode === "month" ? startOfMonth(date) : date;
  const to = mode === "month" ? endOfMonth(date) : date;
  return eachDayOfInterval({ start: startOfWeek(from, WEEK), end: startOfDay(endOfWeek(to, WEEK)) });
}

export function calendarRange(days: Date[]) {
  return { from: startOfDay(days[0]).toISOString(), to: endOfDay(days[days.length - 1]).toISOString() };
}

export const stepCalendar = (mode: CalendarMode, date: Date, by: number) =>
  mode === "month" ? addMonths(startOfMonth(date), by) : mode === "week" ? addWeeks(date, by) : addDays(date, by);

export function calendarTitle(mode: CalendarMode, date: Date): string {
  if (mode === "month") return format(date, "MMMM yyyy");
  if (mode === "day") return format(date, "EEEE, d MMMM yyyy");
  const days = calendarDays("week", date);
  const [first, last] = [days[0], days[6]];
  return `${format(first, isSameMonth(first, last) ? "d" : first.getFullYear() === last.getFullYear() ? "d MMM" : "d MMM yyyy")} – ${format(last, "d MMM yyyy")}`;
}

/** The same time of day on another date. */
export const moveToDay = (value: string, day: Date) => {
  const from = new Date(value);
  return set(day, { hours: from.getHours(), minutes: from.getMinutes(), seconds: 0, milliseconds: 0 }).toISOString();
};

/** A time picked by its height in a day column, to the nearest half hour. */
export const moveToMinutes = (day: Date, minutes: number) => {
  const slot = Math.min(LAST_SLOT, Math.max(0, Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES));
  return set(day, { hours: Math.floor(slot / 60), minutes: slot % 60, seconds: 0, milliseconds: 0 }).toISOString();
};

export const minutesOfDay = (value: string) => { const date = new Date(value); return date.getHours() * 60 + date.getMinutes(); };

/** Puts activities that overlap side by side instead of on top of each other. */
export function layoutDay<T>(items: T[], startOf: (item: T) => number): Array<{ item: T; start: number; column: number; columns: number }> {
  const placed: Array<{ item: T; start: number; column: number; columns: number }> = [];
  let cluster: typeof placed = [];
  let ends: number[] = [];
  const close = () => { for (const entry of cluster) entry.columns = ends.length; cluster = []; ends = []; };
  for (const { item, start } of items.map((item) => ({ item, start: Math.min(startOf(item), 24 * 60 - EVENT_MINUTES) })).sort((a, b) => a.start - b.start)) {
    if (cluster.length > 0 && ends.every((end) => end <= start)) close();
    const free = ends.findIndex((end) => end <= start);
    const column = free === -1 ? ends.length : free;
    ends[column] = start + EVENT_MINUTES;
    const entry = { item, start, column, columns: 1 };
    cluster.push(entry);
    placed.push(entry);
  }
  close();
  return placed;
}
