import { useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  ListFilter,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Save,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import type { CrmModuleKey, CrmSavedViewVisibility } from "@/integrations/supabase/appSchema";
import {
  countFilterConditions,
  createEmptyFilterConfig,
  type CrmColumnDefinition,
  type CrmFilterConfig,
  type CrmSelectOption,
  type CrmSortConfig,
} from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import {
  useCreateCrmSavedView,
  useCrmSavedViews,
  useDeleteCrmSavedView,
  useUpdateCrmSavedView,
  type ParsedCrmSavedView,
} from "@/hooks/useCrmSavedViews";
import { useCrmFacetCounts } from "@/hooks/useCrmEnterprise";
import { useCrmSavedViewFavorites, useSetCrmSavedViewFavorite } from "@/hooks/useCrmSavedViewPreferences";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CrmFilterSidebar } from "./CrmFilterSidebar";
import { CrmViewTabs } from "./CrmViewTabs";
import { cn } from "@/lib/utils";
import { CrmColumnSelector } from "./CrmColumnSelector";

const VISIBLE_VIEW_TABS = 5;

const SYSTEM_VIEW_COUNT_KEYS: Record<string, string> = {
  "std:leads:all": "all",
  "std:leads:mine": "mine",
  "std:leads:new": "new",
  "std:leads:recent": "recent",
  "std:leads:overdue-follow-ups": "overdue_follow_ups",
  "std:leads:no-activity": "no_activity",
  "std:leads:overdue-activity": "overdue_activity",
  "std:contacts:all": "all",
  "std:contacts:mine": "mine",
  "std:contacts:primary": "primary",
  "std:contacts:recent": "recent",
  "std:contacts:no-activity": "no_activity",
  "std:contacts:overdue-activity": "overdue_activity",
  "std:deals:all": "all",
  "std:deals:mine": "mine",
  "std:deals:recent": "recent",
  "std:deals:no-activity": "no_activity",
  "std:deals:overdue-activity": "overdue_activity",
  "std:deals:open-activity": "open_activity",
  "std:activities:all": "all",
  "std:activities:mine": "mine",
  "std:activities:open": "open",
  "std:activities:overdue": "overdue",
  "std:activities:my-open": "my_open",
  "std:activities:recent": "recent",
};

interface CrmSavedViewsToolbarProps {
  moduleKey: CrmModuleKey;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  filters: CrmFilterConfig;
  onFiltersChange: (next: CrmFilterConfig) => void;
  sort: CrmSortConfig;
  onSortChange: (next: CrmSortConfig) => void;
  visibleColumns: string[];
  onVisibleColumnsChange: (next: string[]) => void;
  /** The company's own fields, offered after the built-in columns. */
  customColumns?: CrmColumnDefinition[];
  showColumnSelector?: boolean;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
  /** Extra list controls, placed after Filters. */
  children?: ReactNode;
  /** The page's main button, such as Create lead. */
  action?: ReactNode;
}

