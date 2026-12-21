import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type Module = { id: string; module_key: string; label: string };
type Field = { id: string; field_key: string; label: string; field_type: string; is_required: boolean; options: unknown; position: number };
type RecordRow = { id: string; values: Record<string, unknown>; created_at: string };

export default function CrmCustomRecords() {
  const { companyId, user, roles, crmProfiles = [] } = useAuth();
  const qc = useQueryClient();
  const canWrite = roles.includes("company_admin") || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const [moduleKey, setModuleKey] = useState("");
  const [recordTitle, setRecordTitle] = useState("");
  const [recordValues, setRecordValues] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);

  const modules = useQuery({
    queryKey: ["crm-usable-modules", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_modules").select("id,module_key,label").eq("company_id", companyId!); if (error) throw error; return data as Module[]; },
  });
  const fields = useQuery({
    queryKey: ["crm-usable-fields", companyId, moduleKey], enabled: !!companyId && !!moduleKey,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_fields").select("id,field_key,label,field_type,is_required,options,position").eq("company_id", companyId!).eq("module_key", moduleKey).order("position"); if (error) throw error; return data as Field[]; },
  });
  const records = useQuery({
    queryKey: ["crm-usable-records", companyId, moduleKey], enabled: !!companyId && !!moduleKey,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_records").select("id,values,created_at").eq("company_id", companyId!).eq("module_key", moduleKey).order("updated_at", { ascending: false }); if (error) throw error; return data as RecordRow[]; },
  });
  const fieldRows = useMemo(() => fields.data ?? [], [fields.data]);
  useEffect(() => { setEditingId(null); setRecordTitle(""); setRecordValues({}); }, [moduleKey]);
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ["crm-usable-records", companyId, moduleKey] }); };
  const reset = () => { setEditingId(null); setRecordTitle(""); setRecordValues({}); };
  const saveRecord = async () => {
    if (!companyId || !user || !moduleKey || !recordTitle.trim()) return;
    const values = { title: recordTitle.trim(), ...Object.fromEntries(fieldRows.map((field) => {
      const raw = recordValues[field.field_key] ?? "";
      if (raw === "") return [field.field_key, null];
      if (field.field_type === "number") return [field.field_key, Number(raw)];
      if (field.field_type === "boolean") return [field.field_key, raw === "true"];
      return [field.field_key, raw];
    })) };
    const query = editingId
      ? supabase.from("crm_custom_records").update({ values }).eq("id", editingId).eq("company_id", companyId).eq("module_key", moduleKey)
      : supabase.from("crm_custom_records").insert({ company_id: companyId, module_key: moduleKey, values, owner_id: user.id });
    const { error } = await query;
    if (error) { toast.error(error.message); return; }
    toast.success(editingId ? "Record updated." : "Record created."); reset(); await refresh();
  };
  const edit = (row: RecordRow) => {
    setEditingId(row.id);
    setRecordTitle(String(row.values.title ?? ""));
    setRecordValues(Object.fromEntries(fieldRows.map((field) => [field.field_key, row.values[field.field_key] == null ? "" : String(row.values[field.field_key])] )));
  };

  return <div>
    <PageHeader title="Custom Modules" description="Use tenant-defined CRM modules and records." />
    <div className="space-y-5 p-6">
      {modules.isError && <p role="alert" className="text-sm text-destructive">{modules.error.message}</p>}
      <Card className="max-w-xl space-y-3 p-5"><Label>Module</Label><Select value={moduleKey} onValueChange={setModuleKey}><SelectTrigger><SelectValue placeholder="Choose a custom module" /></SelectTrigger><SelectContent>{(modules.data ?? []).map((module) => <SelectItem key={module.id} value={module.module_key}>{module.label}</SelectItem>)}</SelectContent></Select></Card>
      {moduleKey && <>
        {canWrite && <Card className="space-y-4 p-5"><h2 className="font-semibold">{editingId ? "Edit record" : "New record"}</h2><div className="space-y-1"><Label htmlFor="crm-custom-record-title">Record title</Label><Input id="crm-custom-record-title" value={recordTitle} onChange={(event) => setRecordTitle(event.target.value)} maxLength={160} /></div><div className="grid gap-3 md:grid-cols-2">{fieldRows.map((field) => <div className="space-y-1" key={field.id}><Label>{field.label}{field.is_required ? " *" : ""}</Label>{field.field_type === "select" || field.field_type === "boolean" ? <Select value={recordValues[field.field_key] ?? ""} onValueChange={(value) => setRecordValues((current) => ({ ...current, [field.field_key]: value }))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{(field.field_type === "boolean" ? ["true", "false"] : Array.isArray(field.options) ? field.options.map(String) : []).map((option) => <SelectItem key={option} value={option}>{field.field_type === "boolean" ? option === "true" ? "Yes" : "No" : option}</SelectItem>)}</SelectContent></Select> : <Input type={field.field_type === "number" ? "number" : field.field_type === "date" ? "date" : "text"} required={field.is_required} value={recordValues[field.field_key] ?? ""} onChange={(event) => setRecordValues((current) => ({ ...current, [field.field_key]: event.target.value }))} />}</div>)}</div><div className="flex gap-2"><Button disabled={!recordTitle.trim()} onClick={() => void saveRecord()}>{editingId ? "Save changes" : "Create record"}</Button>{editingId && <Button variant="outline" onClick={reset}>Cancel</Button>}</div></Card>}
        <Card className="overflow-x-auto"><table className="w-full text-sm"><thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-3">Record</th>{fieldRows.map((field) => <th key={field.id} className="px-4 py-3">{field.label}</th>)}{canWrite && <th className="px-4 py-3">Actions</th>}</tr></thead><tbody>{(records.data ?? []).map((row) => <tr key={row.id} className="border-b last:border-0"><td className="px-4 py-3 font-medium">{String(row.values.title ?? "Untitled")}</td>{fieldRows.map((field) => <td key={field.id} className="px-4 py-3">{row.values[field.field_key] == null ? "—" : String(row.values[field.field_key])}</td>)}{canWrite && <td className="px-4 py-3"><Button variant="outline" size="sm" onClick={() => edit(row)}>Edit</Button></td>}</tr>)}</tbody></table>{records.data?.length === 0 && <p className="p-5 text-sm text-muted-foreground">No records in this module yet.</p>}{records.isError && <p role="alert" className="p-5 text-sm text-destructive">{records.error.message}</p>}</Card>
      </>}
    </div>
  </div>;
}
