import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Module = { id: string; module_key: string; label: string };
type Field = { id: string; field_key: string; label: string; field_type: string; is_required: boolean; options: unknown; position: number; can_read: boolean; can_write: boolean };
type Layout = { id: string; name: string; field_order: string[] };
type RecordRow = { id: string; values: Record<string, unknown>; created_at: string; updated_at: string };

export default function CrmCustomRecords() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  const [moduleKey, setModuleKey] = useState("");
  const [layoutId, setLayoutId] = useState("");
  const [recordTitle, setRecordTitle] = useState("");
  const [recordValues, setRecordValues] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);

  const modules = useQuery({
    queryKey: ["crm-usable-modules", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_modules").select("id,module_key,label").eq("company_id", companyId!); if (error) throw error; return data as Module[]; },
  });
  const fields = useQuery({
    queryKey: ["crm-usable-fields", companyId, moduleKey, user?.id], enabled: !!companyId && !!moduleKey && !!user,
    queryFn: async () => { const { data, error } = await supabase.rpc("crm_list_custom_fields", { _company_id: companyId!, _module_key: moduleKey, _owner_id: user!.id }); if (error) throw error; return data as Field[]; },
  });
  const layouts = useQuery({
    queryKey: ["crm-usable-layouts", companyId, moduleKey], enabled: !!companyId && !!moduleKey,
    queryFn: async () => { const { data, error } = await supabase.rpc("crm_list_custom_layouts", { _company_id: companyId!, _module_key: moduleKey, _owner_id: user!.id }); if (error) throw error; return (data ?? []).map((row) => ({ ...row, field_order: Array.isArray(row.field_order) ? row.field_order.map(String) : [] })) as Layout[]; },
  });
  const records = useQuery({
    queryKey: ["crm-usable-records", companyId, moduleKey], enabled: !!companyId && !!moduleKey,
    queryFn: async () => { const { data, error } = await supabase.rpc("crm_list_custom_records", { _company_id: companyId!, _module_key: moduleKey }); if (error) throw error; return data as RecordRow[]; },
  });
  useEffect(() => { setEditingId(null); setRecordTitle(""); setRecordValues({}); setLayoutId(""); }, [moduleKey]);
  useEffect(() => { if (!layoutId && layouts.data?.length) setLayoutId(layouts.data.find((layout) => layout.name === "Default")?.id ?? layouts.data[0].id); }, [layoutId, layouts.data]);
  const fieldRows = useMemo(() => fields.data ?? [], [fields.data]);
  const visibleFields = useMemo(() => {
    const selectedLayout = layouts.data?.find((layout) => layout.id === layoutId);
    const order = selectedLayout?.field_order ?? [];
    return fieldRows.filter((field) => field.can_read).sort((a, b) => {
      const ai = order.indexOf(a.field_key); const bi = order.indexOf(b.field_key);
      return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi) || a.position - b.position;
    });
  }, [fieldRows, layoutId, layouts.data]);
  const writableFields = useMemo(() => fieldRows.filter((field) => field.can_write), [fieldRows]);
  useEffect(() => { setRecordValues({}); }, [layoutId]);
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ["crm-usable-records", companyId, moduleKey] }); };
  const reset = () => { setEditingId(null); setRecordTitle(""); setRecordValues({}); };
  const saveRecord = async () => {
    if (!companyId || !user || !moduleKey || !recordTitle.trim()) return;
    const values: Record<string, unknown> = { title: recordTitle.trim() };
    for (const field of writableFields) {
      const raw = recordValues[field.field_key] ?? "";
      values[field.field_key] = raw === "" ? null : field.field_type === "number" ? Number(raw) : field.field_type === "boolean" ? raw === "true" : raw;
    }
    const { error } = await supabase.rpc("crm_save_custom_record", { _company_id: companyId, _module_key: moduleKey, _record_id: editingId, _values: values as Json });
    if (error) { toast.error(error.message); return; }
    toast.success(editingId ? "Record updated." : "Record created."); reset(); await refresh();
  };
  const edit = (row: RecordRow) => {
    setEditingId(row.id); setRecordTitle(String(row.values.title ?? ""));
    setRecordValues(Object.fromEntries(writableFields.map((field) => [field.field_key, row.values[field.field_key] == null ? "" : String(row.values[field.field_key])] )));
  };

  return <div>
    <PageHeader title="Custom Modules" description="Use the CRM modules and records your company set up." />
    <CrmNavigation />
    <div className="space-y-5 p-6">
      {modules.isLoading && <p className="text-sm text-muted-foreground">Loading custom modules…</p>}
      {modules.isError && <p role="alert" className="text-sm text-destructive">{modules.error.message}</p>}
      <Card className="max-w-xl space-y-3 p-5"><Label>Module</Label><Select value={moduleKey} onValueChange={setModuleKey}><SelectTrigger><SelectValue placeholder="Choose a custom module" /></SelectTrigger><SelectContent>{(modules.data ?? []).map((module) => <SelectItem key={module.id} value={module.module_key}>{module.label}</SelectItem>)}</SelectContent></Select>{modules.data?.length === 0 && <p className="text-sm text-muted-foreground">No custom modules are available to your CRM profile.</p>}</Card>
      {moduleKey && <>
        {layouts.data && layouts.data.length > 0 && <Card className="max-w-xl space-y-2 p-4"><Label>Record layout</Label><Select value={layoutId} onValueChange={setLayoutId}><SelectTrigger><SelectValue placeholder="Choose a saved layout" /></SelectTrigger><SelectContent>{layouts.data.map((layout) => <SelectItem key={layout.id} value={layout.id}>{layout.name}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">Saved layouts control the order of fields in this module.</p></Card>}
        {writableFields.length > 0 && <Card className="space-y-4 p-5"><h2 className="font-semibold">{editingId ? "Edit record" : "New record"}</h2><div className="space-y-1"><Label htmlFor="crm-custom-record-title">Record title</Label><Input id="crm-custom-record-title" value={recordTitle} onChange={(event) => setRecordTitle(event.target.value)} maxLength={160} /></div><div className="grid gap-3 md:grid-cols-2">{visibleFields.filter((field) => field.can_write).map((field) => <div className="space-y-1" key={field.id}><Label>{field.label}{field.is_required ? " *" : ""}</Label>{field.field_type === "select" || field.field_type === "boolean" ? <Select value={recordValues[field.field_key] ?? ""} onValueChange={(value) => setRecordValues((current) => ({ ...current, [field.field_key]: value }))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{(field.field_type === "boolean" ? ["true", "false"] : Array.isArray(field.options) ? field.options.map(String) : []).map((option) => <SelectItem key={option} value={option}>{field.field_type === "boolean" ? option === "true" ? "Yes" : "No" : option}</SelectItem>)}</SelectContent></Select> : <Input type={field.field_type === "number" ? "number" : field.field_type === "date" ? "date" : "text"} required={field.is_required} value={recordValues[field.field_key] ?? ""} onChange={(event) => setRecordValues((current) => ({ ...current, [field.field_key]: event.target.value }))} />}</div>)}</div><div className="flex gap-2"><Button disabled={!recordTitle.trim()} onClick={() => void saveRecord()}>{editingId ? "Save changes" : "Create record"}</Button>{editingId && <Button variant="outline" onClick={reset}>Cancel</Button>}</div></Card>}
        <Card className="overflow-x-auto"><table className="w-full text-sm"><thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-3">Record</th>{visibleFields.map((field) => <th key={field.id} className="px-4 py-3">{field.label}</th>)}{writableFields.length > 0 && <th className="px-4 py-3">Actions</th>}</tr></thead><tbody>{(records.data ?? []).map((row) => <tr key={row.id} className="border-b last:border-0"><td className="px-4 py-3 font-medium">{String(row.values.title ?? "Untitled")}</td>{visibleFields.map((field) => <td key={field.id} className="px-4 py-3">{row.values[field.field_key] == null ? "—" : String(row.values[field.field_key])}</td>)}{writableFields.length > 0 && <td className="px-4 py-3"><Button variant="outline" size="sm" onClick={() => edit(row)}>Edit</Button></td>}</tr>)}</tbody></table>{records.data?.length === 0 && <p className="p-5 text-sm text-muted-foreground">No records in this module yet.</p>}{records.isLoading && <p className="p-5 text-sm text-muted-foreground">Loading records…</p>}{records.isError && <p role="alert" className="p-5 text-sm text-destructive">{records.error.message}</p>}</Card>
      </>}
    </div>
  </div>;
}
