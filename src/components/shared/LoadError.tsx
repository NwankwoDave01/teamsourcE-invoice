import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface LoadErrorProps {
  /** What failed, in plain words, e.g. "invoices". */
  subject: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

/** Replaces content that never loaded, so a failure is not mistaken for an empty or zero result. */
export function LoadError({ subject, onRetry, retrying = false, className }: LoadErrorProps) {
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center gap-3 px-6 py-12 text-center", className)}>
      <span className="inline-flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertTriangle className="h-5 w-5" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">Couldn’t load {subject}</p>
        <p className="max-w-sm text-sm text-muted-foreground">Your data hasn’t changed. Check your connection and try again.</p>
      </div>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={onRetry} disabled={retrying}>
          <RotateCw className={cn("h-4 w-4", retrying && "animate-spin")} aria-hidden />
          {retrying ? "Retrying…" : "Try again"}
        </Button>
      )}
    </div>
  );
}

/** Shown above data that is still on screen after a later refresh failed. */
export function RefreshFailedNotice({ subject, onRetry, retrying = false, className }: LoadErrorProps) {
  return (
    <div
      role="status"
      className={cn("flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm text-foreground", className)}
    >
      <span>Couldn’t refresh {subject}. The information below may be out of date.</span>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? "Retrying…" : "Try again"}
        </Button>
      )}
    </div>
  );
}
