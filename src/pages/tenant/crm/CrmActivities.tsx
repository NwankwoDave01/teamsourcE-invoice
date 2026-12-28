import { currentPeople } from "@/lib/crm/listViews";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Check, Clock3, Loader2, Plus } from "lucide-react";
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
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmViewSwitcher } from "@/components/crm/views/CrmViewSwitcher";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmActivitiesPanel } from "@/components/crm/CrmActivitiesPanel";
import { CrmAvatar, CrmBulkBar, CrmDue, CrmKindTile } from "@/components/crm/CrmLook";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmActivity, useUpdateCrmActivity } from "@/hooks/useCrm";
import { useCrmListView } from "@/hooks/useCrmListView";
import { useCrmActivitiesPage } from "@/hooks/useCrmPagedLists";
import type { CrmActivitySearchRow } from "@/integrations/supabase/appSchema";
import { activityRecordName, activityRecordUrl, toLocalInput } from "@/lib/crm/activities";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import { dueWords, shortDay } from "@/lib/crm/when";
import type { CrmListView } from "@/lib/crm/listViews";

const ACTIVITY_VIEWS: readonly CrmListView[] = ["list", "calendar"];
const emptyActivities: CrmActivitySearchRow[] = [];
const EXACT = "EEE d MMM yyyy, h:mm aaa";
const exactly = (value: string | null) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? format(date, EXACT) : undefined;
};
const standardView = (id: string) => CRM_MODULE_REGISTRY.activities.standardViews.find((view) => view.id === id)!;
const TO_DO = standardView("std:activities:open");
const LATE = standardView("std:activities:overdue");
const isView = (filters: CrmFilterConfig, wanted: CrmFilterConfig) => JSON.stringify(filters) === JSON.stringify(wanted);

