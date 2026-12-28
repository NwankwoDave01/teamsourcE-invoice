import { useState, type ReactNode } from "react";
import { Check, ChevronRight, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { CrmAttachmentsPanel } from "@/components/crm/CrmAttachmentsPanel";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCrmAttachments, useCrmNotes, type CrmRecordLink } from "@/hooks/useCrmEnterprise";
import { avatarClass, initialsOf } from "@/lib/crm/look";
import { dueWords } from "@/lib/crm/when";
import { cn } from "@/lib/utils";

/** `id` tells apart facts that can share a label, such as a company's own fields. */
export type CrmFact = { id?: string; label: string; value: ReactNode };

/** An outlined label on the blue panel. */
export function PanelPill({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap rounded-full border border-white/70 px-2.5 py-0.5 text-xs font-semibold">{children}</span>;
}

const WHITE_BUTTON = "h-8 bg-white text-primary hover:bg-white/90 focus-visible:ring-white";
const CLEAR_BUTTON = "h-8 text-white hover:bg-white/15 hover:text-white focus-visible:ring-white";

export interface CrmPanelNext {
  activity: { id: string; subject: string; due_at: string | null; activity_type?: string | null } | null;
  isLoading: boolean;
  isError: boolean;
  isSaving?: boolean;
  /** Left out when this person may not complete the activity. */
  onComplete?: (id: string) => void;
  /** Opens a form, or a page that has one. Left out when this person may not add activities. */
  plan?: { onClick: () => void } | { to: string };
  emptyMessage?: string;
}

function PanelNextStep({ activity, isLoading, isError, isSaving, onComplete, plan, emptyMessage = "Nothing planned yet." }: CrmPanelNext) {
  const due = activity?.due_at ? dueWords(activity.due_at) : null;
  const planButton = (label: string, className: string) => plan && ("to" in plan
    ? <Button asChild size="sm" variant="ghost" className={className}><Link to={plan.to}>{label}</Link></Button>
    : <Button type="button" size="sm" variant="ghost" className={className} onClick={plan.onClick}>{label}</Button>);
  return (
    <section aria-label="Next step" className="shrink-0 rounded-xl bg-white/10 p-4 text-sm lg:w-80">
      <h3 className="text-white/90">Next step</h3>
      {isLoading ? <p className="mt-1">Checking what is planned…</p>
        : isError ? <p role="alert" className="mt-1">What comes next couldn’t be loaded. Refresh the page to try again.</p>
          : !activity ? <>
            <p className="mt-1 break-words">{emptyMessage}</p>
            {plan && <div className="mt-3">{planButton("Plan a next step", cn(WHITE_BUTTON, "hover:text-primary"))}</div>}
          </> : <>
            <p className="mt-1 break-words text-base font-semibold">{activity.subject}</p>
            <p className="mt-0.5">
              <span className={cn(due?.state === "late" && "rounded bg-rose-100 px-1.5 py-0.5 text-xs font-semibold text-rose-900")}>{due?.label ?? "No date set"}</span>
              {activity.activity_type && <span className="text-white/90"> · {activity.activity_type}</span>}
            </p>
            {(onComplete || plan) && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {onComplete && <Button type="button" size="sm" className={WHITE_BUTTON} disabled={isSaving} onClick={() => onComplete(activity.id)}><Check className="mr-1 h-3.5 w-3.5" />Mark done</Button>}
                {planButton("Plan another", CLEAR_BUTTON)}
              </div>
            )}
          </>}
    </section>
  );
}

