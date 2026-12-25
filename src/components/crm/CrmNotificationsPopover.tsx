import { useNavigate } from "react-router-dom";
import { Bell, CheckCheck, Clock3 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useCrmNotifications, useMarkCrmNotificationRead } from "@/hooks/useCrmEnterprise";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";

export function CrmNotificationsPopover() {
  const navigate = useNavigate();
  const notificationsQuery = useCrmNotifications();
  const markRead = useMarkCrmNotificationRead();

  const rows = notificationsQuery.data?.rows ?? [];
  const migrationPending = Boolean(notificationsQuery.data?.migrationPending);
  const unreadCount = rows.filter((n) => !n.read_at).length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
          title="Notifications"
          className="relative h-9 w-9 text-muted-foreground hover:text-foreground"
        >
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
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
        <ScrollArea className="max-h-80">
          {migrationPending ? (
            <div className="space-y-1 p-4 text-center text-xs text-muted-foreground">
              <Clock3 className="mx-auto h-5 w-5 opacity-60" />
              <p className="font-medium text-foreground">Notifications await database migration</p>
              <p>Apply the Phase 7 CRM migration to enable live in-app notifications.</p>
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              You are all caught up. No notifications yet.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {rows.map((item) => {
                const isUnread = !item.read_at;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`flex w-full flex-col gap-0.5 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/60 ${
                      isUnread ? "bg-primary/5" : ""
                    }`}
                    onClick={() => {
                      if (isUnread) void markRead.mutateAsync(item.id);
                      if (item.link_path) navigate(item.link_path);
                    }}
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
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