/** The heading a row sits under when the list runs by due date. */
function dueGroup(activity: CrmActivitySearchRow, now: Date) {
  if (activity.completed_at) return "Done";
  if (!activity.due_at) return "No date";
  const { state, label } = dueWords(activity.due_at, now);
  return state === "late" ? "Late" : state === "today" ? "Today" : label.startsWith("Tomorrow") ? "Tomorrow" : "Later";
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
  const [calendarDay, setCalendarDay] = useState<Date>();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(() => view === "calendar" ? createEmptyFilterConfig() : TO_DO.buildFilters(null));
  const [sort, setSort] = useState<CrmSortConfig>(TO_DO.sort);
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
  const { markDone, isSaving } = useMarkActivityDone();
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

  // The list starts with what is still to do; the calendar also shows what is done.
  const showView = useCallback((next: CrmListView, day?: Date) => {
    setCalendarDay(day);
    setView(next);
    setFilters((current) => next === "calendar"
      ? isView(current, TO_DO.buildFilters(null)) ? createEmptyFilterConfig() : current
      : isView(current, createEmptyFilterConfig()) ? TO_DO.buildFilters(null) : current);
  }, [setView]);

  // The calendar button in the top bar opens this page on the calendar.
  const requestedView = searchParams.get("view");
  useEffect(() => {
    if (!requestedView) return;
    const wanted = ACTIVITY_VIEWS.find((item) => item === requestedView);
    if (wanted) showView(wanted);
    const next = new URLSearchParams(searchParams);
    next.delete("view");
    setSearchParams(next, { replace: true });
  }, [requestedView, searchParams, setSearchParams, showView]);

  const dynamicOptions = useMemo(() => ({
    users: [
      ...currentPeople(teamQuery.data?.members).map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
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

  const ownerName = (id: string | null) => !id ? "Nobody" : id === user?.id ? "Me" : memberNames.get(id) ?? "Team member";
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

  const now = new Date();
  // Groups follow the order of the list, so they only make sense when it runs by due date.
  const grouped = sort.field === "due_at" && sort.direction === "asc";
  const groups: Array<{ name: string; rows: CrmActivitySearchRow[] }> = [];
  for (const activity of activities) {
    const name = grouped ? dueGroup(activity, now) : "";
    if (groups.at(-1)?.name === name) groups.at(-1)!.rows.push(activity);
    else groups.push({ name, rows: [activity] });
  }
  const showLate = () => { showView("list"); setSearch(""); setFilters(LATE.buildFilters(null)); setSort(LATE.sort); setPage(1); };

  return (
    <div>
      <PageHeader title="Activities" description="Your calls, meetings, emails and tasks, most urgent first." actions={canOpenActivityDialog && <Button size="sm" onClick={() => openCreate()}><Plus data-icon="inline-start" />Add activity</Button>} />
      <CrmNavigation />
      <CrmListMain listKey="activities" openFrom={1680}
        before={<>
          {activitiesQuery.isError && activitiesQuery.data && <RefreshFailedNotice subject="activities" onRetry={() => void activitiesQuery.refetch()} retrying={activitiesQuery.isFetching} />}
          {view === "list" && <CrmActivitiesPanel onLate={showLate} onDay={(day) => showView("calendar", day)} />}
        </>}
        toolbar={
        <CrmSavedViewsToolbar
          moduleKey="activities"
          search={search}
          onSearchChange={(value) => { setSearch(value); setPage(1); }}
          searchPlaceholder="Search activities"
          filters={filters}
          onFiltersChange={(value) => { setFilters(value); setPage(1); }}
          sort={sort}
          onSortChange={(value) => { setSort(value); setPage(1); }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={setVisibleColumns}
          showColumnSelector={false}
          dynamicOptions={dynamicOptions}
          showSort={view === "list"}
        >
          <CrmViewSwitcher value={view} views={ACTIVITY_VIEWS} onChange={(next) => showView(next)} />
        </CrmSavedViewsToolbar>
        }
      >
            {selectedIds.length > 0 && (
              <CrmBulkBar>
                <span className="mr-1 text-sm font-medium">{selectedIds.length} selected (max 50)</span>
                <Select value={bulkAction} onValueChange={(v) => setBulkAction(v as "__none__" | "complete" | "reopen")}>
                  <SelectTrigger className="h-9 w-40" aria-label="Bulk activity status"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Status…</SelectItem>
                    <SelectItem value="complete">Mark done</SelectItem>
                    <SelectItem value="reopen">Reopen</SelectItem>
                  </SelectContent>
                </Select>
                {canAssign && (
                  <Select value={bulkOwner} onValueChange={setBulkOwner}>
                    <SelectTrigger className="h-9 w-44" aria-label="Bulk activity owner"><SelectValue placeholder="Owner" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__unchanged__">Looked after by…</SelectItem>
                      <SelectItem value="__unassigned__">Nobody</SelectItem>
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
              </CrmBulkBar>
            )}

            {view === "calendar" ? (
              <CrmActivityCalendar key={calendarDay?.toISOString() ?? "today"} openOn={calendarDay} search={search} filters={filters} canEdit={canEditActivity} canCreate={canOpenActivityDialog} ownerName={ownerName} onCreate={openCreate} onEdit={openEdit} />
            ) : <div role="region" aria-label="Activity list">
              {loading ? <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activities</div>
                : activitiesQuery.isError && !activitiesQuery.data ? <LoadError subject="activities" onRetry={() => void activitiesQuery.refetch()} retrying={activitiesQuery.isFetching} />
                  : activities.length === 0 ? (
                    <CrmListEmpty
                      icon={Clock3}
                      noun="activities"
                      filtered={search.trim().length > 0 || (countFilterConditions(filters) > 0 && !isView(filters, TO_DO.buildFilters(null)))}
                      description="Nothing is waiting. Plan a call, a meeting or a task and it appears here."
                      onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); }}
                      action={canOpenActivityDialog ? <Button size="sm" onClick={() => openCreate()}><Plus data-icon="inline-start" />Add activity</Button> : undefined}
                    />
                  ) : (
                    <div className="relative overflow-x-auto">
                      <table className="w-full min-w-[820px] text-sm">
                        <thead className="border-b border-border text-left text-xs text-muted-foreground">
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
                            <th scope="col" className="px-3 py-2 font-medium">With</th>
                            <th scope="col" className="px-3 py-2 font-medium">When</th>
                            <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Looked after by</th>
                            <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {groups.map((group, index) => (
                            <Fragment key={`${group.name}-${index}`}>
                              {group.name && (
                                <tr className="border-b border-border bg-muted/40">
                                  <th scope="colgroup" colSpan={6} className={`px-4 py-2 text-left text-sm font-semibold ${group.name === "Late" ? "text-destructive" : ""}`}>
                                    {group.name}{totalCount <= activities.length && <span className="ml-2 text-xs font-medium tabular-nums text-muted-foreground">{group.rows.length}</span>}
                                  </th>
                                </tr>
                              )}
                              {group.rows.map((activity) => {
                                const relatedName = activityRecordName(activity);
                                const isOpen = !activity.completed_at;
                                const editable = canEditActivity(activity);
                                const due = isOpen && activity.due_at ? dueWords(activity.due_at, now) : null;
                                return (
                                  <tr key={activity.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                                    <td className="w-10 px-3 py-2.5 [&>button]:block">
                                      <Checkbox
                                        checked={selectedIds.includes(activity.id)}
                                        disabled={!editable || (selectedIds.length >= 50 && !selectedIds.includes(activity.id))}
                                        onCheckedChange={(checked) =>
                                          setSelectedIds((cur) => checked ? [...cur, activity.id] : cur.filter((id) => id !== activity.id))
                                        }
                                        aria-label={`Select ${activity.subject}`}
                                      />
                                    </td>
                                    <td className="max-w-80 px-3 py-2.5">
                                      <div className="flex items-center gap-3">
                                        <CrmKindTile kind={activity.activity_type} />
                                        <div className="min-w-0">
                                          <p className="truncate font-semibold" title={activity.subject}>{activity.subject}</p>
                                          <p className="truncate text-xs text-muted-foreground" title={activity.details ?? undefined}>
                                            {activity.activity_type}
                                            {activity.priority && activity.priority !== "normal" && <span className={activity.priority === "urgent" ? "font-semibold text-destructive" : undefined}> · <span className="capitalize">{activity.priority}</span> priority</span>}
                                            {activity.details && ` · ${activity.details}`}
                                          </p>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="max-w-52 px-3 py-2.5"><Link className="flex items-center gap-2 hover:text-primary hover:underline" to={activityRecordUrl(activity)}><CrmAvatar small name={relatedName} /><span className="truncate">{relatedName}</span></Link></td>
                                    <td className="whitespace-nowrap px-3 py-2.5">
                                      <CrmEditableCell edit={editable && isOpen && {
                                        type: "datetime-local", label: "due date", value: toLocalInput(activity.due_at),
                                        save: (value) => updateActivity.mutateAsync({ id: activity.id, due_at: value ? new Date(value).toISOString() : null }),
                                      }}>
                                        {due ? <CrmDue state={due.state} label={due.label} title={exactly(activity.due_at)} />
                                          : <span className="text-muted-foreground" title={exactly(activity.completed_at ?? activity.created_at)}>{isOpen ? `Added ${shortDay(activity.created_at)}` : `Done ${shortDay(activity.completed_at)}`}</span>}
                                      </CrmEditableCell>
                                    </td>
                                    <td className="max-w-40 truncate px-3 py-2.5 text-muted-foreground">{ownerName(activity.assigned_user_id)}</td>
                                    <td className="px-3 py-2.5">
                                      <div className="flex items-center justify-end gap-1">
                                        {isOpen && editable && <Button type="button" size="sm" variant="outline" className="h-8" disabled={isSaving} onClick={() => markDone(activity.id)} aria-label={`Mark ${activity.subject} done`}><Check className="mr-1 h-3.5 w-3.5" />Done</Button>}
                                        {editable && (
                                          <CrmRowMenu label={activity.subject}>
                                            <DropdownMenuItem onClick={() => openEdit(activity)}>Edit</DropdownMenuItem>
                                            <DropdownMenuItem asChild><Link to={activityRecordUrl(activity)}>Open {relatedName}</Link></DropdownMenuItem>
                                          </CrmRowMenu>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
              {activities.length > 0 && <CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />}
            </div>}
      </CrmListMain>
      <CrmActivityFormDialog activity={editing} initialDueAt={newDueAt} open={dialogOpen} onOpenChange={setDialogOpen} allowLeadActivities={canCreateLeadActivity} allowCustomerActivities={canCreateCustomerActivity} allowContactActivities={canCreateContactActivity} initialLeadId={initialLeadId} initialContactId={initialContactId} currentUserId={user?.id ?? ""} isPending={createActivity.isPending || updateActivity.isPending} onSave={saveActivity} />
    </div>
  );
}