/** One layout for every CRM record: a blue panel saying who it is and what comes next, then what happened beside the details. */
export function CrmRecordLayout({ backTo, backLabel, title, avatar, pills, eyebrow, amount, line, actions, next, steps, below, history, link, canWrite, documents = true, children }: {
  backTo: string;
  backLabel: string;
  title: string;
  /** Shows initials beside a person or company. */
  avatar?: boolean;
  pills?: ReactNode;
  /** A few words beside the pills. */
  eyebrow?: ReactNode;
  amount?: string;
  /** How to reach them, or whose deal it is. */
  line?: ReactNode;
  actions?: ReactNode;
  /** Left out for records that have no activities. */
  next?: CrmPanelNext;
  steps?: ReactNode;
  /** Buttons between the panel and the details. */
  below?: ReactNode;
  /** What happened, newest first. Left out for records that have no activities. */
  history?: { count?: number; content: ReactNode };
  link: CrmRecordLink;
  canWrite?: boolean;
  documents?: boolean;
  /** Details and related records. */
  children: ReactNode;
}) {
  const [tab, setTab] = useState(history ? "activity" : "notes");
  const noteCount = useCrmNotes(link).data?.rows.length;
  const documentCount = useCrmAttachments(link, documents).data?.rows.length;
  const tabs = [
    ...(history ? [{ value: "activity", label: "What happened", count: history.count, content: history.content }] : []),
    { value: "notes", label: "Notes", count: noteCount, content: <CrmNotesPanel link={link} canWrite={canWrite} /> },
    ...(documents ? [{ value: "documents", label: "Documents", count: documentCount, content: <CrmAttachmentsPanel link={link} canWrite={canWrite} /> }] : []),
  ];
  return (
    <div>
      <PageHeader title={backLabel} breadcrumbs={[{ label: backLabel, href: backTo }, { label: title }]} actions={actions} />
      <CrmNavigation />
      <main className="flex flex-col gap-4 px-4 pb-6 pt-2 md:px-8">
        <section aria-label={title} className="panel-in rounded-2xl bg-gradient-brand p-5 text-white shadow-elegant-lg sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
            <div className="flex min-w-0 items-start gap-4">
              {avatar && <span aria-hidden className="hidden h-14 w-14 shrink-0 place-items-center rounded-full bg-white text-lg font-semibold text-primary sm:grid">{initialsOf(title)}</span>}
              <div className="min-w-0">
                {(pills || eyebrow) && <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm">{pills}{eyebrow && <span className="min-w-0 break-words">{eyebrow}</span>}</div>}
                <h2 className={cn("break-words font-semibold tracking-tight", amount ? "mt-2 text-lg" : "mt-1.5 text-2xl sm:text-3xl")}>{title}</h2>
                {amount && <p className="break-words text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">{amount}</p>}
                {line && <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/90 [&_a]:rounded [&_a]:underline-offset-4 hover:[&_a]:underline">{line}</div>}
              </div>
            </div>
            {next && <PanelNextStep {...next} />}
          </div>
          {steps}
        </section>
        {below}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
          <Tabs value={tab} onValueChange={setTab} className="min-w-0 rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-2.5">
              <TabsList className="h-auto max-w-full flex-wrap justify-start gap-1 bg-transparent p-0">
                {tabs.map((item) => (
                  <TabsTrigger key={item.value} value={item.value} className="h-9 gap-1.5 rounded-lg px-2 hover:bg-muted sm:px-3 data-[state=active]:bg-primary data-[state=active]:font-semibold data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">
                    {item.label}{Boolean(item.count) && <span className="text-xs tabular-nums">{item.count}</span>}
                  </TabsTrigger>
                ))}
              </TabsList>
              {canWrite !== false && tab !== "notes" && <Button type="button" size="sm" variant="ghost" className="text-primary hover:text-primary" onClick={() => setTab("notes")}><Plus className="mr-1 h-4 w-4" />Add a note</Button>}
            </div>
            {tabs.map((item) => <TabsContent key={item.value} value={item.value} className="mt-0 p-4 sm:p-5">{item.content}</TabsContent>)}
          </Tabs>
          <div className="min-w-0 space-y-4">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function CrmDetailsCard({ title, facts, action, children }: { title: string; facts?: CrmFact[]; action?: ReactNode; children?: ReactNode }) {
  return (
    <Card className="rounded-2xl">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3"><CardTitle className="text-base">{title}</CardTitle>{action}</CardHeader>
      <CardContent className="space-y-3 text-sm">
        {facts && facts.length > 0 && (
          <dl className="space-y-2.5">
            {facts.map((fact) => (
              <div key={fact.id ?? fact.label} className="flex items-start justify-between gap-4">
                <dt className="max-w-[60%] shrink-0 break-words text-muted-foreground">{fact.label}</dt>
                <dd className="min-w-0 break-words text-right">{fact.value || "—"}</dd>
              </div>
            ))}
          </dl>
        )}
        {children}
      </CardContent>
    </Card>
  );
}

export function CrmLongText({ label, children }: { label: string; children: string }) {
  return <div className="border-t pt-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 whitespace-pre-wrap break-words">{children}</p></div>;
}

export type CrmRelatedItem = { id: string; to: string; title: string; /** Said under the name. */ note?: string | null; avatar?: boolean; detail?: ReactNode };

export function CrmRelatedCard({ title, items, isLoading = false, isError = false, emptyMessage, action }: {
  title: string;
  items: CrmRelatedItem[];
  isLoading?: boolean;
  isError?: boolean;
  emptyMessage: string;
  action?: ReactNode;
}) {
  return (
    <Card className="rounded-2xl">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-2">
        <CardTitle className="text-base">{title}{items.length > 1 && <span className="ml-1.5 font-normal text-muted-foreground">{items.length}</span>}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="text-sm">
        {isError ? <p role="alert" className="text-destructive">This list couldn’t be loaded. Refresh the page to try again.</p>
          : isLoading ? <p className="text-muted-foreground">Loading…</p>
            : items.length === 0 ? <p className="text-muted-foreground">{emptyMessage}</p>
              : (
                <ul className="divide-y divide-border">
                  {items.map((item) => (
                    <li key={item.id}>
                      <Link to={item.to} className="group flex items-center gap-3 py-2.5">
                        {item.avatar && <span aria-hidden className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-semibold", avatarClass(item.title))}>{initialsOf(item.title)}</span>}
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium group-hover:text-primary group-hover:underline">{item.title}</span>
                          {item.note && <span className="block truncate text-xs text-muted-foreground">{item.note}</span>}
                        </span>
                        <span className="flex max-w-[55%] shrink-0 items-center gap-2 text-xs text-muted-foreground">{item.detail}<ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" /></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
      </CardContent>
    </Card>
  );
}
