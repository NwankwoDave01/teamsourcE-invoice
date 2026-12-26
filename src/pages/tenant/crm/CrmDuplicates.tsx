import { useMemo, useState } from "react";
import { format } from "date-fns";
import { CheckCheck, Loader2 } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { CrmMergeDialog } from "@/components/crm/CrmMergeDialog";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmViewTabs } from "@/components/crm/CrmViewTabs";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useTeam } from "@/hooks/useCompanyData";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmDuplicates, useCrmMergeRecords } from "@/hooks/useCrmRecordCare";
import type { CrmMergeModule } from "@/lib/crm/mergeRecords";

const PAGE_SIZE = 10;
const joinReasons = (reasons: string[]) => reasons.length < 2 ? reasons.join("") : `${reasons.slice(0, -1).join(", ")} and ${reasons[reasons.length - 1]}`;

export default function CrmDuplicates() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const moduleKey: CrmMergeModule = searchParams.get("module") === "contacts" ? "contacts" : "leads";
  const access = useCrmAccess();
  const allowed = Boolean(access.data?.canCustomize);
  const members = useTeam().data?.members;
  const leads = useCrmDuplicates("leads", allowed);
  const contacts = useCrmDuplicates("contacts", allowed);
  const query = moduleKey === "leads" ? leads : contacts;
  const [page, setPage] = useState(1);
  const [mergeIds, setMergeIds] = useState<string[]>([]);

  const groups = query.data?.groups ?? [];
  const total = query.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const shown = groups.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const records = useCrmMergeRecords(moduleKey, shown.flatMap((group) => group.ids));
  const names = useMemo(() => new Map((members ?? []).map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const ownerName = (id: string | null) => id === null ? "Unassigned" : id === user?.id ? "Me" : names.get(id) ?? "Team member";

  if (access.data && !allowed) return <Navigate to="/app/crm" replace />;

  return (
    <div>
      <PageHeader title="Duplicates" description="Records that look like the same person or business. Nothing changes until you merge them." />
      <CrmNavigation />
      <main className="flex flex-col gap-3 p-6">
        <CrmViewTabs
          label="Record type"
          activeId={moduleKey}
          onSelect={(id) => { setSearchParams({ module: id }, { replace: true }); setPage(1); }}
          views={[{ id: "leads", name: "Leads", count: leads.data?.total }, { id: "contacts", name: "Contacts", count: contacts.data?.total }]}
        />
        {query.isLoading || access.isLoading ? (
          <Card className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Looking for duplicates</Card>
        ) : query.isError && !query.data ? (
          <Card><LoadError subject="duplicates" onRetry={() => void query.refetch()} retrying={query.isFetching} /></Card>
        ) : groups.length === 0 ? (
          <Card className="flex flex-col items-center gap-3 p-12 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><CheckCheck aria-hidden="true" className="h-5 w-5" /></span>
            <div>
              <h2 className="font-medium">No duplicate {moduleKey} found</h2>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">{moduleKey === "leads" ? "No two open leads share an email, phone number, TIN or name." : "No two contacts of the same account share an email, phone number or name."}</p>
            </div>
          </Card>
        ) : (
          <>
            {records.isError && !records.data && <Card><LoadError subject="these records" onRetry={() => void records.refetch()} retrying={records.isFetching} /></Card>}
            <ul className="flex flex-col gap-3">
              {shown.map((group) => (
                <li key={group.ids.join()}>
                  <Card className="overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2">
                      <p className="text-sm"><span className="font-medium">Same {joinReasons(group.reasons)}</span><span className="text-muted-foreground"> · {group.size} {moduleKey}</span></p>
                      <Button size="sm" variant="outline" disabled={!records.data} onClick={() => setMergeIds(group.ids)}>Review and merge</Button>
                    </div>
                    <div className="relative overflow-x-auto">
                      <table className="w-full min-w-[720px] table-fixed text-sm">
                        <thead className="sr-only"><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Owner</th><th scope="col">Created</th></tr></thead>
                        <tbody>
                          {group.ids.map((id) => {
                            const record = records.data?.get(id);
                            const detail = record && ("business_name" in record ? record.business_name : record.account_name);
                            return (
                              <tr key={id} className="border-b border-border last:border-0">
                                <td className="w-1/3 px-4 py-2">{record ? <><Link to={`/app/crm/${moduleKey}/${id}`} className="block truncate font-medium text-primary hover:underline">{record.full_name}</Link>{detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}</> : <span className="text-muted-foreground">Loading…</span>}</td>
                                <td className="truncate px-4 py-2 text-muted-foreground" title={record?.email ?? undefined}>{record && (record.email || "No email")}</td>
                                <td className="truncate px-4 py-2 text-muted-foreground">{record && (record.phone || "No phone")}</td>
                                <td className="truncate px-4 py-2 text-muted-foreground">{record && ownerName(record.assigned_user_id)}</td>
                                <td className="px-4 py-2 text-muted-foreground">{record && format(new Date(record.created_at), "MMM d, yyyy")}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {group.size > group.ids.length && <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">Showing the first {group.ids.length}. The rest appear here after you merge these.</p>}
                  </Card>
                </li>
              ))}
            </ul>
            {pageCount > 1 && (
              <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
                <Button size="sm" variant="outline" disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</Button>
                <span className="min-w-20 text-center tabular-nums">Page {current} of {pageCount}</span>
                <Button size="sm" variant="outline" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>Next</Button>
              </div>
            )}
            {total > groups.length && <p className="text-xs text-muted-foreground">{total.toLocaleString()} sets found. These are the {groups.length} strongest matches; more appear as you merge.</p>}
          </>
        )}
      </main>
      <CrmMergeDialog moduleKey={moduleKey} ids={mergeIds} ownerName={ownerName} onClose={() => setMergeIds([])} onMerged={() => undefined} />
    </div>
  );
}
