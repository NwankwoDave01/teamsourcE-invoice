import type { CrmGrouping } from "@/lib/crm/listViews";
import type { CrmGroupCounts } from "./CrmChartView";

/** Says so when some records have no column, such as those of someone who left the company. */
export function CrmBoardNote({ counts, grouping, noun }: { counts?: CrmGroupCounts; grouping: CrmGrouping; noun: { one: string; many: string } }) {
  if (!counts) return null;
  const hidden = counts.total - grouping.groups.reduce((sum, group) => sum + (counts.counts[group.value ?? ""] ?? 0), 0);
  if (hidden <= 0) return null;
  const [what, them] = hidden === 1 ? [noun.one, "it"] : [noun.many, "them"];
  if (grouping.label === "Looked after by") return <p role="status" className="text-sm text-muted-foreground">{hidden} {what} {hidden === 1 ? "is" : "are"} looked after by someone who is no longer on your team. Use List view to give {them} to someone else.</p>;
  return <p role="status" className="text-sm text-muted-foreground">{hidden} {what} can’t be shown on this board because the {grouping.label.toLowerCase()} is no longer available. Use List view to see {them}.</p>;
}
