import { CalendarClock, Check, CheckCircle2, History, MessageSquareText } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export type CrmTimelineItem = {
  id: string;
  kind: "activity" | "stage_change" | "created" | "converted";
  title: string;
  description?: string | null;
  occurredAt: string;
  dueAt?: string | null;
  badge?: string | null;
  completed?: boolean;
  /** Offer "Mark done" on this open activity. */
  canComplete?: boolean;
};

function safeDate(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Date unavailable" : format(parsed, "MMM d, yyyy · h:mm a");
}

export function CrmTimeline({ items, emptyMessage, onComplete, isSaving = false }: {
  items: CrmTimelineItem[];
  emptyMessage: string;
  onComplete?: (id: string) => void;
  isSaving?: boolean;
}) {
  if (items.length === 0) {
    return <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">{emptyMessage}</CardContent></Card>;
  }

  return (
    <ol className="relative flex flex-col gap-0" aria-label="Record timeline">
      {items.map((item, index) => {
        const Icon = item.kind === "stage_change" ? History : item.kind === "created" || item.kind === "converted" ? CheckCircle2 : item.completed ? CheckCircle2 : MessageSquareText;
        return (
          <li key={`${item.kind}-${item.id}`} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-3 pb-6 last:pb-0">
            {index < items.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[0.9375rem] top-8 w-px bg-border" />}
            <span className="relative z-10 flex size-8 items-center justify-center rounded-full border bg-background text-muted-foreground">
              <Icon className="h-4 w-4" />
            </span>
            <div className="min-w-0 rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h3 className="font-medium">{item.title}</h3>
                  {item.badge && <Badge variant="outline">{item.badge}</Badge>}
                  {item.kind === "activity" && <Badge variant={item.completed ? "outline" : "secondary"}>{item.completed ? "Completed" : "Open"}</Badge>}
                </div>
                <time className="shrink-0 text-xs text-muted-foreground">{safeDate(item.occurredAt)}</time>
              </div>
              {item.description && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.description}</p>}
              {item.dueAt && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  {item.completed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <CalendarClock className="h-3.5 w-3.5" />}
                  Due {safeDate(item.dueAt)}
                </p>
              )}
              {onComplete && item.canComplete && !item.completed && (
                <Button type="button" size="sm" variant="outline" className="mt-3 flex h-8" disabled={isSaving} onClick={() => onComplete(item.id)}><Check className="mr-1 h-3.5 w-3.5" />Mark done</Button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
