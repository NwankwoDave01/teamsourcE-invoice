import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, Clock3, Loader2, RotateCw } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useWaitingForAccounting } from "@/hooks/useAccountingSwitch";
import { bringInEarlier, retryWaiting, type WaitingItem } from "@/lib/accounting/waiting";
import { formatCurrency } from "@/lib/format";

const nextTry = (value: string) => new Date(value).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** What accounting has not taken in yet, and why. */
export default function AccountingWaiting() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError, isFetching, refetch } = useWaitingForAccounting();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["accounting"] });
  const retry = useMutation({
    mutationFn: (item: WaitingItem) => retryWaiting(companyId as string, item),
    onSuccess: () => toast.success("We'll try again within a minute"),
    onError: (error) => toast.error(error.message),
    onSettled: refresh,
  });
  const bringIn = useMutation({
    mutationFn: () => bringInEarlier(companyId as string),
    onSuccess: (count) => toast.success(`${count} ${count === 1 ? "invoice" : "invoices"} added to the list`),
    onError: (error) => toast.error(error.message),
    onSettled: refresh,
  });

  const items = data?.items ?? [];
  const groups = [
    { title: "Needs you", note: "Fix the reason shown, then press Try again.", items: items.filter((item) => item.stuck) },
    { title: "On the way", note: "These go in by themselves.", items: items.filter((item) => !item.stuck) },
  ].filter((group) => group.items.length > 0);

  return (
    <div>
      <PageHeader title="Waiting for accounting" description="Signed invoices and payments that are not in your accounts yet. The invoices themselves are not affected." />
      <div className="space-y-6 p-4 md:p-6">
        {isError && data && <RefreshFailedNotice subject="the list" onRetry={() => void refetch()} retrying={isFetching} />}
        {isLoading ? <Card className="flex items-center justify-center py-12 text-sm text-muted-foreground shadow-elegant-sm"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading…</Card>
          : !data ? <Card className="shadow-elegant-sm"><LoadError subject="the list" onRetry={() => void refetch()} retrying={isFetching} /></Card>
          : groups.length === 0 ? (
            <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center shadow-elegant-sm">
              <CheckCircle2 aria-hidden="true" className="h-8 w-8 text-success" />
              <p className="font-semibold">Nothing is waiting</p>
              <p className="max-w-md text-sm text-muted-foreground">New signed invoices and payments are added to your accounts by themselves.</p>
            </Card>
          ) : groups.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <div className="mb-3 flex flex-wrap items-baseline gap-x-3"><h2 className="text-base font-semibold">{group.title} <span className="font-normal text-muted-foreground">({group.items.length})</span></h2><p className="text-sm text-muted-foreground">{group.note}</p></div>
              <Card className="shadow-elegant-sm">
                <ul className="divide-y divide-border">
                  {group.items.map((item, index) => {
                    const Icon = item.stuck ? CircleAlert : Clock3;
                    return (
                      <li key={item.key} className="row-in flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
                        <div className="flex min-w-0 gap-3">
                          <Icon aria-hidden="true" className={item.stuck ? "mt-0.5 h-4 w-4 shrink-0 text-warning" : "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"} />
                          <div className="min-w-0 text-sm">
                            <Link to={`/app/invoices/${item.invoiceId}`} className="font-semibold hover:underline">{item.title}</Link>
                            <p className="text-muted-foreground">{item.customer} · <span className="tabular-nums">{formatCurrency(item.amount, item.currency)}</span></p>
                            <p className="mt-1.5 font-medium">{item.reason}</p>
                            <p className="text-muted-foreground">{item.fix}{item.link && <> <Link to={item.link.to} className="font-medium text-primary hover:underline">{item.link.label}</Link></>}</p>
                          </div>
                        </div>
                        {item.stuck && (
                          <div className="flex shrink-0 items-center gap-3 pl-7 sm:flex-col sm:items-end sm:pl-0">
                            <Button type="button" size="sm" variant="outline" className="gap-1.5" aria-label={`Try again: ${item.title}`} disabled={retry.isPending} onClick={() => retry.mutate(item)}>
                              <RotateCw className={retry.isPending && retry.variables?.key === item.key ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />Try again
                            </Button>
                            {item.nextTry && <p className="text-xs text-muted-foreground">Next try {nextTry(item.nextTry)}</p>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}

        {data && data.leftOut > 0 && (
          <Card className="flex flex-col items-start justify-between gap-3 p-4 shadow-elegant-sm sm:flex-row sm:items-center">
            <div className="text-sm">
              <p className="font-semibold">{data.leftOut} earlier {data.leftOut === 1 ? "invoice was" : "invoices were"} left out</p>
              <p className="text-muted-foreground">They were signed before your accounts started collecting invoices. Bring them in only if they are real sales, because entries can't be deleted from the accounts, only reversed.</p>
            </div>
            <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={bringIn.isPending} onClick={() => bringIn.mutate()}>{bringIn.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Bring them in</Button>
          </Card>
        )}
      </div>
    </div>
  );
}
