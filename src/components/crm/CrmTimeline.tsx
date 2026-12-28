import { Check } from "lucide-react";
import { format } from "date-fns";
import { CrmDue, CrmKindTile } from "@/components/crm/CrmLook";
import { Button } from "@/components/ui/button";
import { dueWords, shortDay } from "@/lib/crm/when";

export type CrmTimelineItem = {
  id: string;
  kind: "activity" | "stage_change" | "created" | "converted";
  title: string;
  description?: string | null;
  occurredAt: string;
  dueAt?: string | null;
  /** The type of activity, such as Call. */
  badge?: string | null;
  completed?: boolean;
  /** Offer "Mark done" on this open activity. */
  canComplete?: boolean;
};

const KINDS = { stage_change: "move", created: "added", converted: "customer" } as const;

function exactly(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : format(parsed, "d MMM yyyy, h:mm aaa");
}

export function CrmTimeline({ items, emptyMessage, onComplete, isSaving = false }: {
  items: CrmTimelineItem[];
  emptyMessage: string;
  onComplete?: (id: string) => void;
  isSaving?: boolean;
}) {
  if (items.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">{emptyMessage}</p>;
  return (
    <ol className="divide-y divide-border" aria-label="Record timeline">
      {items.map((item) => {
        const due = item.dueAt && !item.completed ? dueWords(item.dueAt) : null;
        return (
          <li key={`${item.kind}-${item.id}`} className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
            <CrmKindTile kind={item.kind === "activity" ? item.badge ?? "Note" : KINDS[item.kind]} />
            <div className="min-w-0 flex-1">
              <h3 className="break-words text-sm font-semibold">{item.title}</h3>
              {item.kind === "activity" && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {item.badge ?? "Activity"} · {item.completed ? "Done" : due ? <CrmDue state={due.state} label={due.label} title={exactly(item.dueAt!)} /> : "Not done yet"}
                </p>
              )}
              {item.description && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.description}</p>}
              {onComplete && item.canComplete && !item.completed && (
                <Button type="button" size="sm" variant="outline" className="mt-2 h-8" disabled={isSaving} onClick={() => onComplete(item.id)}><Check className="mr-1 h-3.5 w-3.5" />Mark done</Button>
              )}
            </div>
            <time dateTime={item.occurredAt} title={exactly(item.occurredAt)} className="shrink-0 text-xs text-muted-foreground">{shortDay(item.occurredAt) || "No date"}</time>
          </li>
        );
      })}
    </ol>
  );
}
