import { AlertCircle, CalendarClock, CircleDashed, Clock3 } from "lucide-react";
import type { CrmActivitySummary } from "@/integrations/supabase/appSchema";
import { getActivityMarker, type ActivityMarkerState } from "@/lib/crm/activityMarker";
import { cn } from "@/lib/utils";

const MARKER: Record<ActivityMarkerState, { icon: typeof Clock3; className: string; icons: string }> = {
  overdue: { icon: AlertCircle, className: "font-medium text-destructive", icons: "text-destructive" },
  today: { icon: Clock3, className: "font-medium text-foreground", icons: "text-warning" },
  scheduled: { icon: CalendarClock, className: "text-muted-foreground", icons: "text-success" },
  undated: { icon: CalendarClock, className: "text-muted-foreground", icons: "text-muted-foreground" },
  none: { icon: CircleDashed, className: "text-muted-foreground", icons: "text-warning" },
};

export function CrmActivityMarker({ summary, className }: { summary: CrmActivitySummary; className?: string }) {
  const marker = getActivityMarker(summary);
  const { icon: Icon, className: text, icons } = MARKER[marker.state];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-xs", text, className)} title={`Next activity: ${marker.label}`}>
      <Icon aria-hidden="true" className={cn("h-3.5 w-3.5 shrink-0", icons)} />
      <span className="sr-only">Next activity: </span>{marker.label}
    </span>
  );
}
