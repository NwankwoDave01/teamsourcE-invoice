import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CalendarDays, Check, CheckCheck, Clock3 } from "lucide-react";
import { format, formatDistanceToNow, isToday } from "date-fns";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmMyFollowUps } from "@/hooks/useCrmReminders";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import type { CrmInAppNotification } from "@/integrations/supabase/appSchema";
import { useCrmNotifications, useMarkCrmNotificationRead } from "@/hooks/useCrmEnterprise";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const noNotifications: CrmInAppNotification[] = [];

/** Pops a reminder up on screen when it arrives while the app is open. Earlier ones stay in the list. */
function useReminderToasts(rows: CrmInAppNotification[] | undefined, open: (item: CrmInAppNotification) => void) {
  const { companyId } = useAuth();
  const seen = useRef<{ companyId: string | null; ids: Set<string> } | null>(null);
  const openLatest = useRef(open);
  openLatest.current = open;
  useEffect(() => {
    if (!rows) return;
    const known = seen.current?.companyId === companyId ? seen.current.ids : null;
    seen.current = { companyId, ids: new Set([...(known ?? []), ...rows.map((row) => row.id)]) };
    if (!known) return;
    for (const item of rows) {
      if (known.has(item.id) || item.is_read || item.category !== "reminder") continue;
      toast(item.title, { id: item.id, description: item.body ?? undefined, duration: 20_000, action: { label: "Open", onClick: () => openLatest.current(item) } });
    }
  }, [rows, companyId]);
}

/** The bell: what this person still has to do today, then their notifications. */
export function CrmNotificationsPopover({ followUps = false }: { followUps?: boolean }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const notificationsQuery = useCrmNotifications();
  const markRead = useMarkCrmNotificationRead();

  const followUpsQuery = useCrmMyFollowUps(followUps);
  const { markDone, isSaving } = useMarkActivityDone();

  const rows = notificationsQuery.data?.rows ?? noNotifications;
  const migrationPending = Boolean(notificationsQuery.data?.migrationPending);
  const unreadCount = rows.filter((n) => !n.is_read).length;
  const due = followUpsQuery.data?.items ?? [];
  const now = new Date();
  const overdueCount = due.filter((item) => new Date(item.due) < now).length;
  const go = (to: string) => { setOpen(false); navigate(to); };
  const openNotification = (item: CrmInAppNotification) => {
    if (!item.is_read) void markRead.mutateAsync(item.id);
    if (item.route) go(item.route);
  };
  useReminderToasts(notificationsQuery.data?.rows, openNotification);
  const status = [unreadCount > 0 && `${unreadCount} unread`, overdueCount > 0 && `${overdueCount} overdue`].filter(Boolean).join(", ");

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next && followUps) void followUpsQuery.refetch(); }}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={status ? `Notifications (${status})` : "Notifications"}
          title="Notifications"
          className="relative h-9 w-9 text-muted-foreground hover:text-foreground"
        >
          <Bell className="h-4 w-4" />
          {unreadCount === 0 && overdueCount > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-destructive" />}
          {unreadCount > 0 && (
            <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(32rem,calc(100svh-5rem))] w-96 max-w-[calc(100vw-1rem)] flex-col p-0">
        <div className="min-h-0 overflow-y-auto">
        {followUps && followUpsQuery.data && (
          <section aria-label="Your follow-ups" className="border-b border-border">
            <div className="flex items-center justify-between px-3.5 py-2">
              <p className="text-sm font-semibold">Your follow-ups today</p>
              <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => go("/app/crm/activities?view=calendar")}><CalendarDays className="h-3.5 w-3.5" /> Calendar</Button>
            </div>
            {due.length === 0 ? <p className="px-3.5 pb-3 text-xs text-muted-foreground">Nothing due today, and nothing overdue.</p> : (
              <ul>
                {due.map((item) => {
                  const when = new Date(item.due);
                  const overdue = when < now;
                  return (
                    <li key={`${item.kind}:${item.id}`} className="flex items-center gap-1 px-1.5 hover:bg-muted/60">
                      <button type="button" className="min-w-0 flex-1 px-2 py-1.5 text-left" onClick={() => go(item.to)}>
                        <span className="block truncate text-xs font-medium">{item.title}</span>
                        <span className={cn("block text-[11px]", overdue ? "font-medium text-destructive" : "text-muted-foreground")}>{item.label} · {overdue && "overdue, "}{format(when, isToday(when) ? "h:mm a" : "MMM d, h:mm a")}</span>
                      </button>
                      {item.kind === "activity" && <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-success" disabled={isSaving} aria-label={`Mark ${item.title} done`} title="Mark done" onClick={() => markDone(item.id)}><Check className="h-4 w-4" /></Button>}
                    </li>
                  );
                })}
                {followUpsQuery.data.hasMore && <li className="px-3.5 py-2"><button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => go("/app/crm/activities")}>See all activities</button></li>}
              </ul>
            )}
          </section>
        )}
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <p className="text-sm font-semibold">Notifications</p>
          {unreadCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              disabled={markRead.isPending}
              onClick={() => void markRead.mutateAsync("all")}
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </Button>
          )}
        </div>
        <div>
          {migrationPending ? (
            <div className="space-y-1 p-4 text-center text-xs text-muted-foreground">
              <Clock3 className="mx-auto h-5 w-5 opacity-60" />
              <p className="font-medium text-foreground">Notifications aren’t available yet</p>
              <p>Ask your administrator.</p>
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              You are all caught up. No notifications yet.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {rows.map((item) => {
                const isUnread = !item.is_read;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`flex w-full flex-col gap-0.5 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/60 ${
                      isUnread ? "bg-primary/5" : ""
                    }`}
                    onClick={() => openNotification(item)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-foreground">{item.title}</span>
                      {isUnread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                    </div>
                    {item.body && <p className="line-clamp-2 text-xs text-muted-foreground">{item.body}</p>}
                    <span className="text-[10px] text-muted-foreground">
                      {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
