import { differenceInCalendarDays, format } from "date-fns";

const valid = (value: string | null | undefined): Date | null => {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Leaves the year out when it is close enough to be obvious. */
export function shortDay(value: string | Date | null, now = new Date()): string {
  const date = typeof value === "string" ? valid(value) : value;
  if (!date) return "";
  const near = Math.abs(differenceInCalendarDays(date, now)) < 180 || date.getFullYear() === now.getFullYear();
  return format(date, near ? "d MMM" : "d MMM yyyy");
}

export const fullDay = (value: string | null | undefined): string | null => {
  const date = valid(value);
  return date && format(date, "d MMM yyyy");
};

export type DueState = "late" | "today" | "later";

/** When something is due, the way a person would say it. */
export function dueWords(value: string, now = new Date()): { state: DueState; label: string } {
  const due = valid(value);
  if (!due) return { state: "later", label: "No date" };
  const days = differenceInCalendarDays(due, now);
  if (due < now) return { state: "late", label: days === 0 ? "Late today" : days === -1 ? "1 day late" : `${-days} days late` };
  const time = format(due, "h:mm aaa");
  if (days === 0) return { state: "today", label: `Today, ${time}` };
  if (days === 1) return { state: "later", label: `Tomorrow, ${time}` };
  return { state: "later", label: days < 180 ? format(due, "EEE d MMM") : format(due, "d MMM yyyy") };
}

/** How long ago something happened: "today", "yesterday", "5 days ago", then the date. */
export function agoWords(value: string | null, now = new Date()): string {
  const date = valid(value);
  if (!date) return "";
  const days = differenceInCalendarDays(now, date);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return days <= 30 ? `${days} days ago` : shortDay(date, now);
}

export const daysSince = (value: string, now = new Date()) => Math.max(0, differenceInCalendarDays(now, new Date(value)));
export const dayCount = (days: number) => days < 1 ? "Less than a day" : `${days} ${days === 1 ? "day" : "days"}`;