export function CrmSavedViewsToolbar({
  moduleKey,
  search,
  onSearchChange,
  searchPlaceholder,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  visibleColumns,
  onVisibleColumnsChange,
  customColumns = [],
  showColumnSelector = true,
  dynamicOptions,
  children,
  action,
}: CrmSavedViewsToolbarProps) {
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const canManageSharedViews = Boolean(crmAccess.data?.canManageSharedViews) || roles.includes("company_admin");
  const definition = CRM_MODULE_REGISTRY[moduleKey];

  const viewsQuery = useCrmSavedViews(moduleKey);
  const createView = useCreateCrmSavedView();
  const updateView = useUpdateCrmSavedView();
  const deleteView = useDeleteCrmSavedView();
  const favoritesQuery = useCrmSavedViewFavorites();
  const setFavorite = useSetCrmSavedViewFavorite();

  // Only a saved view needs remembering; the built-in tab shown as active follows from the filters.
  const [selectedViewId, setSelectedViewId] = useState<string | null>(null);
  const facetCounts = useCrmFacetCounts(moduleKey).data?.data ?? null;

  const [saveDialogMode, setSaveDialogMode] = useState<"create" | "rename" | null>(null);
  const [viewName, setViewName] = useState("");
  const [viewVisibility, setViewVisibility] = useState<CrmSavedViewVisibility>("personal");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const savedViews = viewsQuery.data ?? [];
  const personalViews = savedViews.filter((v) => v.visibility === "personal");
  const sharedViews = savedViews.filter((v) => v.visibility === "shared");
  const favoriteIds = new Set(favoritesQuery.data ?? []);
  const favoriteViews = savedViews.filter((view) => favoriteIds.has(view.id));

  const activeSavedView: ParsedCrmSavedView | undefined = savedViews.find((v) => v.id === selectedViewId);
  const isActiveFavorite = Boolean(activeSavedView && favoriteIds.has(activeSavedView.id));
  const canManageActiveView = Boolean(
    activeSavedView &&
      (activeSavedView.visibility === "personal"
        ? activeSavedView.created_by === user?.id
        : canManageSharedViews)
  );

  const activeConditionCount = countFilterConditions(filters);
  const activeStandardViewId = activeSavedView ? null : definition.standardViews.find(
    (view) => JSON.stringify(view.buildFilters(user?.id ?? null)) === JSON.stringify(filters),
  )?.id ?? null;
  const savedViewChanged = Boolean(activeSavedView && JSON.stringify(activeSavedView.filters) !== JSON.stringify(filters));
  const viewTabs = definition.standardViews
    .filter((view, index) => index < VISIBLE_VIEW_TABS || view.id === activeStandardViewId)
    .map((view) => ({ id: view.id, name: view.name, count: facetCounts?.system_views?.[SYSTEM_VIEW_COUNT_KEYS[view.id]] }));
  const moreViews = definition.standardViews.filter((view) => !viewTabs.some((tab) => tab.id === view.id));
  const sortableFields = definition.fields.filter((f) => f.sortable !== false);

  const handleToggleFavorite = async () => {
    if (!activeSavedView) return;
    const favorite = !isActiveFavorite;
    try {
      await setFavorite.mutateAsync({ savedViewId: activeSavedView.id, favorite });
      toast.success(favorite ? "Added view to favourites." : "Removed view from favourites.");
    } catch (error) {
      toast.error("Could not update favourite", {
        description: error instanceof Error ? error.message : "Check your access and try again.",
      });
    }
  };

  const handleSelectView = (viewId: string) => {
    const std = definition.standardViews.find((v) => v.id === viewId);
    if (std) {
      setSelectedViewId(null);
      onFiltersChange(std.buildFilters(user?.id ?? null));
      onSortChange(std.sort);
      onVisibleColumnsChange(getDefaultVisibleColumns(moduleKey));
      return;
    }

    const saved = savedViews.find((v) => v.id === viewId);
    if (!saved) return;
    if (saved.hasInvalidFilters) {
      toast.error("This saved view contains invalid filter rules and cannot be applied. Recreate or delete the view.");
      return;
    }

    setSelectedViewId(viewId);
    onFiltersChange(saved.filters);
    onSortChange(saved.sort);
    onVisibleColumnsChange(saved.columns);
  };

  const handleResetToDefault = () => {
    setSelectedViewId(null);
    onSearchChange("");
    onFiltersChange(createEmptyFilterConfig());
    onSortChange(definition.defaultSort);
    onVisibleColumnsChange(getDefaultVisibleColumns(moduleKey));
  };

  const clearFilters = () => {
    setSelectedViewId(null);
    onSearchChange("");
    onFiltersChange(createEmptyFilterConfig());
  };

  const openSaveAsNew = () => {
    setViewName("");
    setViewVisibility("personal");
    setSaveDialogMode("create");
  };

  const openRename = () => {
    if (!activeSavedView) return;
    setViewName(activeSavedView.name);
    setViewVisibility(activeSavedView.visibility);
    setSaveDialogMode("rename");
  };

  const handleSaveCurrent = async () => {
    if (!activeSavedView || !canManageActiveView) return;
    try {
      await updateView.mutateAsync({
        id: activeSavedView.id,
        moduleKey,
        filters,
        columns: visibleColumns,
        sort,
      });
      toast.success(`Updated view "${activeSavedView.name}"`);
    } catch (e: unknown) {
      toast.error("Failed to update view", { description: (e as Error).message });
    }
  };

  const handleDuplicate = async () => {
    if (!activeSavedView) return;
    try {
      const created = await createView.mutateAsync({
        moduleKey,
        name: `${activeSavedView.name} (Copy)`,
        visibility: "personal",
        filters,
        columns: visibleColumns,
        sort,
      });
      setSelectedViewId(created.id);
      toast.success(`Duplicated as "${created.name}"`);
    } catch (e: unknown) {
      toast.error("Failed to duplicate view", { description: (e as Error).message });
    }
  };

  const handleSubmitDialog = async () => {
    try {
      if (saveDialogMode === "create") {
        const created = await createView.mutateAsync({
          moduleKey,
          name: viewName,
          visibility: viewVisibility,
          filters,
          columns: visibleColumns,
          sort,
        });
        setSelectedViewId(created.id);
        toast.success(`Saved view "${created.name}"`);
      } else if (saveDialogMode === "rename" && activeSavedView) {
        const updated = await updateView.mutateAsync({
          id: activeSavedView.id,
          moduleKey,
          name: viewName,
          visibility: viewVisibility,
        });
        toast.success(`Renamed view to "${updated.name}"`);
      }
      setSaveDialogMode(null);
    } catch (e: unknown) {
      toast.error("Could not save view", { description: (e as Error).message });
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeSavedView) return;
    try {
      await deleteView.mutateAsync({ id: activeSavedView.id, moduleKey });
      toast.success(`Deleted view "${activeSavedView.name}"`);
      setConfirmDeleteOpen(false);
      handleResetToDefault();
    } catch (e: unknown) {
      toast.error("Failed to delete view", { description: (e as Error).message });
    }
  };

  const viewMenuGroup = (label: string, views: Array<{ id: string; name: string }>) => views.length > 0 && (
    <DropdownMenuGroup key={label}>
      <DropdownMenuLabel className="text-xs text-muted-foreground">{label}</DropdownMenuLabel>
      {views.map((view) => (
        <DropdownMenuItem key={view.id} onClick={() => handleSelectView(view.id)}>
          <span className="flex-1 truncate">{view.name}</span>
          {view.id === activeSavedView?.id && <Check aria-label="Current view" className="ml-2 h-4 w-4" />}
        </DropdownMenuItem>
      ))}
    </DropdownMenuGroup>
  );

  return (
    <div className="space-y-3">
      <CrmViewTabs label={`${definition.label} views`} views={viewTabs} activeId={activeStandardViewId} onSelect={handleSelectView} action={action}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className={cn("h-8 max-w-56 gap-1.5", activeSavedView ? "text-primary" : "text-muted-foreground")}>
              <Bookmark aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{activeSavedView ? `${activeSavedView.name}${savedViewChanged ? " (changed)" : ""}` : "Views"}</span>
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-96 w-60 overflow-y-auto">
            {viewMenuGroup("More views", moreViews)}
            {viewMenuGroup("Favourites", favoriteViews)}
            {viewMenuGroup("My views", personalViews.filter((view) => !favoriteIds.has(view.id)))}
            {viewMenuGroup("Shared with the company", sharedViews.filter((view) => !favoriteIds.has(view.id)))}
            {(viewsQuery.isError || favoritesQuery.isError) && <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">{viewsQuery.isError ? "Saved views" : "Favourites"} couldn’t be loaded.</p>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={openSaveAsNew}><Save className="mr-2 h-4 w-4" />Save current view</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </CrmViewTabs>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 md:max-w-xs">
          <ListFilter aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder.replace(/…$/, "")}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="h-9 pl-9"
          />
        </div>
        <CrmFilterSidebar moduleKey={moduleKey} value={filters} onApply={onFiltersChange} dynamicOptions={dynamicOptions} />
        {(activeConditionCount > 0 || search.trim()) && (
          <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={clearFilters}>Clear</Button>
        )}
        {children}

        <div className="flex items-center gap-1 md:ml-auto">
          <Select value={sort.field} onValueChange={(field) => onSortChange({ ...sort, field })}>
            <SelectTrigger className="h-9 w-[136px] text-left sm:w-[180px]" aria-label="Sort by"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sortableFields.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label={sort.direction === "asc" ? "Sorted ascending. Sort descending" : "Sorted descending. Sort ascending"}
            title={sort.direction === "asc" ? "Ascending" : "Descending"}
            onClick={() => onSortChange({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })}
          >
            {sort.direction === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
          </Button>
        </div>
        {showColumnSelector && (
          <CrmColumnSelector columns={[...definition.columns, ...customColumns]} visibleColumns={visibleColumns} onChange={onVisibleColumnsChange} />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label="View actions">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {activeSavedView && (
              <DropdownMenuItem disabled={favoritesQuery.isLoading || favoritesQuery.isError || setFavorite.isPending} onClick={() => void handleToggleFavorite()}>
                <Star className={`mr-2 h-4 w-4 ${isActiveFavorite ? "fill-current text-amber-500" : ""}`} />
                {isActiveFavorite ? "Remove from favourites" : "Add to favourites"}
              </DropdownMenuItem>
            )}
            {activeSavedView && canManageActiveView && (
              <DropdownMenuItem onClick={() => void handleSaveCurrent()}>
                <Save className="mr-2 h-4 w-4" /> Save changes to view
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={openSaveAsNew}>
              <Bookmark className="mr-2 h-4 w-4" /> Save as new view
            </DropdownMenuItem>
            {activeSavedView && (
              <DropdownMenuItem onClick={() => void handleDuplicate()}>
                <Copy className="mr-2 h-4 w-4" /> Duplicate view
              </DropdownMenuItem>
            )}
            {activeSavedView && canManageActiveView && (
              <DropdownMenuItem onClick={openRename}>
                <Pencil className="mr-2 h-4 w-4" /> Rename view
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleResetToDefault}>
              <RotateCcw className="mr-2 h-4 w-4" /> Reset to default
            </DropdownMenuItem>
            {activeSavedView && canManageActiveView && (
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setConfirmDeleteOpen(true)}
              >
                <Trash2 className="mr-2 h-4 w-4" /> Delete view
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Dialog open={saveDialogMode !== null} onOpenChange={(open) => !open && setSaveDialogMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{saveDialogMode === "rename" ? "Rename saved view" : "Save CRM view"}</DialogTitle>
            <DialogDescription>
              Save your current filter conditions, visible columns, and sort order for quick access.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="crm-view-name">View name</Label>
              <Input
                id="crm-view-name"
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
                placeholder="e.g. Qualified Lagos Leads"
                maxLength={80}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Visibility</Label>
              <Select
                value={viewVisibility}
                onValueChange={(v) => setViewVisibility(v as CrmSavedViewVisibility)}
              >
                <SelectTrigger aria-label="View visibility">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="personal">Personal (only you)</SelectItem>
                  {canManageSharedViews && (
                    <SelectItem value="shared">Shared (this company)</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSaveDialogMode(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!viewName.trim() || createView.isPending || updateView.isPending}
              onClick={() => void handleSubmitDialog()}
            >
              {saveDialogMode === "rename" ? "Update" : "Save view"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete saved view?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &ldquo;{activeSavedView?.name}&rdquo;? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void handleConfirmDelete()}
            >
              Delete view
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
