import { useEffect, useMemo, useState } from "react";
import { Check, Clock3, Loader2, Pencil, Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useBulkUpdateCrmActivities } from "@/hooks/useCrmBulkActions";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmActivityCalendar } from "@/components/crm/calendar/CrmActivityCalendar";
import { CrmEditableCell } from "@/components/crm/CrmEditableCell";
import { CrmListEmpty } from "@/components/crm/CrmListParts";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmViewSwitcher } from "@/components/crm/views/CrmViewSwitcher";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmActivity, useUpdateCrmActivity } from "@/hooks/useCrm";
import { useCrmListView } from "@/hooks/useCrmListView";
import { useCrmActivitiesPage } from "@/hooks/useCrmPagedLists";
import type { CrmActivitySearchRow } from "@/integrations/supabase/appSchema";
import { activityRecordName, activityRecordUrl, isActivityOverdue, toLocalInput } from "@/lib/crm/activities";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import type { CrmListView } from "@/lib/crm/listViews";

const ACTIVITY_VIEWS: readonly CrmListView[] = ["list", "calendar"];
const emptyActivities: CrmActivitySearchRow[] = [];
function activityDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : format(date, "MMM d, yyyy · h:mm a");
}

export default function CrmActivities() {
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const assignmentTargetsQuery = useCrmAssignmentTargets("crm.leads.assign");
  const [searchParams, setSearchParams] = useSearchParams();
  const initialLeadId = searchParams.get("lead") ?? undefined;
  const initialContactId = searchParams.get("contact") ?? undefined;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CrmActivitySearchRow | null>(null);
  const [newDueAt, setNewDueAt] = useState<string>();
  const [view, setView] = useCrmListView("activities", "list", ACTIVITY_VIEWS);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.activities.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("activities"));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<"__none__" | "complete" | "reopen">("__none__");
  const [bulkOwner, setBulkOwner] = useState<string>("__unchanged__");
  const [bulkDueAt, setBulkDueAt] = useState<string>("");

  const activitiesQuery = useCrmActivitiesPage({ search, filters, sort, page, pageSize, enabled: view === "list" });
  const teamQuery = useTeam();
  const createActivity = useCreateCrmActivity();
  const updateActivity = useUpdateCrmActivity();
  const bulkUpdate = useBulkUpdateCrmActivities();

  const activities = activitiesQuery.data?.rows ?? emptyActivities;
  const totalCount = activitiesQuery.data?.totalCount ?? 0;
  const pageCount = activitiesQuery.data?.pageCount ?? 1;
  const isCompanyAdmin = roles.includes("company_admin");
  const isStaffUser = roles.includes("staff_user");
  const isFinanceOfficer = roles.includes("finance_officer");
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const isCrmAdmin = Boolean(crmAccess.data?.isCrmAdmin) || crmProfiles.includes("crm_admin");
  const isSalesManager = crmProfiles.includes("sales_manager");
  const assignmentTargets = assignmentTargetsQuery.data ?? [];
  const canAssign = isCompanyAdmin || isCrmAdmin || assignmentTargets.length > 0;

  const canCreateLeadActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile));
  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer || crmProfiles.includes("crm_admin");
  const canCreateContactActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const canOpenActivityDialog = canCreateLeadActivity || canCreateCustomerActivity || canCreateContactActivity;

  const openBlank = () => { setEditing(null); setNewDueAt(undefined); setDialogOpen(true); };
  useEffect(() => {
    if ((initialLeadId && canCreateLeadActivity) || (initialContactId && canCreateContactActivity)) {
      openBlank();
    } else if (searchParams.get("create") === "1" && canOpenActivityDialog) {
      openBlank();
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [initialLeadId, initialContactId, canCreateLeadActivity, canCreateContactActivity, canOpenActivityDialog, searchParams, setSearchParams]);

  // The calendar button in the top bar opens this page on the calendar.
  const requestedView = searchParams.get("view");
  useEffect(() => {
    if (!requestedView) return;
    const wanted = ACTIVITY_VIEWS.find((item) => item === requestedView);
    if (wanted) setView(wanted);
    const next = new URLSearchParams(searchParams);
    next.delete("view");
    setSearchParams(next, { replace: true });
  }, [requestedView, searchParams, setSearchParams, setView]);

  const dynamicOptions = useMemo(() => ({
    users: [
      ...(teamQuery.data?.members ?? []).map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
      ...(!canAssign && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [teamQuery.data?.members, canAssign, user]);
  const memberNames = useMemo(() => new Map((teamQuery.data?.members ?? []).map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [teamQuery.data?.members]);
  const loading = activitiesQuery.isLoading;

  useEffect(() => {
    if (!activitiesQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [activitiesQuery.isLoading, page, pageCount]);
  useEffect(() => { setSelectedIds([]); }, [page, pageSize, search, filters, sort, view]);

  // Fix D7: tighten completion visibility to owner, creator, admin, crm_admin, or sales_manager
  const canEditActivity = (activity: CrmActivitySearchRow) =>
    isCompanyAdmin
    || isCrmAdmin
    || isSalesManager
    || activity.assigned_user_id === user?.id
    || (isFinanceOfficer && activity.created_by === user?.id);

  const selectableIds = activities.filter(canEditActivity).slice(0, 50).map((a) => a.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));

  const ownerName = (id: string | null) => !id ? "Unassigned" : id === user?.id ? "Me" : memberNames.get(id) ?? "Team member";
  const openCreate = (dueAt?: string) => { setEditing(null); setNewDueAt(dueAt); setDialogOpen(true); };
  const openEdit = (activity: CrmActivitySearchRow) => { setEditing(activity); setDialogOpen(true); };
  const saveActivity = async (input: Parameters<typeof createActivity.mutateAsync>[0], activityId?: string) => {
    try {
      if (activityId) {
        const { activity_type, subject, details, due_at } = input;
        await updateActivity.mutateAsync({ id: activityId, activity_type, subject, details, due_at, ...("remind_before_minutes" in input ? { remind_before_minutes: input.remind_before_minutes } : {}) });
      } else await createActivity.mutateAsync(input);
      toast.success(activityId ? "Activity updated" : "Activity saved");
    }
    catch (error) { throw new Error(error instanceof Error ? error.message : "Activity could not be saved."); }
  };
  const markComplete = async (id: string) => {
    try { await updateActivity.mutateAsync({ id, completed_at: new Date().toISOString() }); toast.success("Follow-up completed"); }
    catch (error) { toast.error("Follow-up could not be updated", { description: error instanceof Error ? error.message : "Try again." }); }
  };

  const runBulkApply = async () => {
    if (selectedIds.length === 0) return;
    if (bulkAction === "__none__" && bulkOwner === "__unchanged__" && !bulkDueAt) return;
    try {
      const updated = await bulkUpdate.mutateAsync({
        activityIds: selectedIds,
        markComplete: bulkAction === "__none__" ? null : bulkAction === "complete",
        updateAssignee: bulkOwner !== "__unchanged__",
        assignedUserId: bulkOwner === "__unassigned__" || bulkOwner === "__unchanged__" ? null : bulkOwner,
        dueAt: bulkDueAt ? new Date(bulkDueAt).toISOString() : undefined,
      });
      toast.success(`${updated} activit${updated === 1 ? "y" : "ies"} updated.`);
      setSelectedIds([]);
      setBulkAction("__none__");
      setBulkOwner("__unchanged__");
      setBulkDueAt("");
    } catch (error) {
      toast.error("Bulk activity update failed", { description: error instanceof Error ? error.message : "Check permissions and try again." });
    }
  };

  const createAction = canOpenActivityDialog ? <Button size="sm" onClick={() => openCreate()}><Plus data-icon="inline-start" />Log activity</Button> : undefined;

  return (
    <div>
      <PageHeader title="Activities & follow-ups" description="Calls, emails, meetings, notes and next steps for every record." actionsInToolbar actions={createAction} />
      <CrmNavigation />
      <CrmListMain listKey="activities" openFrom={1680}
        before={activitiesQuery.isError && activitiesQuery.data && <RefreshFailedNotice subject="activities" onRetry={() => void activitiesQuery.refetch()} retrying={activitiesQuery.isFetching} />}
        toolbar={
        <CrmSavedViewsToolbar
          moduleKey="activities"
          search={search}
          onSearchChange={(value) => { setSearch(value); setPage(1); }}
          searchPlaceholder="Filter activities…"
          filters={filters}
          onFiltersChange={(value) => { setFilters(value); setPage(1); }}
          sort={sort}
          onSortChange={(value) => { setSort(value); setPage(1); }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={setVisibleColumns}
          showColumnSelector={false}
          dynamicOptions={dynamicOptions}
          action={createAction}
          showSort={view === "list"}
        >
          <CrmViewSwitcher value={view} views={ACTIVITY_VIEWS} onChange={setView} />
        </CrmSavedViewsToolbar>
        }
      >
            {selectedIds.length > 0 && (
              <Card className="flex flex-wrap items-center gap-2 p-3">
                <span className="mr-1 text-sm font-medium">{selectedIds.length} selected (max 50)</span>
                <Select value={bulkAction} onValueChange={(v) => setBulkAction(v as "__none__" | "complete" | "reopen")}>
                  <SelectTrigger className="h-9 w-40" aria-label="Bulk activity status"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Status…</SelectItem>
                    <SelectItem value="complete">Mark Complete</SelectItem>
                    <SelectItem value="reopen">Reopen</SelectItem>
                  </SelectContent>
                </Select>
                {canAssign && (
                  <Select value={bulkOwner} onValueChange={setBulkOwner}>
                    <SelectTrigger className="h-9 w-44" aria-label="Bulk activity owner"><SelectValue placeholder="Owner" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__unchanged__">Owner…</SelectItem>
                      <SelectItem value="__unassigned__">Unassigned</SelectItem>
                      {assignmentTargets.map((m) => (
                        <SelectItem key={m.user_id} value={m.user_id}>{m.display_name || "Team member"}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Input
                  type="datetime-local"
                  value={bulkDueAt}
                  onChange={(e) => setBulkDueAt(e.target.value)}
                  className="h-9 w-48"
                  aria-label="Reschedule due date"
                />
                <Button size="sm" disabled={(bulkAction === "__none__" && bulkOwner === "__unchanged__" && !bulkDueAt) || bulkUpdate.isPending} onClick={() => void runBulkApply()}>
                  Apply
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear</Button>
              </Card>
            )}

            {view === "calendar" ? (
              <CrmActivityCalendar search={search} filters={filters} canEdit={canEditActivity} canCreate={canOpenActivityDialog} ownerName={ownerName} onCreate={openCreate} onEdit={openEdit} />
            ) : <Card className="overflow-hidden" role="region" aria-label="Activity history">
              {loading ? <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activities</div>
                : activitiesQuery.isError && !activitiesQuery.data ? <LoadError subject="activities" onRetry={() => void activitiesQuery.refetch()} retrying={activitiesQuery.isFetching} />
                  : activities.length === 0 ? (
                    <CrmListEmpty
                      icon={Clock3}
                      noun="activities"
                      filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
                      description="Calls, emails, meetings, notes and follow-up tasks appear here."
                      onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); }}
                      action={canOpenActivityDialog ? <Button size="sm" onClick={() => openCreate()}><Plus data-icon="inline-start" />Log first activity</Button> : undefined}
                    />
                  ) : (
                    <div className="relative overflow-x-auto">
                      <table className="w-full min-w-[820px] text-sm">
                        <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                          <tr>
                            <th scope="col" className="w-10 px-3 py-2 [&>button]:block">
                              <Checkbox
                                checked={allSelected}
                                disabled={selectableIds.length === 0}
                                onCheckedChange={(checked) => setSelectedIds(checked ? [...selectableIds] : [])}
                                aria-label="Select up to 50 editable activities on this page"
                              />
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">Activity</th>
                            <th scope="col" className="px-3 py-2 font-medium">Related to</th>
                            <th scope="col" className="px-3 py-2 font-medium">Due</th>
                            <th scope="col" className="px-3 py-2 font-medium">Owner</th>
                            <th scope="col" className="px-3 py-2 font-medium">Status</th>
                            <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {activities.map((activity) => {
                            const relatedName = activityRecordName(activity);
                            const isOpen = !activity.completed_at;
                            const isOverdue = isActivityOverdue(activity);
                            const editable = canEditActivity(activity);
                            return (
                              <tr key={activity.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                                <td className="w-10 px-3 py-2 [&>button]:block">
                                  <Checkbox
                                    checked={selectedIds.includes(activity.id)}
                                    disabled={!editable || (selectedIds.length >= 50 && !selectedIds.includes(activity.id))}
                                    onCheckedChange={(checked) =>
                                      setSelectedIds((cur) => checked ? [...cur, activity.id] : cur.filter((id) => id !== activity.id))
                                    }
                                    aria-label={`Select ${activity.subject}`}
                                  />
                                </td>
                                <td className="max-w-52 px-3 py-2">
                                  <div className="flex items-center gap-2">
                                    <p className="truncate font-medium" title={activity.subject}>{activity.subject}</p>
                                    <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]">{activity.activity_type}</Badge>
                                    {activity.priority && activity.priority !== "normal" && (
                                      <Badge className="shrink-0 px-1.5 py-0 text-[10px] capitalize" variant={activity.priority === "urgent" ? "destructive" : "outline"}>{activity.priority}</Badge>
                                    )}
                                  </div>
                                  {activity.details && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground" title={activity.details}>{activity.details}</p>}
                                </td>
                                <td className="max-w-40 px-3 py-2"><Link className="block truncate text-primary hover:underline" to={activityRecordUrl(activity)}>{relatedName}</Link></td>
                                <td className={`whitespace-nowrap px-3 py-2 ${isOverdue ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                                  <CrmEditableCell edit={editable && isOpen && {
                                    type: "datetime-local", label: "due date", value: toLocalInput(activity.due_at),
                                    save: (value) => updateActivity.mutateAsync({ id: activity.id, due_at: value ? new Date(value).toISOString() : null }),
                                  }}>
                                    {isOverdue && <span className="sr-only">Overdue: </span>}
                                    {activity.due_at ? activityDate(activity.due_at) : `Logged ${activityDate(activity.created_at)}`}
                                  </CrmEditableCell>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{ownerName(activity.assigned_user_id)}</td>
                                <td className="px-3 py-2"><Badge variant={isOverdue ? "destructive" : isOpen ? "secondary" : "outline"}>{isOverdue ? "Overdue" : isOpen ? "Open" : "Completed"}</Badge></td>
                                <td className="whitespace-nowrap px-3 py-2 text-right">
                                  {isOpen && editable && (
                                    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-success" disabled={updateActivity.isPending} onClick={() => void markComplete(activity.id)} aria-label={`Mark ${activity.subject} done`} title="Mark done">
                                      <Check className="h-4 w-4" />
                                    </Button>
                                  )}
                                  {editable && <Button size="icon" variant="ghost" className="ml-1 h-8 w-8 text-muted-foreground" onClick={() => openEdit(activity)} aria-label={`Edit ${activity.subject}`} title="Edit"><Pencil className="h-4 w-4" /></Button>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
              {activities.length > 0 && <CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />}
            </Card>}
      </CrmListMain>
      <CrmActivityFormDialog activity={editing} initialDueAt={newDueAt} open={dialogOpen} onOpenChange={setDialogOpen} allowLeadActivities={canCreateLeadActivity} allowCustomerActivities={canCreateCustomerActivity} allowContactActivities={canCreateContactActivity} initialLeadId={initialLeadId} initialContactId={initialContactId} currentUserId={user?.id ?? ""} isPending={createActivity.isPending || updateActivity.isPending} onSave={saveActivity} />
    </div>
  );
}
