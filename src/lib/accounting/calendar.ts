import type { AccountingFiscalYear, AccountingPeriod } from "@/integrations/supabase/appSchema";
import type { Range } from "@/lib/accounting/ledger";

const two = (value: number) => String(value).padStart(2, "0");
export const isoDay = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const parse = (iso: string) => { const [year, month, day] = iso.slice(0, 10).split("-").map(Number); return new Date(year, month - 1, day); };
const addDays = (iso: string, days: number) => { const date = parse(iso); date.setDate(date.getDate() + days); return isoDay(date); };
const lastOfMonth = (iso: string) => { const date = parse(iso); return isoDay(new Date(date.getFullYear(), date.getMonth() + 1, 0)); };

export const dayWords = (iso: string) => parse(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const rangeWords = ({ from, to }: Range) => from.slice(0, 4) === to.slice(0, 4)
  ? `${parse(from).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} to ${dayWords(to)}` : `${dayWords(from)} to ${dayWords(to)}`;

/** “November 2026” for a whole month; otherwise the name it was given. */
export function monthName(period: Pick<AccountingPeriod, "name" | "starts_on" | "ends_on">, withYear = true) {
  const whole = period.starts_on.endsWith("-01") && period.ends_on === lastOfMonth(period.starts_on);
  return whole ? parse(period.starts_on).toLocaleDateString("en-GB", { month: "long", ...(withYear ? { year: "numeric" } : {}) }) : period.name;
}

export const PERIODS = [
  { id: "month", label: "This month" }, { id: "last-month", label: "Last month" }, { id: "quarter", label: "This quarter" },
  { id: "year", label: "This year" }, { id: "last-year", label: "Last year" }, { id: "dates", label: "Choose dates" },
] as const;
export type PeriodId = typeof PERIODS[number]["id"];

/** The company’s own financial year around a day, or the calendar year when none covers it. */
export function yearAround(years: readonly Pick<AccountingFiscalYear, "starts_on" | "ends_on">[], day: string): Range {
  const year = years.find((item) => item.starts_on <= day && item.ends_on >= day);
  return year ? { from: year.starts_on, to: year.ends_on } : { from: `${day.slice(0, 4)}-01-01`, to: `${day.slice(0, 4)}-12-31` };
}

export function periodRange(id: Exclude<PeriodId, "dates">, years: readonly Pick<AccountingFiscalYear, "starts_on" | "ends_on">[], today: string): Range {
  const now = parse(today);
  const month = (offset: number, length = 1): Range => ({ from: isoDay(new Date(now.getFullYear(), offset, 1)), to: isoDay(new Date(now.getFullYear(), offset + length, 0)) });
  if (id === "month") return month(now.getMonth());
  if (id === "last-month") return month(now.getMonth() - 1);
  if (id === "quarter") return month(Math.floor(now.getMonth() / 3) * 3, 3);
  const current = yearAround(years, today);
  return id === "year" ? current : yearAround(years, addDays(current.from, -1));
}

/** Month by month between two dates. */
export function monthsOf({ from, to }: Range): (Range & { label: string })[] {
  const months: (Range & { label: string })[] = [];
  for (let start = from; start <= to; start = addDays(lastOfMonth(start), 1)) {
    const end = lastOfMonth(start);
    months.push({ from: start, to: end < to ? end : to, label: parse(start).toLocaleDateString("en-GB", { month: "short" }) });
  }
  return months;
}

/** The open month an entry with this date belongs to, or why there is none. */
export function openPeriodFor(periods: readonly AccountingPeriod[], day: string): { period: AccountingPeriod | null; problem: string | null } {
  if (!day) return { period: null, problem: "Choose a date." };
  const period = periods.find((item) => item.starts_on <= day && item.ends_on >= day);
  if (!period) return { period: null, problem: `${parse(day).toLocaleDateString("en-GB", { month: "long", year: "numeric" })} is not in your accounts yet. A company admin can add the year in Accounting setup.` };
  if (period.status !== "open") return { period: null, problem: `${monthName(period)} is closed. Choose another date, or ask a company admin to reopen it in Accounting setup.` };
  return { period, problem: null };
}

/** The first month that is over but still open. */
export const monthToClose = (periods: readonly AccountingPeriod[], today: string) =>
  [...periods].sort((a, b) => a.starts_on.localeCompare(b.starts_on)).find((period) => period.status === "open" && period.ends_on < today) ?? null;

export type YearPlan = { year: AccountingFiscalYear | null; name: string; range: Range; months: { name: string; from: string; to: string }[] };

/** Months of a year that are still missing. A year split another way, such as by quarter, is left alone. */
function missingMonths(range: Range, periods: readonly AccountingPeriod[]) {
  return monthsOf(range).filter((month) => !periods.some((period) => period.starts_on <= month.to && period.ends_on >= month.from))
    .map(({ from, to }) => ({ name: parse(from).toLocaleDateString("en-GB", { month: "short", year: "numeric" }), from, to }));
}

/** The year to add next: first one that was only half added, then the year after the last. */
export function nextYearPlan(years: readonly AccountingFiscalYear[], periods: readonly AccountingPeriod[], today: string): YearPlan {
  const ordered = [...years].sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  for (const year of ordered) {
    const range = { from: year.starts_on, to: year.ends_on };
    const months = year.status === "open" ? missingMonths(range, periods) : [];
    if (months.length > 0) return { year, name: year.name, range, months };
  }
  const last = ordered.at(-1);
  const from = last ? addDays(last.ends_on, 1) : `${today.slice(0, 4)}-01-01`;
  const start = parse(from);
  const to = isoDay(new Date(start.getFullYear() + 1, start.getMonth(), start.getDate() - 1));
  const range = { from, to };
  const name = from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : `${from.slice(0, 4)}/${to.slice(2, 4)}`;
  return { year: null, name, range, months: missingMonths(range, periods) };
}

/** True from a month before the last year runs out, so new sales never wait for a missing year. */
export const yearRunsOut = (years: readonly AccountingFiscalYear[], today: string) =>
  years.length > 0 && !years.some((year) => year.ends_on >= addDays(today, 31));
