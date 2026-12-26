import { useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Loader2, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CrmRowMenu } from "@/components/crm/CrmListParts";
import { LoadError } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmCustomModules } from "@/hooks/useCrmCustomModules";
import { modulePath, singularOf } from "@/lib/crm/customModules";
import { saveCrmFieldAccess, useCrmRecordFields } from "@/hooks/useCrmCustomFields";
import { supabase } from "@/integrations/supabase/client";
import {
  CRM_FIELD_MODULES,
  CRM_FIELD_TYPE_LABELS,
  fieldKeyFromLabel,
  parseOptions,
  type CrmCustomFieldType,
  type CrmFieldModule,
} from "@/lib/crm/customFields";

type FieldRow = {
  id: string;
  module_key: string;
  field_key: string;
  label: string;
  field_type: CrmCustomFieldType;
  is_required: boolean;
  is_archived: boolean;
  options: string[];
  position: number;
};
type FieldModule = { key: string; label: string; singular: string };
type Access = "edit" | "view" | "hidden";

// CRM admins can change field rules, so they always see every field.
const PROFILES: Array<{ key: string; label: string; canEdit: boolean }> = [
  { key: "sales_manager", label: "Sales Manager", canEdit: true },
  { key: "sales_rep", label: "Sales Rep", canEdit: true },
  { key: "sales_support", label: "Sales Support", canEdit: true },
  { key: "crm_viewer", label: "CRM Viewer", canEdit: false },
];

const message = (error: { message: string; code?: string }) => error.code === "23505"
  ? "A field with this name already exists. If you archived it, restore it instead."
  : error.message;

/** One option per line; repeats and blanks are dropped. */
const readOptions = (text: string) => [...new Set(text.split("\n").map((option) => option.trim()).filter(Boolean))];

