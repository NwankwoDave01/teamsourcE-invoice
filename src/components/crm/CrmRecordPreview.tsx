import { useContext, type ReactNode } from "react";
import { ArrowUpRight, CalendarClock, Check, Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import { CrmPreviewInlineContext } from "@/components/crm/views/crmPreviewMode";
import { activityDateLabel } from "@/lib/crm/activityMarker";
import type { CrmFact } from "@/components/crm/CrmRecordLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export type CrmPreviewActivity = { id: string; subject: string; activity_type: string | null; due_at: string | null };
export type CrmPreviewEvent = { id: string; title: string; detail?: string | null; at: string };

export function CrmNextActivity({ activity, isLoading, isError, isSaving, onComplete, emptyMessage = "Nothing planned yet." }: {
  activity: CrmPreviewActivity | null;
  isLoading: boolean;
  isError: boolean;
  isSaving?: boolean;
  /** Left out when this person may not complete the activity. */
  onComplete?: (id: string) => void;
  emptyMessage?: ReactNode;
}) {
  if (isLoading) return <p className="text-sm text-muted-foreground">Checking planned activities…</p>;
  if (isError) return <p role="alert" className="text-sm text-destructive">Planned activities couldn’t be loaded.</p>;
  if (!activity) return <p className="text-sm text-muted-foreground">{emptyMessage}</p>;
  const overdue = activity.due_at !== null && new Date(activity.due_at) < new Date();
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border bg-muted/30 p-3">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium">{activity.subject}</p>
        <p className={`mt-1 inline-flex items-center gap-1.5 text-xs ${overdue ? "font-medium text-destructive" : "text-muted-foreground"}`}>
          <CalendarClock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {overdue && "Overdue · "}{activityDateLabel(activity.due_at)}
        </p>
        {activity.activity_type && <Badge variant="secondary" className="ml-2 text-[10px]">{activity.activity_type}</Badge>}
      </div>
      {onComplete && (
        <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={isSaving} onClick={() => onComplete(activity.id)}>
          <Check className="mr-1 h-3.5 w-3.5" />Mark done
        </Button>
      )}
    </div>
  );
}

export function CrmRecordPreview({ open, onClose, kind, title, badge, href, facts, actions, next, recent, children }: {
  open: boolean;
  onClose: () => void;
  kind: string;
  title: string;
  badge?: ReactNode;
  href: string;
  facts: CrmFact[];
  actions?: ReactNode;
  /** Left out for records that have no activities. */
  next?: ReactNode;
  recent?: { isLoading: boolean; isError: boolean; events: CrmPreviewEvent[] };
  children?: ReactNode;
}) {
  const inline = useContext(CrmPreviewInlineContext);
  const buttons = (
    <div className="flex flex-wrap items-center gap-2 pt-2">
      <Button asChild size="sm" className="h-8"><Link to={href}>Open full record<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Link></Button>
      {actions}
    </div>
  );
  const body = <>
    {next && <section aria-label="Next activity" className="space-y-2">
      <h3 className="text-sm font-semibold">Next activity</h3>
      {next}
    </section>}
    <section aria-label="Key facts" className="space-y-2">
      <h3 className="text-sm font-semibold">Key facts</h3>
      <dl className="divide-y divide-border rounded-md border text-sm">
        {facts.map((fact) => (
          <div key={fact.id ?? fact.label} className="flex items-start justify-between gap-4 px-3 py-2">
            <dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
            <dd className="min-w-0 break-words text-right">{fact.value || "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
    {recent && <section aria-label="Recent activity" className="space-y-2">
      <h3 className="text-sm font-semibold">Recent activity</h3>
      {recent.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity</p>
        : recent.isError ? <p role="alert" className="text-sm text-destructive">Recent activity couldn’t be loaded.</p>
          : recent.events.length === 0 ? <p className="text-sm text-muted-foreground">No activity recorded yet.</p>
            : (
              <ul className="space-y-3">
                {recent.events.slice(0, 5).map((event) => (
                  <li key={event.id} className="border-l-2 border-border pl-3">
                    <p className="break-words text-sm">{event.title}</p>
                    <p className="text-xs text-muted-foreground">{[event.detail, format(new Date(event.at), "MMM d, yyyy")].filter(Boolean).join(" · ")}</p>
                  </li>
                ))}
              </ul>
            )}
    </section>}
    {children}
  </>;

  if (inline) {
    return (
      <section aria-label={title}>
        <header className="space-y-1 border-b px-6 py-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">{kind}{badge}</div>
          <h2 className="break-words text-lg font-semibold leading-tight">{title}</h2>
          {buttons}
        </header>
        <div className="max-w-2xl space-y-6 px-6 py-5">{body}</div>
      </section>
    );
  }
  return (
    // Not modal: the list stays usable, so clicking another row swaps the record shown here.
    <Sheet modal={false} open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        className="flex w-full flex-col gap-0 overflow-hidden border-l p-0 sm:max-w-md"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <SheetHeader className="space-y-1 border-b px-5 py-4 pr-12 text-left">
          <div className="flex items-center gap-2"><SheetDescription>{kind}</SheetDescription>{badge}</div>
          <SheetTitle className="break-words text-lg leading-tight">{title}</SheetTitle>
          {buttons}
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">{body}</div>
      </SheetContent>
    </Sheet>
  );
}
