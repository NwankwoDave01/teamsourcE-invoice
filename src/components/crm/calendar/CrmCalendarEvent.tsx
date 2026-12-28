import { useState, type DragEvent } from "react";
import { format } from "date-fns";
import { Check, Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import type { CrmActivitySearchRow } from "@/integrations/supabase/appSchema";
import { ACTIVITY_TYPES, activityRecordName, activityRecordUrl, isActivityOverdue } from "@/lib/crm/activities";
import { activityDateLabel } from "@/lib/crm/activityMarker";
import { cn } from "@/lib/utils";

/** One activity on the calendar. Opening it shows the details and what can be done next. */
export function CrmCalendarEvent({ activity, compact, editable, ownerName, onEdit, onDragStart, onDragEnd }: {
  activity: CrmActivitySearchRow;
  compact: boolean;
  editable: boolean;
  ownerName: string;
  onEdit: () => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { markDone, isSaving } = useMarkActivityDone();
  const { icon: Icon, className } = ACTIVITY_TYPES[activity.activity_type];
  const overdue = isActivityOverdue(activity);
  const time = format(new Date(activity.due_at!), "h:mm a");
  const state = activity.completed_at ? "Done" : overdue ? "Overdue" : "Open";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* Not a button: Firefox does not let buttons be dragged. */}
        <div
          role="button"
          tabIndex={0}
          aria-label={`${activity.activity_type}: ${activity.subject}, ${time}, ${state}`}
          draggable={editable}
          onDragStart={(event) => { setOpen(false); onDragStart(event); }}
          onDragEnd={onDragEnd}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setOpen(true); } }}
          className={cn(
            "min-w-0 cursor-pointer overflow-hidden rounded border-l-[3px] px-1.5 text-xs text-foreground transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className, compact ? "flex items-center gap-1 py-0.5" : "h-full py-0.5",
            overdue && "border-l-destructive bg-destructive/10", activity.completed_at && "text-muted-foreground line-through opacity-70",
          )}
        >
          {compact ? <>
            <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
            <span className="min-w-0 truncate"><span className="tabular-nums text-muted-foreground">{format(new Date(activity.due_at!), "h:mm")}</span> {activity.subject}</span>
          </> : <>
            <p className="flex items-center gap-1 truncate font-medium"><Icon aria-hidden="true" className="h-3 w-3 shrink-0" /><span className="truncate">{activity.subject}</span></p>
            <p className="truncate text-[11px] text-muted-foreground">{time} · {activityRecordName(activity)}</p>
          </>}
        </div>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3 p-3" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start gap-2">
          <span className={cn("mt-0.5 rounded border-l-[3px] p-1.5", className)}><Icon aria-hidden="true" className="h-4 w-4" /></span>
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold">{activity.subject}</p>
            <p className={cn("text-xs text-muted-foreground", overdue && "font-medium text-destructive")}>{overdue && "Overdue · "}{activityDateLabel(activity.due_at)}</p>
          </div>
        </div>
        <dl className="grid grid-cols-[4rem_1fr] gap-x-2 gap-y-1 text-xs">
          <dt className="text-muted-foreground">For</dt><dd className="min-w-0 truncate"><Link className="text-primary hover:underline" to={activityRecordUrl(activity)}>{activityRecordName(activity)}</Link></dd>
          <dt className="text-muted-foreground">Owner</dt><dd className="truncate">{ownerName}</dd>
          {activity.completed_at && <><dt className="text-muted-foreground">Done</dt><dd>{activityDateLabel(activity.completed_at)}</dd></>}
        </dl>
        {activity.details && <p className="line-clamp-4 whitespace-pre-wrap break-words text-xs text-muted-foreground">{activity.details}</p>}
        {editable && (
          <div className="flex gap-2">
            {!activity.completed_at && <Button size="sm" className="h-8" disabled={isSaving} onClick={() => { setOpen(false); markDone(activity.id); }}><Check data-icon="inline-start" />Mark done</Button>}
            <Button size="sm" variant="outline" className="h-8" onClick={() => { setOpen(false); onEdit(); }}><Pencil data-icon="inline-start" />Edit</Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
