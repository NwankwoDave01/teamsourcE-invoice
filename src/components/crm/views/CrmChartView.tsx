import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { LoadError } from "@/components/shared/LoadError";
import { Card } from "@/components/ui/card";
import type { CrmGroup, CrmGrouping } from "@/lib/crm/listViews";
import { CrmGroupBySelect } from "./CrmGroupBySelect";

export interface CrmGroupCounts {
  /** Records per group value; the empty key holds records where the field is not set. */
  counts: Record<string, number>;
  total: number;
}

/** How many records fall in each group, as bars that open the matching list. */
export function CrmChartView({ noun, grouping, groupings, onGroupingChange, query, sortBars = false, canOpen, onOpen, empty }: {
  noun: { one: string; many: string };
  grouping: CrmGrouping;
  groupings: CrmGrouping[];
  onGroupingChange: (key: string) => void;
  query: { data?: CrmGroupCounts; isLoading: boolean; isError: boolean; isFetching: boolean; refetch: () => unknown };
  /** Largest first. Leave off when the groups have an order of their own, such as stages. */
  sortBars?: boolean;
  canOpen: (group: CrmGroup) => boolean;
  onOpen: (group: CrmGroup) => void;
  empty: ReactNode;
}) {
  const total = query.data?.total ?? 0;
  const bars: Array<CrmGroup & { count: number; isOther?: boolean }> = grouping.groups.map((group) => ({ ...group, count: query.data?.counts[group.value ?? ""] ?? 0 }));
  if (sortBars) bars.sort((a, b) => b.count - a.count);
  // Records in a group that is no longer offered, such as someone who left, still count.
  const other = total - bars.reduce((sum, bar) => sum + bar.count, 0);
  if (other > 0) bars.push({ value: "__other__", label: "Other", count: other, isOther: true });
  const largest = Math.max(1, ...bars.map((bar) => bar.count));

  return (
    <Card className="p-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{noun.many.charAt(0).toUpperCase() + noun.many.slice(1)} by {grouping.label.toLowerCase()}{query.data && <span className="ml-2 font-normal text-muted-foreground">{total} in total</span>}</h2>
        <CrmGroupBySelect value={grouping.key} groupings={groupings} onChange={onGroupingChange} />
      </div>
      {query.isLoading ? <p className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading chart</p>
        : query.isError && !query.data ? <LoadError subject="this chart" onRetry={() => void query.refetch()} retrying={query.isFetching} />
          : total === 0 ? empty
            : (
              <ul className="space-y-1">
                {bars.map((bar) => {
                  const share = Math.round((bar.count / total) * 100);
                  const clickable = !bar.isOther && bar.count > 0 && canOpen(bar);
                  const summary = `${bar.label}: ${bar.count} ${bar.count === 1 ? noun.one : noun.many}, ${share}% of the total`;
                  const content = <>
                    <span className="truncate text-left text-sm">{bar.label}</span>
                    <span className="flex h-5 items-center border-l border-border">
                      <span className="h-3.5 rounded-r bg-primary transition-[width,opacity] duration-300 group-hover:opacity-80 motion-reduce:transition-none" style={{ width: `${(bar.count / largest) * 100}%` }} />
                    </span>
                    <span className="text-right text-sm font-medium tabular-nums">{bar.count}<span className="ml-1.5 inline-block w-10 font-normal text-muted-foreground">{share}%</span></span>
                  </>;
                  const layout = "group grid w-full grid-cols-[minmax(6rem,11rem)_minmax(0,1fr)_5.5rem] items-center gap-3 rounded-md px-2 py-1.5";
                  return (
                    <li key={bar.value ?? ""} title={summary}>
                      {clickable
                        ? <button type="button" aria-label={`${summary}. Show them`} onClick={() => onOpen(bar)} className={`${layout} hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>{content}</button>
                        : <div className={layout}>{content}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
    </Card>
  );
}
