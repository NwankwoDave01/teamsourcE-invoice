import { useState } from "react";
import {
  ArrowDownUp,
  Bookmark,
  Copy,
  Filter,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Save,
  Search,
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
import { useCrmSavedViewFavorites, useSetCrmSavedViewFavorite } from "@/hooks/useCrmSavedViewPreferences";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CrmAdvancedFilterBuilder } from "./CrmAdvancedFilterBuilder";
import { CrmColumnSelector } from "./CrmColumnSelector";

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
  showColumnSelector?: boolean;
  showAdvancedFilterButton?: boolean;
  dynamicOptions?: Record<string, CrmSelectOption[]>;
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
  showColumnSelector = true,
  showAdvancedFilterButton = true,
  dynamicOptions,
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

  const [builderOpen, setBuilderOpen] = useState(false);
  const [selectedViewId, setSelectedViewId] = useState<string>(definition.standardViews[0]?.id ?? "default");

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
      setSelectedViewId(viewId);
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
    const defaultStd = definition.standardViews[0];
    setSelectedViewId(defaultStd?.id ?? "default");
    onSearchChange("");
    onFiltersChange(createEmptyFilterConfig());
    onSortChange(definition.defaultSort);
    onVisibleColumnsChange(getDefaultVisibleColumns(moduleKey));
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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={searchPlaceholder}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-9"
          />
        </div>

        <Select value={selectedViewId} onValueChange={handleSelectView}>
          <SelectTrigger className="w-[210px]" aria-label="Saved views selector">
            <div className="flex items-center gap-1.5 truncate">
              <Bookmark className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <SelectValue placeholder="Select view" />
            </div>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Standard Views</SelectLabel>
              {definition.standardViews.map((sv) => (
                <SelectItem key={sv.id} value={sv.id}>
                  {sv.name}
                </SelectItem>
              ))}
            </SelectGroup>
            {favoriteViews.length > 0 && (
              <SelectGroup>
                <SelectLabel>Favourites</SelectLabel>
                {favoriteViews.map((favoriteView) => (
                  <SelectItem key={`favorite-${favoriteView.id}`} value={favoriteView.id}>
                    {favoriteView.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {personalViews.filter((view) => !favoriteIds.has(view.id)).length > 0 && (
              <SelectGroup>
                <SelectLabel>Personal Views</SelectLabel>
                {personalViews.filter((view) => !favoriteIds.has(view.id)).map((pv) => (
                  <SelectItem key={pv.id} value={pv.id}>
                    {pv.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {sharedViews.filter((view) => !favoriteIds.has(view.id)).length > 0 && (
              <SelectGroup>
                <SelectLabel>Shared Company Views</SelectLabel>
                {sharedViews.filter((view) => !favoriteIds.has(view.id)).map((sh) => (
                  <SelectItem key={sh.id} value={sh.id}>
                    {sh.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>

        {showAdvancedFilterButton && (
          <Button
            type="button"
            variant={builderOpen || activeConditionCount > 0 ? "secondary" : "outline"}
            size="sm"
            className="gap-1.5"
            onClick={() => setBuilderOpen((v) => !v)}
          >
            <Filter className="h-4 w-4" />
            Filters
            {activeConditionCount > 0 && (
              <Badge variant="default" className="ml-0.5 h-5 px-1.5 text-[11px]">
                {activeConditionCount}
              </Badge>
            )}
          </Button>
        )}

        <div className="flex items-center gap-1">
          <Select
            value={sort.field}
            onValueChange={(field) => onSortChange({ ...sort, field })}
          >
            <SelectTrigger className="h-9 w-[150px]" aria-label="Sort field">
              <div className="flex items-center gap-1.5 truncate">
                <ArrowDownUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <SelectValue />
              </div>
            </SelectTrigger>
            <SelectContent>
              {sortableFields.map((f) => (
                <SelectItem key={f.key} value={f.key}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 px-2.5 text-xs"
            aria-label="Toggle sort direction"
            onClick={() =>
              onSortChange({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })
            }
          >
            {sort.direction === "asc" ? "ASC" : "DESC"}
          </Button>
        </div>

        {showColumnSelector && (
          <CrmColumnSelector
            columns={definition.columns}
            visibleColumns={visibleColumns}
            onChange={onVisibleColumnsChange}
          />
        )}

        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={openSaveAsNew}>
          <Save className="h-4 w-4" />
          Save view
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="View actions">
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

      {(activeConditionCount > 0 || activeSavedView || favoritesQuery.isError) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {favoritesQuery.isError && (
            <Badge variant="outline">Favourites are unavailable until the saved-view preferences migration is installed.</Badge>
          )}
          {activeSavedView && (
            <Badge variant="outline" className="gap-1">
              {activeSavedView.visibility === "shared" ? "Shared view:" : "Personal view:"}{" "}
              <span className="font-medium text-foreground">{activeSavedView.name}</span>
            </Badge>
          )}
          {activeConditionCount > 0 && (
            <Badge variant="secondary">
              {activeConditionCount} active {activeConditionCount === 1 ? "filter" : "filters"} (
              {filters.match === "all" ? "ALL" : "ANY"})
            </Badge>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={handleResetToDefault}
          >
            Clear &amp; reset
          </Button>
        </div>
      )}

      {showAdvancedFilterButton && (
        <CrmAdvancedFilterBuilder
          open={builderOpen}
          fields={definition.fields}
          value={filters}
          dynamicOptions={dynamicOptions}
          onApply={onFiltersChange}
          onClear={() => onFiltersChange(createEmptyFilterConfig())}
          onClose={() => setBuilderOpen(false)}
        />
      )}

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
