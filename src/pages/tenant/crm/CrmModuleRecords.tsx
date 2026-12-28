import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { Loader2, Plus, Settings2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CrmDeleteRecordsDialog } from "@/components/crm/CrmDeleteRecordsDialog";
import { CrmListControls } from "@/components/crm/CrmListControls";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { CrmModulePage } from "@/components/crm/CrmModulePage";
import { CrmModuleRecordDialog } from "@/components/crm/CrmModuleRecordDialog";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmRecordPreview } from "@/components/crm/CrmRecordPreview";
import { CrmViewTabs } from "@/components/crm/CrmViewTabs";
import { CrmBoardNote } from "@/components/crm/views/CrmBoardNote";
import { CrmBoardView } from "@/components/crm/views/CrmBoardView";
import { CrmChartView } from "@/components/crm/views/CrmChartView";
import { CrmSortHeader } from "@/components/crm/views/CrmSortHeader";
import { CrmSplitView } from "@/components/crm/views/CrmSplitView";
import { CrmTableView, type CrmTableColumn } from "@/components/crm/views/CrmTableView";
import { CrmViewSwitcher } from "@/components/crm/views/CrmViewSwitcher";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CrmAvatar, CrmBulkBar } from "@/components/crm/CrmLook";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useAssignCrmModuleRecords, useCrmModuleOwners, useCrmModuleRecords, useSaveCrmModuleRecord } from "@/hooks/useCrmCustomModules";
import { useCrmGrouping, useCrmListView } from "@/hooks/useCrmListView";
import { formatFieldValue, type CrmRecordField } from "@/lib/crm/customFields";
import {
  CREATED_FIELD,
  groupToValue,
  moduleDefinition,
  moduleGroupings,
  moduleNoun,
  modulePath,
  moduleViews,
  OWNER_FIELD,
  recordSummary,
  recordTitle,
  singularOf,
  UPDATED_FIELD,
  type CrmCustomModule,
  type CrmModuleRecord,
} from "@/lib/crm/customModules";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { ownerGroups, withGroupFilter, type CrmGroup } from "@/lib/crm/listViews";
import { moduleIcon } from "@/lib/crm/moduleIcons";
import { isRowClick } from "@/lib/crm/rowClick";

const noRecords: CrmModuleRecord[] = [];
const dayLabel = (value: string) => format(new Date(value), "MMM d, yyyy");

function readColumns(key: string): string[] | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return Array.isArray(saved) ? saved.filter((item) => typeof item === "string") : null;
  } catch {
    return null;
  }
}

