import { CheckCircle2, Receipt } from "lucide-react";
import { Link } from "react-router-dom";
import type { Task, Tone } from "@/components/home/tasks";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const TONES: Record<Tone, string> = {
  warning: "bg-warning/15 text-amber-800",
  destructive: "bg-destructive/10 text-destructive",
  info: "bg-accent text-accent-foreground",
  neutral: "bg-muted text-muted-foreground",
};

export function NeedsYou({ tasks, hasInvoices }: { tasks: Task[]; hasInvoices: boolean }) {
  return (
    <Card className="panel-in p-4 sm:p-6" role="region" aria-labelledby="needs-you" style={{ animationDelay: "120ms" }}>
      <div className="flex items-center gap-2.5">
        <h2 id="needs-you" className="text-base font-semibold">Needs you</h2>
        {tasks.length > 0 && <span aria-label={`${tasks.length} things to do`} className="flex h-6 min-w-6 items-center justify-center rounded-md bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{tasks.length}</span>}
      </div>
      {!hasInvoices && (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
          <Receipt aria-hidden className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-semibold">No invoices yet</p>
          <p className="max-w-xs text-sm text-muted-foreground">Create one, and anything that needs you will show here.</p>
          <Button asChild size="sm" className="mt-2"><Link to="/app/invoices/new">Create your first invoice</Link></Button>
        </div>
      )}
      {tasks.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {tasks.map((task, index) => (
            <li key={task.key} className="panel-in" style={{ animationDelay: `${200 + index * 60}ms` }}>
              <Link to={task.to} className="group flex min-h-16 items-center gap-3 rounded-lg bg-muted/60 p-3 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-md", TONES[task.tone])}><task.icon aria-hidden className="h-[1.125rem] w-[1.125rem]" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{task.title}</span>
                  <span className="block truncate text-sm text-muted-foreground">{task.detail}</span>
                </span>
                <span className="shrink-0 rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium transition-colors group-hover:border-primary group-hover:bg-primary group-hover:text-primary-foreground">{task.action}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : hasInvoices && (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <CheckCircle2 aria-hidden className="h-6 w-6 text-success" />
          <p className="text-sm font-semibold">You’re all caught up</p>
          <p className="max-w-xs text-sm text-muted-foreground">Nothing needs you right now.</p>
        </div>
      )}
    </Card>
  );
}
