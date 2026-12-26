import type { CrmGrouping } from "@/lib/crm/listViews";
import type { CrmGroupCounts } from "./CrmChartView";

/** Says so when some records have no column, such as those of someone who left the company. */
export function CrmBoardNote({ counts, grouping, noun }: { counts?: CrmGroupCounts; grouping: CrmGrouping; noun: { one: string; many: string } }) {
  if (!counts) return null;
  const hidden = counts.total - grouping.groups.reduce((sum, group) => sum + (counts.counts[group.value ?? ""] ?? 0), 0);
  if (hidden <= 0) return null;
  return <p role="status" className="text-sm text-muted-foreground">{hidden} {hidden === 1 ? noun.one : noun.many} can’t be shown on this board because the {grouping.label.toLowerCase()} is no longer available. Use List view to see {hidden === 1 ? "it" : "them"}.</p>;
}