function ModuleRecords({ module, fields }: { module: CrmCustomModule; fields: CrmRecordField[] }) {
  const { user, companyId } = useAuth();
  const queryClient = useQueryClient();
  const access = useCrmAccess().data;
  const canCustomize = Boolean(access?.canCustomize);
  const moduleKey = module.module_key;
  const definition = useMemo(() => moduleDefinition(module, fields), [module, fields]);
  const noun = moduleNoun(module);
  const singular = singularOf(module).toLowerCase();
  const Icon = moduleIcon(module.icon);

  const [view, setView] = useCrmListView(`module:${moduleKey}`);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(definition.defaultSort);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const columnsKey = `tsflow-crm-columns:${moduleKey}`;
  const [chosenColumns, setChosenColumns] = useState(() => readColumns(columnsKey));
  const visibleColumns = chosenColumns ?? definition.columns.filter((column) => column.defaultVisible).map((column) => column.key);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOwner, setBulkOwner] = useState("");
  const [openRecord, setOpenRecord] = useState<CrmModuleRecord | null>(null);
  const [form, setForm] = useState<{ record: CrmModuleRecord | null } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; name: string } | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (searchParams.get("create") !== "1") return;
    setForm({ record: null });
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const showsPage = view === "list" || view === "table" || view === "split";
  const query = { fields: definition.fields, search, filters, sort };
  const recordsQuery = useCrmModuleRecords(moduleKey, { ...query, page, pageSize, enabled: showsPage });
  const records = recordsQuery.data?.rows ?? noRecords;
  const totalCount = recordsQuery.data?.totalCount ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  useEffect(() => { if (recordsQuery.data && page > pageCount) setPage(pageCount); }, [recordsQuery.data, page, pageCount]);
  useEffect(() => { setSelectedIds([]); }, [page, pageSize, search, filters, sort, view]);

  const assign = useAssignCrmModuleRecords(moduleKey);
  const save = useSaveCrmModuleRecord(moduleKey);
  const owners = useCrmModuleOwners(moduleKey).data;
  const me = useMemo(() => user ? [{ value: user.id, label: "Me" }] : [], [user]);
  const people = useMemo(() => ownerGroups(me, owners ?? []), [me, owners]);
  const dynamicOptions = useMemo(() => ({ users: people.map((person) => ({ value: person.value ?? "", label: person.label })) }), [people]);
  const canAssign = (owners ?? []).some((owner) => owner.value !== user?.id);
  const ownerName = (record: CrmModuleRecord) => record.owner_id === user?.id ? "Me" : record.owner_name ?? "Team member";

  const groupings = moduleGroupings(fields, people);
  const { grouping, setGrouping } = useCrmGrouping(`module:${moduleKey}`, groupings);
  const groupField = fields.find((field) => field.field_key === grouping.key);
  const countsQuery = useCrmModuleRecords(moduleKey, { ...query, sort: definition.defaultSort, pageSize: 0, countBy: grouping.key, enabled: view === "chart" || view === "kanban" });
  const counts = countsQuery.data && { counts: countsQuery.data.groups, total: countsQuery.data.totalCount };
  const useGroupRecords = (group: CrmGroup, limit: number) => useCrmModuleRecords(moduleKey, { ...query, pageSize: limit, group: { key: grouping.key, value: group.value } });
  const moveRecord = async (record: CrmModuleRecord, group: CrmGroup) => {
    try {
      if (groupField) await save.mutateAsync({ id: record.id, values: { [groupField.field_key]: groupToValue(groupField, group) } });
      else await assign.mutateAsync({ ids: [record.id], ownerId: group.value! });
      toast.success(`${recordTitle(record)} moved to ${group.label}`);
      await queryClient.invalidateQueries({ queryKey: ["crm-module-records", companyId] }, { cancelRefetch: false });
      return true;
    } catch (error) {
      toast.error("The record could not be moved", { description: error instanceof Error ? error.message : "Check your access and try again." });
      return false;
    }
  };

  const selectable = records.filter((record) => record.can_write || canCustomize).slice(0, 50).map((record) => record.id);
  const allSelected = selectable.length > 0 && selectable.every((id) => selectedIds.includes(id));
  const runAssign = async () => {
    try {
      const changed = await assign.mutateAsync({ ids: selectedIds, ownerId: bulkOwner });
      toast.success(`${changed} ${changed === 1 ? noun.one : noun.many} reassigned`);
      setSelectedIds([]);
      setBulkOwner("");
    } catch (error) {
      toast.error("Nothing was reassigned", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const clear = () => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); };
  const onSort = (next: CrmSortConfig) => { setSort(next); setPage(1); };
  const setColumns = (next: string[]) => {
    setChosenColumns(next);
    try {
      localStorage.setItem(columnsKey, JSON.stringify(next));
    } catch {
      // Private browsing can refuse storage; the choice still applies for now.
    }
  };
  const views = moduleViews(module.label);
  const activeView = views.find((item) => JSON.stringify(item.build(user?.id ?? "")) === JSON.stringify(filters))?.id ?? null;

  // The server decides who may add records; people who can only look see its refusal rather than a missing button.
  const canCreate = !(access?.profiles ?? []).includes("crm_viewer") || canCustomize;
  const createButton = canCreate && <Button size="sm" onClick={() => setForm({ record: null })}><Plus data-icon="inline-start" />Add {singular}</Button>;
  const empty = (
    <CrmListEmpty
      icon={Icon}
      noun={noun.many}
      filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
      description={module.description || `Add your first ${singular} to start this list.`}
      onClear={clear}
      action={createButton}
    />
  );
  const cell = (record: CrmModuleRecord, field: CrmRecordField) => {
    const text = formatFieldValue(field, record.values[field.field_key]);
    return field.field_type === "select" && text ? <Badge variant="secondary" className="max-w-full"><span className="truncate">{text}</span></Badge> : text;
  };
  const allColumns: Array<CrmTableColumn<CrmModuleRecord>> = [
    ...fields.map((field) => ({ key: field.field_key, label: field.label, sortField: field.field_key, align: field.field_type === "number" ? "right" as const : undefined, cell: (record: CrmModuleRecord) => cell(record, field) })),
    { key: OWNER_FIELD, label: "Owner", cell: ownerName },
    { key: CREATED_FIELD, label: "Created", sortField: CREATED_FIELD, cell: (record) => dayLabel(record.created_at) },
    { key: UPDATED_FIELD, label: "Modified", sortField: UPDATED_FIELD, cell: (record) => dayLabel(record.updated_at) },
  ];
  const listColumns = allColumns.filter((column) => visibleColumns.includes(column.key));

  const listed = records.find((record) => record.id === openRecord?.id);
  const shown = view === "split" ? listed ?? records[0] : view === "kanban" ? openRecord : listed;
  const editItem = (record: CrmModuleRecord) => record.can_write && <DropdownMenuItem onClick={() => setForm({ record })}>Edit</DropdownMenuItem>;
  const preview = shown && (
    <CrmRecordPreview
      key={shown.id}
      open
      onClose={() => setOpenRecord(null)}
      kind={singularOf(module)}
      title={recordTitle(shown)}
      href={modulePath(moduleKey, shown.id)}
      actions={shown.can_write && <Button size="sm" variant="outline" className="h-8" onClick={() => setForm({ record: shown })}>Edit</Button>}
      facts={[
        ...fields.map((field) => ({ id: field.id, label: field.label, value: formatFieldValue(field, shown.values[field.field_key]) })),
        { id: OWNER_FIELD, label: "Owner", value: ownerName(shown) },
        { id: CREATED_FIELD, label: "Created", value: dayLabel(shown.created_at) },
        { id: UPDATED_FIELD, label: "Modified", value: dayLabel(shown.updated_at) },
      ]}
    />
  );

  return (
    <div>
      <PageHeader title={module.label} description={module.description || `Every ${singular} your company tracks.`} actions={createButton} />
      <CrmNavigation />
      <CrmListMain
        listKey={view === "list" ? `module:${moduleKey}` : `module:${moduleKey}-${view}`}
        joined={showsPage}
        openFrom={view === "list" ? 1536 : Infinity}
        before={recordsQuery.isError && recordsQuery.data && <RefreshFailedNotice subject={noun.many} onRetry={() => void recordsQuery.refetch()} retrying={recordsQuery.isFetching} />}
        toolbar={
            <CrmListControls
              tabs={
            <CrmViewTabs
              label={`${module.label} views`}
              views={views}
              activeId={activeView}
              onSelect={(id) => { setFilters(views.find((item) => item.id === id)!.build(user?.id ?? "")); setPage(1); }}
            />
              }
              definition={definition}
              search={search}
              onSearchChange={(value) => { setSearch(value); setPage(1); }}
              searchPlaceholder={`Search ${noun.many}…`}
              filters={filters}
              onFiltersChange={(next) => { setFilters(next); setPage(1); }}
              onClear={clear}
              sort={sort}
              onSortChange={onSort}
              showSort={view !== "chart"}
              columns={view === "list" ? definition.columns : undefined}
              visibleColumns={visibleColumns}
              onVisibleColumnsChange={setColumns}
              dynamicOptions={dynamicOptions}
              menu={canCustomize && <DropdownMenuItem asChild><Link to={`/app/crm/setup?section=modules&panel=fields&module=${moduleKey}`}><Settings2 className="mr-2 h-4 w-4" /> Set up fields</Link></DropdownMenuItem>}
            >
              <CrmViewSwitcher value={view} onChange={(next) => { setView(next); setOpenRecord(null); }} />
            </CrmListControls>
        }
      >
        {selectedIds.length > 0 && (
          <CrmBulkBar>
            <span className="mr-2 text-sm font-medium">{selectedIds.length} selected (maximum 50)</span>
            {canAssign && <>
              <Select value={bulkOwner} onValueChange={setBulkOwner}>
                <SelectTrigger className="h-9 w-48" aria-label="New owner"><SelectValue placeholder="Choose owner…" /></SelectTrigger>
                <SelectContent>{(owners ?? []).map((owner) => <SelectItem key={owner.value} value={owner.value}>{owner.label}</SelectItem>)}</SelectContent>
              </Select>
              <Button size="sm" disabled={!bulkOwner || assign.isPending} onClick={() => void runAssign()}>Change owner</Button>
            </>}
            {canCustomize && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget({ ids: selectedIds, name: `${selectedIds.length} ${selectedIds.length === 1 ? noun.one : noun.many}` })}>Delete</Button>}
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear selection</Button>
          </CrmBulkBar>
        )}

        {view === "kanban" ? (
          <CrmBoardView<CrmModuleRecord>
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            useRows={useGroupRecords}
            resetKey={JSON.stringify([search, filters, sort])}
            card={(record) => ({
              title: recordTitle(record),
              href: modulePath(moduleKey, record.id),
              lines: [
                ...recordSummary(record, fields.filter((field) => field.field_key !== grouping.key), 3).map((item) => `${item.label}: ${item.text}`),
              ],
              footer: groupField ? <span className="truncate">{ownerName(record)}</span> : undefined,
              menu: editItem(record),
            })}
            canMove={(record) => record.can_write && (groupField ? groupField.can_write : canAssign)}
            onMove={moveRecord}
            selected={openRecord}
            onOpen={setOpenRecord}
            onSelectedRefresh={setOpenRecord}
            note={groupings.length === 1 && canCustomize
              ? <p className="text-sm text-muted-foreground">Add a pick list field, such as Status, to get columns for each step.</p>
              : <CrmBoardNote counts={counts} grouping={grouping} noun={noun} />}
          />
        ) : view === "chart" ? (
          <CrmChartView
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            query={{ ...countsQuery, data: counts }}
            sortBars={!groupField}
            canOpen={(group) => group.value !== null}
            onOpen={(group) => {
              const field = definition.fields.find((item) => item.key === grouping.key);
              if (!field || group.value === null) return;
              setFilters(withGroupFilter(filters, field, group.value));
              setPage(1);
              setView("list");
            }}
            empty={empty}
          />
        ) : (
          <>
            {recordsQuery.isLoading ? <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading {noun.many}</div>
              : recordsQuery.isError && !recordsQuery.data ? <LoadError subject={noun.many} onRetry={() => void recordsQuery.refetch()} retrying={recordsQuery.isFetching} />
                : records.length === 0 ? empty
                  : <>
                    {view === "table" ? (
                      <CrmTableView<CrmModuleRecord> label={`${module.label} table`} nameLabel={`${singularOf(module)} name`} nameSortField="title" name={recordTitle} href={(record) => modulePath(moduleKey, record.id)} rows={records} columns={allColumns} sort={sort} onSort={onSort} selectedId={shown?.id} onOpen={setOpenRecord} />
                    ) : view === "split" ? (
                      <CrmSplitView
                        label={module.label}
                        items={records.map((record) => ({ id: record.id, title: recordTitle(record), subtitle: recordSummary(record, fields, 2).map((item) => item.text).join(" · ") || ownerName(record) }))}
                        selectedId={shown?.id ?? null}
                        onSelect={(id) => setOpenRecord(records.find((record) => record.id === id) ?? null)}
                      >
                        {preview}
                      </CrmSplitView>
                    ) : (
                      <div className="relative overflow-x-auto">
                        <table className="w-full min-w-[720px] text-sm">
                          <thead className="border-b border-border text-left text-xs text-muted-foreground">
                            <tr>
                              <th scope="col" className="w-10 px-3 py-2 [&>button]:block"><Checkbox checked={allSelected} disabled={selectable.length === 0} onCheckedChange={(checked) => setSelectedIds(checked ? selectable : [])} aria-label={`Select up to 50 ${noun.many} on this page`} /></th>
                              <CrmSortHeader field="title" sort={sort} onSort={onSort} className="px-4 py-2">{singularOf(module)} name</CrmSortHeader>
                              {listColumns.map((column) => <CrmSortHeader key={column.key} field={column.sortField} sort={sort} onSort={onSort} className={column.align === "right" ? "max-w-52 px-4 py-2 text-right" : "max-w-52 px-4 py-2"}>{column.label}</CrmSortHeader>)}
                              <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
                            </tr>
                          </thead>
                          <tbody>
                            {records.map((record) => {
                              const title = recordTitle(record);
                              return (
                                <tr key={record.id} onClick={(event) => { if (isRowClick(event)) setOpenRecord(record); }} data-state={shown?.id === record.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30 data-[state=selected]:bg-primary/5">
                                  <td className="w-10 px-3 py-2 [&>button]:block"><Checkbox checked={selectedIds.includes(record.id)} disabled={!selectable.includes(record.id)} onCheckedChange={(checked) => setSelectedIds((current) => checked ? [...current, record.id] : current.filter((id) => id !== record.id))} aria-label={`Select ${title}`} /></td>
                                  <td className="max-w-64 px-4 py-2.5"><div className="flex items-center gap-3"><CrmAvatar name={title} /><Link to={modulePath(moduleKey, record.id)} className="block min-w-0 truncate font-semibold hover:text-primary hover:underline">{title}</Link></div></td>
                                  {listColumns.map((column) => <td key={column.key} className={column.align === "right" ? "whitespace-nowrap px-4 py-2 text-right tabular-nums" : "max-w-52 truncate px-4 py-2 text-muted-foreground"}>{column.cell(record) || "—"}</td>)}
                                  <td className="px-4 py-2">
                                    <div className="flex justify-end">
                                      <CrmRowMenu label={title}>
                                        <DropdownMenuItem onClick={() => setOpenRecord(record)}>Preview</DropdownMenuItem>
                                        <DropdownMenuItem asChild><Link to={modulePath(moduleKey, record.id)}>Open full record</Link></DropdownMenuItem>
                                        {editItem(record)}
                                        {canCustomize && <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleteTarget({ ids: [record.id], name: title })}>Delete</DropdownMenuItem>}
                                      </CrmRowMenu>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
                  </>}
          </>
        )}
      </CrmListMain>

      {view !== "split" && preview}
      {form && <CrmModuleRecordDialog key={form.record?.id ?? "new"} module={module} fields={fields} record={form.record} onClose={() => setForm(null)} />}
      <CrmDeleteRecordsDialog moduleKey={moduleKey} ids={deleteTarget?.ids ?? []} name={deleteTarget?.name ?? ""} onClose={() => setDeleteTarget(null)} onDeleted={() => { setSelectedIds([]); setOpenRecord(null); }} />
    </div>
  );
}

export default function CrmModuleRecords() {
  return <CrmModulePage>{(module, fields) => <ModuleRecords key={module.module_key} module={module} fields={fields} />}</CrmModulePage>;
}
