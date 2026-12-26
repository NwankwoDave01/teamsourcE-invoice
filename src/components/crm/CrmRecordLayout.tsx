import type { ReactNode } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** `id` tells apart facts that can share a label, such as a company's own fields. */
export type CrmFact = { id?: string; label: string; value: ReactNode };

/** One layout for every CRM record: who it is and what you can do, then details beside what happens next. */
export function CrmRecordLayout({ backTo, backLabel, title, badges, actions, facts, stageBar, next, tabs, children }: {
  backTo: string;
  backLabel: string;
  title: string;
  badges?: ReactNode;
  actions?: ReactNode;
  facts: CrmFact[];
  stageBar?: ReactNode;
  /** Left out for records that have no activities. */
  next?: ReactNode;
  tabs: Array<{ value: string; label: string; content: ReactNode }>;
  /** Details and related records. */
  children: ReactNode;
}) {
  return (
    <div>
      <CrmNavigation />
      <header className="space-y-4 border-b border-border bg-background px-4 py-5 md:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <Link to={backTo} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />{backLabel}</Link>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="min-w-0 break-words text-2xl font-semibold leading-tight text-foreground">{title}</h1>
              {badges}
            </div>
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
        <dl aria-label="Key facts" className="grid grid-cols-2 gap-x-6 gap-y-3 lg:flex lg:flex-wrap lg:gap-x-10">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="mt-0.5 break-words text-sm font-medium">{fact.value || "—"}</dd>
            </div>
          ))}
        </dl>
        {stageBar}
      </header>
      {/* Next activity leads on small screens and tops the right-hand column on large ones. */}
      <main className="grid gap-5 p-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-rows-[auto_1fr]">
        {next && <div className="min-w-0 lg:col-start-2">{next}</div>}
        <div className="min-w-0 space-y-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">{children}</div>
        <Tabs defaultValue={tabs[0]?.value} className="min-w-0 space-y-3 lg:col-start-2">
          <TabsList className="h-auto flex-wrap justify-start">
            {tabs.map((tab) => <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>)}
          </TabsList>
          {tabs.map((tab) => <TabsContent key={tab.value} value={tab.value}>{tab.content}</TabsContent>)}
        </Tabs>
      </main>
    </div>
  );
}

export function CrmDetailsCard({ title, facts, action, children }: { title: string; facts?: CrmFact[]; action?: ReactNode; children?: ReactNode }) {
  return (
    <Card>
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

export type CrmRelatedItem = { id: string; to: string; title: string; detail?: ReactNode };

export function CrmRelatedCard({ title, items, isLoading = false, isError = false, emptyMessage, action }: {
  title: string;
  items: CrmRelatedItem[];
  isLoading?: boolean;
  isError?: boolean;
  emptyMessage: string;
  action?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-2">
        <CardTitle className="text-base">{title}{items.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{items.length}</span>}</CardTitle>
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
                      <Link to={item.to} className="group flex items-center justify-between gap-3 py-2.5">
                        <span className="min-w-0 break-words font-medium group-hover:text-primary group-hover:underline">{item.title}</span>
                        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">{item.detail}<ChevronRight aria-hidden="true" className="h-4 w-4" /></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
      </CardContent>
    </Card>
  );
}

export function CrmNextActivityCard({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="border-primary/30">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3"><CardTitle className="text-base">Next activity</CardTitle>{action}</CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