export function CrmRecordFieldsManager({ initialModule = "leads" }: { initialModule?: string }) {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const [chosenModule, setModuleKey] = useState(initialModule);
  const [dialog, setDialog] = useState<{ field: FieldRow | null } | null>(null);
  const modulesQuery = useCrmCustomModules();
  const modules: FieldModule[] = [...CRM_FIELD_MODULES, ...modulesQuery.modules.map((item) => ({ key: item.module_key, label: item.label, singular: singularOf(item).toLowerCase() }))];
  const module = modules.find((item) => item.key === chosenModule) ?? CRM_FIELD_MODULES[0];
  const moduleKey = module.key;
  const isStandard = CRM_FIELD_MODULES.some((item) => item.key === moduleKey);
  const available = useCrmRecordFields(isStandard ? moduleKey as CrmFieldModule : "leads");

  const fieldsQuery = useQuery({
    queryKey: ["crm-custom-fields", companyId, "manager"],
    enabled: Boolean(companyId && available.data?.installed),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_custom_fields")
        .select("id,module_key,field_key,label,field_type,is_required,is_archived,options,position")
        .eq("company_id", companyId!)
        .order("position").order("label");
      if (error) throw error;
      return (data ?? []).map((row) => ({ ...row, field_type: row.field_type as CrmCustomFieldType, options: parseOptions(row.options) })) as FieldRow[];
    },
  });
  const allFields = fieldsQuery.data ?? [];
  const active = allFields.filter((field) => field.module_key === moduleKey && !field.is_archived);
  const archived = allFields.filter((field) => field.module_key === moduleKey && field.is_archived);
  const copiesOnConversion = (field: FieldRow) => moduleKey === "leads"
    && allFields.some((other) => other.module_key === "contacts" && !other.is_archived && other.field_key === field.field_key && other.field_type === field.field_type);

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["crm-custom-fields", companyId] }),
    queryClient.invalidateQueries({ queryKey: ["crm-record-fields", companyId] }),
    queryClient.invalidateQueries({ queryKey: ["crm-record-values", companyId] }),
    queryClient.invalidateQueries({ queryKey: ["crm-module-records", companyId] }),
    queryClient.invalidateQueries({ queryKey: ["crm-field-permissions", companyId] }),
  ]);

  const setRequired = useMutation({
    mutationFn: async ({ id, required }: { id: string; required: boolean }) => {
      const { error } = await supabase.from("crm_custom_fields").update({ is_required: required }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: refresh,
    onError: (error) => toast.error("The field could not be changed", { description: message(error) }),
  });
  const move = useMutation({
    mutationFn: async ({ index, by }: { index: number; by: 1 | -1 }) => {
      const order = [...active];
      [order[index], order[index + by]] = [order[index + by], order[index]];
      const results = await Promise.all(order
        .map((field, position) => ({ field, position }))
        .filter(({ field, position }) => field.position !== position)
        .map(({ field, position }) => supabase.from("crm_custom_fields").update({ position }).eq("id", field.id)));
      const failed = results.find((result) => result.error);
      if (failed?.error) throw failed.error;
    },
    onSettled: refresh,
    onError: (error) => toast.error("The order could not be saved", { description: message(error) }),
  });
  const setArchived = useMutation({
    mutationFn: async ({ field, archive }: { field: FieldRow; archive: boolean }) => {
      const { error } = await supabase.rpc(archive ? "crm_delete_custom_field" : "crm_restore_custom_field", { _company_id: companyId!, _module_key: field.module_key, _field_key: field.field_key });
      if (error) throw error;
    },
    onSuccess: async (_result, { field, archive }) => {
      await refresh();
      toast.success(archive ? `${field.label} archived` : `${field.label} restored`, { description: archive ? "Its values are kept. You can restore it below." : undefined });
    },
    onError: (error) => toast.error("The field could not be changed", { description: message(error) }),
  });
  const busy = setRequired.isPending || move.isPending || setArchived.isPending;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold">Fields</h2>
          <p className="mt-1 text-sm text-muted-foreground">Add the details your business needs. They appear on forms, record pages and lists.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!isStandard && <Button asChild size="sm" variant="outline"><Link to={modulePath(moduleKey)}>Open {module.label}</Link></Button>}
          <Button size="sm" disabled={!available.data?.installed || !fieldsQuery.data} onClick={() => setDialog({ field: null })}><Plus data-icon="inline-start" />Add field</Button>
        </div>
      </div>
      <Tabs value={moduleKey} onValueChange={setModuleKey} className="mt-4">
        <TabsList aria-label="Record type" className="h-auto max-w-full flex-wrap justify-start">{modules.map((item) => <TabsTrigger key={item.key} value={item.key}>{item.label}</TabsTrigger>)}</TabsList>
      </Tabs>

      <div className="mt-4">
        {available.data && !available.data.installed ? (
          <p className="rounded-md border p-4 text-sm text-muted-foreground">This feature isn’t switched on yet. Your administrator needs to finish a system update first.</p>
        ) : available.isError || fieldsQuery.isError ? (
          <LoadError subject="your fields" onRetry={() => { void available.refetch(); void fieldsQuery.refetch(); }} retrying={available.isFetching || fieldsQuery.isFetching} />
        ) : !fieldsQuery.data ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading fields</p>
        ) : active.length === 0 ? (
          <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">No extra fields on {module.label.toLowerCase()} yet. For example, you could add “Preferred branch”.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {active.map((field, index) => (
              <li key={field.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                <div className="flex shrink-0">
                  <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy || index === 0} aria-label={`Move ${field.label} up`} onClick={() => move.mutate({ index, by: -1 })}><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy || index === active.length - 1} aria-label={`Move ${field.label} down`} onClick={() => move.mutate({ index, by: 1 })}><ArrowDown className="h-4 w-4" /></Button>
                </div>
                <div className="min-w-0 flex-1 basis-40">
                  <p className="break-words text-sm font-medium">{field.label}</p>
                  <p className="break-words text-xs text-muted-foreground">
                    {CRM_FIELD_TYPE_LABELS[field.field_type]}{field.options.length > 0 && `: ${field.options.join(", ")}`}
                    {copiesOnConversion(field) && " · Copied to the contact when a lead is converted"}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={field.is_required} disabled={busy} onCheckedChange={(required) => setRequired.mutate({ id: field.id, required })} aria-label={`${field.label} is required`} />Required
                </label>
                <CrmRowMenu label={field.label}>
                  <DropdownMenuItem onClick={() => setDialog({ field })}>Edit and set who can see it</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setArchived.mutate({ field, archive: true })}>Archive</DropdownMenuItem>
                </CrmRowMenu>
              </li>
            ))}
          </ul>
        )}
        {active.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{isStandard ? "Making a field required never blocks older records. Staff fill it in the next time they edit one." : "Fill a field in on every existing record before you make it required."}</p>}
      </div>

      {archived.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold">Archived</h3>
          <ul className="mt-2 divide-y rounded-md border">
            {archived.map((field) => (
              <li key={field.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 break-words">{field.label} <Badge variant="outline" className="ml-1">{CRM_FIELD_TYPE_LABELS[field.field_type]}</Badge></span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setArchived.mutate({ field, archive: false })}>Restore</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {dialog && (
        <FieldDialog
          key={dialog.field?.id ?? "new"}
          field={dialog.field}
          module={module}
          nextPosition={(key) => Math.min(500, Math.max(-1, ...allFields.filter((field) => field.module_key === key).map((field) => field.position)) + 1)}
          onClose={() => setDialog(null)}
          onSaved={refresh}
        />
      )}
    </Card>
  );
}

function FieldDialog({ field, module, nextPosition, onClose, onSaved }: {
  field: FieldRow | null;
  module: FieldModule;
  nextPosition: (moduleKey: string) => number;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const { companyId } = useAuth();
  const moduleKey = module.key;
  const isStandard = CRM_FIELD_MODULES.some((item) => item.key === moduleKey);
  const [label, setLabel] = useState(field?.label ?? "");
  const [type, setType] = useState<CrmCustomFieldType>(field?.field_type ?? "text");
  const [optionsText, setOptionsText] = useState(field?.options.join("\n") ?? "");
  const [required, setRequired] = useState(field?.is_required ?? false);
  const [alsoContacts, setAlsoContacts] = useState(false);
  const [access, setAccess] = useState<Record<string, Access>>({});
  const [problem, setProblem] = useState<string | null>(null);

  const accessQuery = useQuery({
    queryKey: ["crm-field-permissions", companyId, moduleKey, field?.field_key],
    enabled: Boolean(companyId && field),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_custom_field_permissions").select("profile,can_read,can_write")
        .eq("company_id", companyId!).eq("module_key", moduleKey).eq("field_key", field!.field_key);
      if (error) throw error;
      return new Map((data ?? []).map((row) => [row.profile, (row.can_write ? "edit" : row.can_read ? "view" : "hidden") as Access]));
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      const options = type === "select" ? readOptions(optionsText) : [];
      if (!field) {
        const modules = moduleKey === "leads" && alsoContacts ? ["leads", "contacts"] : [moduleKey];
        // One request, so either both record types get the field or neither does.
        const { error } = await supabase.from("crm_custom_fields").insert(modules.map((key) => ({
          company_id: companyId!, module_key: key, field_key: fieldKeyFromLabel(label), label: label.trim(),
          field_type: type, is_required: required, options, position: nextPosition(key),
        })));
        if (error) throw error;
        return;
      }
      const { error } = await supabase.from("crm_custom_fields").update({ label: label.trim(), is_required: required, options }).eq("id", field.id);
      if (error) throw error;
      const changed = Object.entries(access).filter(([profile, value]) => value !== (accessQuery.data?.get(profile) ?? "edit"));
      for (const [profile, value] of changed) {
        await saveCrmFieldAccess(
          { company_id: companyId!, module_key: moduleKey, field_key: field.field_key, profile },
          { can_read: value !== "hidden", can_write: value === "edit" },
        );
      }
    },
    onSuccess: async () => { await onSaved(); toast.success(field ? "Field updated" : `${label.trim()} added`); onClose(); },
    onError: (error) => { void onSaved(); setProblem(message(error)); },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const options = readOptions(optionsText);
    const next = !label.trim() ? "Enter a name for the field."
      : !field && !isStandard && fieldKeyFromLabel(label) === "title" ? `Every ${module.singular} already has a name. Choose another name for this field.`
      : type === "select" && options.length === 0 ? "Add at least one choice."
      : options.length > 100 ? "Use at most 100 choices."
      : null;
    setProblem(next);
    if (!next) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{field ? "Edit field" : `Add a field to ${module.label.toLowerCase()}`}</DialogTitle>
          <DialogDescription>{field ? "Renaming a field keeps everything already saved in it." : `Staff fill this in when they add or edit a ${module.singular}.`}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-field-label">Field name</Label>
            <Input id="crm-field-label" autoFocus maxLength={80} placeholder="e.g. Preferred branch" value={label} onChange={(event) => setLabel(event.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-field-type">Type</Label>
            <Select value={type} onValueChange={(value) => setType(value as CrmCustomFieldType)} disabled={Boolean(field)}>
              <SelectTrigger id="crm-field-type"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(CRM_FIELD_TYPE_LABELS).map(([key, name]) => <SelectItem key={key} value={key}>{name}</SelectItem>)}</SelectContent>
            </Select>
            {field && <p className="text-xs text-muted-foreground">The type can’t change. To use another type, archive this field and add a new one.</p>}
          </div>
          {type === "select" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-field-options">Choices, one per line</Label>
              <Textarea id="crm-field-options" rows={4} placeholder={"Lagos\nAbuja"} value={optionsText} onChange={(event) => setOptionsText(event.target.value)} />
            </div>
          )}
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={required} onCheckedChange={(checked) => setRequired(checked === true)} />Required</label>
          {!field && moduleKey === "leads" && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={alsoContacts} onCheckedChange={(checked) => setAlsoContacts(checked === true)} />
              <span>Also add it to contacts<span className="block text-xs text-muted-foreground">The value is then copied across when a lead is converted.</span></span>
            </label>
          )}
          {field && (
            <fieldset className="border-t pt-4">
              <legend className="float-left w-full text-sm font-semibold">Who can use this field</legend>
              <p className="clear-both text-xs text-muted-foreground">People also need access to the {module.singular} itself. Administrators and staff without a CRM profile are not limited here.</p>
              {accessQuery.isError ? <p role="alert" className="mt-3 text-sm text-destructive">These settings couldn’t be loaded. Close this and try again.</p> : (
                <div className="mt-3 space-y-2">
                  {PROFILES.map((profile) => {
                    const value = access[profile.key] ?? accessQuery.data?.get(profile.key) ?? "edit";
                    return (
                      <div key={profile.key} className="flex items-center justify-between gap-3 text-sm">
                        <span id={`crm-field-access-${profile.key}`}>{profile.label}</span>
                        <Select value={!profile.canEdit && value === "edit" ? "view" : value} disabled={!accessQuery.data} onValueChange={(next) => setAccess((current) => ({ ...current, [profile.key]: next as Access }))}>
                          <SelectTrigger className="h-9 w-40" aria-labelledby={`crm-field-access-${profile.key}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {profile.canEdit && <SelectItem value="edit">View and edit</SelectItem>}
                            <SelectItem value="view">View only</SelectItem>
                            <SelectItem value="hidden">Hidden</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    );
                  })}
                </div>
              )}
            </fieldset>
          )}
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}{field ? "Save changes" : "Add field"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
