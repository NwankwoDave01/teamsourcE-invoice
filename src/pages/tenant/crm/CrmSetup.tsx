import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

const profiles = ["crm_admin", "sales_manager", "sales_rep", "sales_support", "crm_viewer"] as const;
type Profile = typeof profiles[number];
type SetupTab = "users" | "profiles" | "modules" | "audit";
type Member = { user_id: string; display_name: string | null; company_role: string | null; crm_profiles: string[] };
type Module = { id: string; module_key: string; label: string; description: string | null };
type Field = { id: string; module_key: string; field_key: string; label: string; field_type: string; is_required: boolean; is_archived: boolean; options: unknown; position: number };
type Layout = { id: string; module_key: string; name: string; field_order: string[] };
type AuditRow = { id: number; action: string; entity_type: string; entity_id: string; actor_id: string | null; occurred_at: string; before_state: unknown; after_state: unknown };

export default function CrmSetup() {
  const { companyId, user } = useAuth();
  return <CrmSetupContent key={`${user?.id}:${companyId}`} />;
}

function CrmSetupContent() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<SetupTab>("users");
  const [selectedMember, setSelectedMember] = useState("");
  const [selectedProfile, setSelectedProfile] = useState<Profile>("sales_rep");
  const [moduleLabel, setModuleLabel] = useState("");
  const [fieldModule, setFieldModule] = useState("");
  const [fieldLabel, setFieldLabel] = useState("");
  const [fieldKey, setFieldKey] = useState("");
  const [fieldType, setFieldType] = useState("text");
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldOptions, setFieldOptions] = useState("");
  const [layoutName, setLayoutName] = useState("Default");
  const [recordModule, setRecordModule] = useState("");
  const [recordValues, setRecordValues] = useState<Record<string, string>>({});
  const [recordTitle, setRecordTitle] = useState("");
  const [fieldOrder, setFieldOrder] = useState<string[]>([]);
  const [layoutId, setLayoutId] = useState("");
  const [fieldPermissionProfile, setFieldPermissionProfile] = useState<Profile>("sales_rep");
  const [fieldPermissionRead, setFieldPermissionRead] = useState(true);
  const [fieldPermissionWrite, setFieldPermissionWrite] = useState(false);
  const [settingsSearch, setSettingsSearch] = useState("");
  const [teamName, setTeamName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [teamMemberId, setTeamMemberId] = useState("");

  const members = useQuery({
    queryKey: ["crm-setup-members", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.rpc("crm_list_members", { _company_id: companyId! }); if (error) throw error; return data as Member[]; },
  });
  const assignments = useQuery({
    queryKey: ["crm-profile-assignments", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_profile_assignments").select("id,user_id,profile,module_key,scope").eq("company_id", companyId!); if (error) throw error; return data; },
  });
  const teams = useQuery({
    queryKey: ["crm-teams", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_teams").select("id,name").eq("company_id", companyId!); if (error) throw error; return data; },
  });
  const teamMemberships = useQuery({
    queryKey: ["crm-team-members", companyId, teamId], enabled: !!companyId && !!teamId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_team_members").select("user_id").eq("company_id", companyId!).eq("team_id", teamId); if (error) throw error; return data; },
  });
  const catalogue = useQuery({
    queryKey: ["crm-profile-catalogue"],
    queryFn: async () => { const { data, error } = await supabase.from("crm_profile_permissions").select("profile,module_key,permission_key,scope"); if (error) throw error; return data; },
  });
  const modules = useQuery({
    queryKey: ["crm-custom-modules", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_modules").select("id,module_key,label,description").eq("company_id", companyId!); if (error) throw error; return data as Module[]; },
  });
  const fields = useQuery({
    queryKey: ["crm-custom-fields", companyId], enabled: !!companyId,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_fields").select("id,module_key,field_key,label,field_type,is_required,is_archived,options,position").eq("company_id", companyId!).order("position"); if (error) throw error; return data as Field[]; },
  });
  const customRecords = useQuery({
    queryKey: ["crm-custom-records", companyId, recordModule], enabled: !!companyId && !!recordModule,
    queryFn: async () => { const { data, error } = await supabase.rpc("crm_list_custom_records", { _company_id: companyId!, _module_key: recordModule }); if (error) throw error; return data; },
  });
  const layouts = useQuery({
    queryKey: ["crm-layouts", companyId, fieldModule], enabled: !!companyId && !!fieldModule,
    queryFn: async () => { const { data, error } = await supabase.from("crm_layouts").select("id,module_key,name,field_order").eq("company_id", companyId!).eq("module_key", fieldModule).order("name"); if (error) throw error; return (data ?? []).map((row) => ({ ...row, field_order: Array.isArray(row.field_order) ? row.field_order.map(String) : [] })) as Layout[]; },
  });
  const fieldPermissions = useQuery({
    queryKey: ["crm-field-permissions", companyId, fieldModule], enabled: !!companyId && !!fieldModule,
    queryFn: async () => { const { data, error } = await supabase.from("crm_custom_field_permissions").select("field_key,profile,can_read,can_write").eq("company_id", companyId!).eq("module_key", fieldModule); if (error) throw error; return data; },
  });
  const audit = useQuery({
    queryKey: ["crm-settings-audit", companyId], enabled: !!companyId && tab === "audit",
    queryFn: async () => { const { data, error } = await supabase.from("crm_settings_audit").select("id,action,entity_type,entity_id,actor_id,occurred_at,before_state,after_state").eq("company_id", companyId!).order("occurred_at", { ascending: false }).limit(200); if (error) throw error; return data as AuditRow[]; },
  });
  const profileRows = useMemo(() => catalogue.data ?? [], [catalogue.data]);
  const setupSearchResults = useMemo(() => {
    const term = settingsSearch.trim().toLowerCase();
    if (!term) return [] as Array<{ kind: SetupTab; label: string; detail: string; moduleKey?: string; memberId?: string }>;
    const results: Array<{ kind: SetupTab; label: string; detail: string; moduleKey?: string; memberId?: string }> = [];
    for (const member of members.data ?? []) if (`${member.display_name ?? ""} ${member.company_role ?? ""} ${member.crm_profiles.join(" ")}`.toLowerCase().includes(term)) results.push({ kind: "users", label: member.display_name || member.user_id, detail: [member.company_role, ...member.crm_profiles].filter(Boolean).join(" · ") || "Company member", memberId: member.user_id });
    for (const team of teams.data ?? []) if (team.name.toLowerCase().includes(term)) results.push({ kind: "users", label: team.name, detail: "CRM team" });
    for (const row of profileRows) if (`${row.profile} ${row.module_key} ${row.permission_key} ${row.scope}`.toLowerCase().includes(term)) results.push({ kind: "profiles", label: row.permission_key, detail: `${row.profile.replace(/_/g, " ")} · ${row.module_key} · ${row.scope}` });
    for (const module of modules.data ?? []) if (`${module.label} ${module.module_key} ${module.description ?? ""}`.toLowerCase().includes(term)) results.push({ kind: "modules", label: module.label, detail: `Module · ${module.module_key}`, moduleKey: module.module_key });
    for (const field of fields.data ?? []) if (`${field.label} ${field.field_key} ${field.module_key} ${field.field_type}`.toLowerCase().includes(term)) results.push({ kind: "modules", label: field.label, detail: `Field · ${field.module_key} · ${field.field_key}`, moduleKey: field.module_key });
    for (const layout of layouts.data ?? []) if (`${layout.name} ${layout.module_key}`.toLowerCase().includes(term)) results.push({ kind: "modules", label: layout.name, detail: `Layout · ${layout.module_key}`, moduleKey: layout.module_key });
    for (const row of audit.data ?? []) if (`${row.action} ${row.entity_type} ${row.entity_id} ${JSON.stringify(row.after_state ?? row.before_state ?? {})}`.toLowerCase().includes(term)) results.push({ kind: "audit", label: `${row.action} · ${row.entity_type}`, detail: new Date(row.occurred_at).toLocaleString() });
    return results.slice(0, 30);
  }, [audit.data, fields.data, layouts.data, members.data, modules.data, profileRows, settingsSearch, teams.data]);
  const orderedModuleFields = useMemo(() => {
    const rows = (fields.data ?? []).filter((field) => field.module_key === fieldModule && !field.is_archived);
    return [...rows].sort((a, b) => fieldOrder.indexOf(a.field_key) - fieldOrder.indexOf(b.field_key));
  }, [fields.data, fieldModule, fieldOrder]);
  const selectedFields = useMemo(() => {
    const rows = (fields.data ?? []).filter((field) => field.module_key === recordModule && !field.is_archived);
    const savedOrder = recordModule === fieldModule ? fieldOrder : [];
    return [...rows].sort((a, b) => (savedOrder.length ? savedOrder.indexOf(a.field_key) - savedOrder.indexOf(b.field_key) : a.position - b.position));
  }, [fields.data, recordModule, fieldModule, fieldOrder]);
  useEffect(() => {
    const saved = layouts.data?.find((layout) => layout.id === layoutId) ?? layouts.data?.find((layout) => layout.name === "Default");
    const actual = (fields.data ?? []).filter((field) => field.module_key === fieldModule).sort((a, b) => a.position - b.position).map((field) => field.field_key);
    const requested = saved?.field_order ?? [];
    setFieldOrder([...requested.filter((key) => actual.includes(key)), ...actual.filter((key) => !requested.includes(key))]);
    if (!layoutId && saved) setLayoutId(saved.id);
  }, [fields.data, fieldModule, layouts.data, layoutId]);
  const refresh = async () => { await Promise.all([qc.invalidateQueries({ queryKey: ["crm-profile-assignments", companyId] }), qc.invalidateQueries({ queryKey: ["crm-setup-members", companyId] }), qc.invalidateQueries({ queryKey: ["crm-teams", companyId] }), qc.invalidateQueries({ queryKey: ["crm-team-members", companyId] }), qc.invalidateQueries({ queryKey: ["crm-custom-modules", companyId] }), qc.invalidateQueries({ queryKey: ["crm-custom-fields", companyId] }), qc.invalidateQueries({ queryKey: ["crm-custom-records", companyId] }), qc.invalidateQueries({ queryKey: ["crm-layouts", companyId] }), qc.invalidateQueries({ queryKey: ["crm-field-permissions", companyId] }), qc.invalidateQueries({ queryKey: ["crm-settings-audit", companyId] })]); };

  const assign = useMutation({
    mutationFn: async () => {
      if (!companyId || !selectedMember || selectedMember === user?.id) throw new Error("Choose another active company member.");
      const { error } = await supabase.rpc("crm_assign_profile_bundle", { _company_id: companyId, _user_id: selectedMember, _profile: selectedProfile });
      if (error) throw error;
    }, onSuccess: async () => { toast.success("CRM profile assigned."); await refresh(); }, onError: (error) => toast.error(error.message),
  });
  const revoke = useMutation({
    mutationFn: async ({ userId, profile }: { userId: string; profile: string }) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.rpc("crm_revoke_profile_bundle", { _company_id: companyId, _user_id: userId, _profile: profile });
      if (error) throw error;
    }, onSuccess: async () => { toast.success("CRM profile revoked."); await refresh(); }, onError: (error) => toast.error(error.message),
  });
  const createTeam = useMutation({
    mutationFn: async () => { if (!companyId || !teamName.trim()) throw new Error("Enter a team name."); const { error } = await supabase.from("crm_teams").insert({ company_id: companyId, name: teamName.trim() }); if (error) throw error; },
    onSuccess: async () => { setTeamName(""); await refresh(); toast.success("CRM team created."); }, onError: (error) => toast.error(error.message),
  });
  const addTeamMember = useMutation({
    mutationFn: async () => { if (!companyId || !teamId || !teamMemberId) throw new Error("Choose a team and active member."); const { error } = await supabase.from("crm_team_members").insert({ company_id: companyId, team_id: teamId, user_id: teamMemberId }); if (error) throw error; },
    onSuccess: async () => { setTeamMemberId(""); await refresh(); toast.success("Member added to CRM team."); }, onError: (error) => toast.error(error.message),
  });
  const createModule = useMutation({
    mutationFn: async () => {
      if (!companyId) throw new Error("No active company.");
      const label = moduleLabel.trim(); const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      if (key.length < 2 || key.length > 40) throw new Error("Use a module name that produces a 2 to 40 character key.");
      const { error } = await supabase.from("crm_custom_modules").insert({ company_id: companyId, module_key: key, label }); if (error) throw error;
    }, onSuccess: async () => { setModuleLabel(""); await refresh(); toast.success("Custom module created."); }, onError: (error) => toast.error(error.message),
  });
  const updateModule = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => { const { error } = await supabase.from("crm_custom_modules").update({ label }).eq("id", id); if (error) throw error; },
    onSuccess: async () => { await refresh(); toast.success("Module updated."); }, onError: (error) => toast.error(error.message),
  });
  const createField = useMutation({
    mutationFn: async () => {
      if (!companyId || !fieldModule) throw new Error("Choose a custom module.");
      const options = fieldType === "select" ? fieldOptions.split(",").map((option) => option.trim()).filter(Boolean) : [];
      if (fieldType === "select" && (!options.length || options.length > 100)) throw new Error("Select fields need between 1 and 100 comma-separated options.");
      const { error } = await supabase.from("crm_custom_fields").insert({ company_id: companyId, module_key: fieldModule, field_key: fieldKey.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"), label: fieldLabel.trim(), field_type: fieldType, is_required: fieldRequired, options, position: (fields.data ?? []).filter((f) => f.module_key === fieldModule && !f.is_archived).length }); if (error) throw error;
    }, onSuccess: async () => { setFieldLabel(""); setFieldKey(""); setFieldOptions(""); setFieldRequired(false); await refresh(); toast.success("Custom field created."); }, onError: (error) => toast.error(error.message),
  });
  const saveLayout = useMutation({
    mutationFn: async () => {
      if (!companyId || !fieldModule) throw new Error("Choose a custom module.");
      const { error } = await supabase.from("crm_layouts").upsert({ company_id: companyId, module_key: fieldModule, name: layoutName.trim() || "Default", field_order: fieldOrder }, { onConflict: "company_id,module_key,name" }); if (error) throw error;
    }, onSuccess: async () => { await refresh(); toast.success("Layout saved."); }, onError: (error) => toast.error(error.message),
  });
  const updateField = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { label?: string; is_required?: boolean } }) => { const { error } = await supabase.from("crm_custom_fields").update(patch).eq("id", id); if (error) throw error; },
    onSuccess: async () => { await refresh(); toast.success("Field updated."); }, onError: (error) => toast.error(error.message),
  });
  const deleteField = useMutation({
    mutationFn: async (field: Field) => { if (!companyId) throw new Error("No active company."); const { error } = await supabase.rpc("crm_delete_custom_field", { _company_id: companyId, _module_key: field.module_key, _field_key: field.field_key }); if (error) throw error; },
    onSuccess: async () => { await refresh(); toast.success("Field deleted."); }, onError: (error) => toast.error(error.message),
  });
  const restoreField = useMutation({
    mutationFn: async (field: Field) => { if (!companyId) throw new Error("No active company."); const { error } = await supabase.rpc("crm_restore_custom_field", { _company_id: companyId, _module_key: field.module_key, _field_key: field.field_key }); if (error) throw error; },
    onSuccess: async () => { await refresh(); toast.success("Custom field restored."); }, onError: (error) => toast.error(error.message),
  });
  const saveRecord = useMutation({
    mutationFn: async () => {
      if (!companyId || !recordModule) throw new Error("Choose a custom module.");
      const values = { title: recordTitle.trim(), ...Object.fromEntries(selectedFields.map((field) => {
        const raw = recordValues[field.field_key] ?? "";
        if (raw === "") return [field.field_key, null];
        if (field.field_type === "number") return [field.field_key, Number(raw)];
        if (field.field_type === "boolean") return [field.field_key, raw === "true"];
        return [field.field_key, raw];
      })) };
      if (!values.title) throw new Error("Enter a record title.");
      const { error } = await supabase.rpc("crm_save_custom_record", { _company_id: companyId, _module_key: recordModule, _record_id: null, _values: values }); if (error) throw error;
    }, onSuccess: async () => { setRecordTitle(""); setRecordValues({}); await refresh(); toast.success("Record saved."); }, onError: (error) => toast.error(error.message),
  });
  const saveFieldPermission = useMutation({
    mutationFn: async (field: Field) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.from("crm_custom_field_permissions").upsert({ company_id: companyId, module_key: field.module_key, field_key: field.field_key, profile: fieldPermissionProfile, can_read: fieldPermissionRead || fieldPermissionWrite, can_write: fieldPermissionWrite }, { onConflict: "company_id,module_key,field_key,profile" });
      if (error) throw error;
    }, onSuccess: async () => { await refresh(); toast.success("Field permissions saved."); }, onError: (error) => toast.error(error.message),
  });

  return <div>
    <PageHeader title="CRM Setup" description="Manage CRM access, role permissions, custom modules, fields and layouts." />
    <div className="space-y-5 p-6">
      <div className="max-w-lg space-y-2"><Label htmlFor="crm-settings-search">Search loaded CRM settings</Label><Input id="crm-settings-search" placeholder="Search users, teams, permissions, modules, fields, layouts, audit…" value={settingsSearch} onChange={(event) => setSettingsSearch(event.target.value)} /></div>
      {settingsSearch.trim() && <Card className="space-y-2 p-4"><h2 className="text-sm font-semibold">Matching settings</h2>{setupSearchResults.length ? setupSearchResults.map((result, index) => <button key={`${result.kind}-${result.label}-${index}`} type="button" className="flex w-full items-center justify-between gap-3 rounded border px-3 py-2 text-left text-sm hover:bg-muted/50" onClick={() => { setTab(result.kind); if (result.moduleKey) { setFieldModule(result.moduleKey); setRecordModule(result.moduleKey); } if (result.memberId) setSelectedMember(result.memberId); }}><span className="font-medium">{result.label}<span className="ml-2 font-normal text-muted-foreground">{result.detail}</span></span><span className="text-xs capitalize text-muted-foreground">{result.kind}</span></button>) : <p className="text-sm text-muted-foreground">No matches in the settings currently loaded for this company.</p>}</Card>}
      <div role="tablist" aria-label="CRM setup sections" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Card className="space-y-2 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">General</p><Button role="tab" aria-selected={tab === "users"} variant={tab === "users" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("users")}>Users & teams</Button></Card><Card className="space-y-2 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Security</p><Button role="tab" aria-selected={tab === "profiles"} variant={tab === "profiles" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("profiles")}>Profiles & permissions</Button></Card><Card className="space-y-2 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customization</p><Button role="tab" aria-selected={tab === "modules"} variant={tab === "modules" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("modules")}>Modules, fields & layouts</Button></Card><Card className="space-y-2 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Governance</p><Button role="tab" aria-selected={tab === "audit"} variant={tab === "audit" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("audit")}>Settings audit history</Button></Card></div>
      {tab === "users" && <>
        <Card className="space-y-4 p-5"><h2 className="font-semibold">Assign a CRM profile</h2><p className="text-sm text-muted-foreground">Company role access remains separate. Assignments are checked by Supabase and cannot grant other product access.</p><div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><div className="space-y-2"><Label>Active company member</Label><Select value={selectedMember} onValueChange={setSelectedMember}><SelectTrigger><SelectValue placeholder="Choose member" /></SelectTrigger><SelectContent>{(members.data ?? []).filter((member) => member.user_id !== user?.id).map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || member.user_id} · {member.company_role || "Member"}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>CRM profile</Label><Select value={selectedProfile} onValueChange={(value) => setSelectedProfile(value as Profile)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{profiles.map((profile) => <SelectItem key={profile} value={profile}>{profile.replace(/_/g, " ")}</SelectItem>)}</SelectContent></Select></div><Button disabled={assign.isPending || !selectedMember} onClick={() => assign.mutate()}>Assign profile</Button></div>{members.isError && <p role="alert" className="text-sm text-destructive">{members.error.message}</p>}</Card>
        <Card className="overflow-x-auto"><table className="w-full text-sm"><thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-3">Member</th><th className="px-4 py-3">Company role</th><th className="px-4 py-3">CRM profiles</th><th className="px-4 py-3">Actions</th></tr></thead><tbody>{(members.data ?? []).map((member) => { const current = [...new Set((assignments.data ?? []).filter((row) => row.user_id === member.user_id).map((row) => row.profile))]; return <tr className="border-b last:border-0" key={member.user_id}><td className="px-4 py-3">{member.display_name || member.user_id}</td><td className="px-4 py-3">{member.company_role || "Member"}</td><td className="px-4 py-3">{current.length ? current.join(", ") : "No CRM profile"}</td><td className="px-4 py-3"><div className="flex flex-wrap gap-2">{current.map((profile) => <Button key={profile} variant="outline" size="sm" disabled={revoke.isPending || member.user_id === user?.id} onClick={() => revoke.mutate({ userId: member.user_id, profile })}>Revoke {profile.replace(/_/g, " ")}</Button>)}</div></td></tr>; })}</tbody></table></Card>
      </>}
      {tab === "users" && <Card className="space-y-4 p-5"><h2 className="font-semibold">CRM teams and team scope</h2><p className="text-sm text-muted-foreground">Team scoped profiles only see and manage records owned by a member of one of their CRM teams.</p><div className="flex flex-wrap gap-2"><Input aria-label="CRM team name" placeholder="Team name" value={teamName} onChange={(event) => setTeamName(event.target.value)} className="max-w-sm"/><Button disabled={!teamName.trim() || createTeam.isPending} onClick={() => createTeam.mutate()}>Create team</Button></div><div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]"><Select value={teamId} onValueChange={setTeamId}><SelectTrigger aria-label="CRM team"><SelectValue placeholder="Choose team"/></SelectTrigger><SelectContent>{(teams.data ?? []).map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}</SelectContent></Select><Select value={teamMemberId} onValueChange={setTeamMemberId}><SelectTrigger aria-label="Active member"><SelectValue placeholder="Choose member"/></SelectTrigger><SelectContent>{(members.data ?? []).map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || member.user_id}</SelectItem>)}</SelectContent></Select><Button disabled={!teamId || !teamMemberId || addTeamMember.isPending} onClick={() => addTeamMember.mutate()}>Add member</Button></div><div className="flex flex-wrap gap-2">{(teamMemberships.data ?? []).map((row) => { const member = (members.data ?? []).find((item) => item.user_id === row.user_id); return <span key={row.user_id} className="flex items-center gap-2 rounded border px-3 py-2 text-sm">{member?.display_name || row.user_id}<Button size="sm" variant="ghost" onClick={async () => { if (!companyId || !teamId) return; const { error } = await supabase.from("crm_team_members").delete().eq("company_id", companyId).eq("team_id", teamId).eq("user_id", row.user_id); if (error) toast.error(error.message); else { await refresh(); toast.success("Member removed from CRM team."); } }}>Remove</Button></span>; })}</div></Card>}
      {tab === "profiles" && <Card className="overflow-x-auto"><div className="p-5"><h2 className="font-semibold">Permission catalogue</h2><p className="mt-1 text-sm text-muted-foreground">Profiles have fixed CRM-only permissions and explicit record scope. Company roles remain unchanged.</p></div><table className="w-full text-sm"><thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-3">Profile</th><th className="px-4 py-3">CRM module</th><th className="px-4 py-3">Permission</th><th className="px-4 py-3">Scope</th></tr></thead><tbody>{profileRows.map((row) => <tr key={`${row.profile}-${row.module_key}-${row.permission_key}-${row.scope}`} className="border-b last:border-0"><td className="px-4 py-2">{row.profile.replace(/_/g, " ")}</td><td className="px-4 py-2">{row.module_key}</td><td className="px-4 py-2">{row.permission_key}</td><td className="px-4 py-2">{row.scope}</td></tr>)}</tbody></table>{catalogue.isError && <p role="alert" className="px-5 pb-4 text-sm text-destructive">{catalogue.error.message}</p>}</Card>}
      {tab === "modules" && fieldModule && <Card className="space-y-4 p-5"><h2 className="font-semibold">Saved layout and field access</h2><div className="max-w-sm space-y-2"><Label>Selected saved layout</Label><Select value={layoutId} onValueChange={setLayoutId}><SelectTrigger><SelectValue placeholder="Choose a layout" /></SelectTrigger><SelectContent>{(layouts.data ?? []).map((layout) => <SelectItem key={layout.id} value={layout.id}>{layout.name}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">The selected layout is applied on the Custom Modules page. New fields are appended safely until saved again.</p></div><p className="text-sm text-muted-foreground">An explicit profile override replaces inherited module-level access; edit access always includes read access.</p><div className="grid gap-3 sm:grid-cols-2"><Select value={fieldPermissionProfile} onValueChange={(value) => setFieldPermissionProfile(value as Profile)}><SelectTrigger aria-label="Profile for field access"><SelectValue /></SelectTrigger><SelectContent>{profiles.map((profile) => <SelectItem key={profile} value={profile}>{profile.replace(/_/g, " ")}</SelectItem>)}</SelectContent></Select><Select value={fieldKey} onValueChange={setFieldKey}><SelectTrigger aria-label="Field to secure"><SelectValue placeholder="Choose field" /></SelectTrigger><SelectContent>{orderedModuleFields.map((field) => <SelectItem key={field.id} value={field.field_key}>{field.label}</SelectItem>)}</SelectContent></Select></div><div className="flex flex-wrap items-center gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={fieldPermissionRead || fieldPermissionWrite} onChange={(event) => { setFieldPermissionRead(event.target.checked); if (!event.target.checked) setFieldPermissionWrite(false); }} />Can read</label><label className="flex items-center gap-2"><input type="checkbox" checked={fieldPermissionWrite} onChange={(event) => { setFieldPermissionWrite(event.target.checked); if (event.target.checked) setFieldPermissionRead(true); }} />Can edit</label><Button disabled={!fieldKey || saveFieldPermission.isPending} onClick={() => { const field = orderedModuleFields.find((row) => row.field_key === fieldKey); if (field) saveFieldPermission.mutate(field); }}>Save field access</Button></div>{(fieldPermissions.data ?? []).map((permission) => <p key={`${permission.profile}-${permission.field_key}`} className="text-xs text-muted-foreground">{permission.profile.replace(/_/g, " ")} · {permission.field_key}: {permission.can_read ? "read" : "hidden"}{permission.can_write ? ", edit" : ""}</p>)}</Card>}
      {tab === "modules" && <div className="space-y-5">
        {(fields.data ?? []).some((field) => field.module_key === fieldModule && field.is_archived) && <Card className="space-y-3 p-5"><h2 className="font-semibold">Archived fields</h2><p className="text-sm text-muted-foreground">Archived fields are hidden from record forms. Existing values remain stored and can be restored.</p>{(fields.data ?? []).filter((field) => field.module_key === fieldModule && field.is_archived).map((field) => <div key={field.id} className="flex items-center justify-between gap-3 rounded border p-3 text-sm"><span>{field.label} <span className="text-muted-foreground">({field.field_key})</span></span><Button size="sm" variant="outline" disabled={restoreField.isPending} onClick={() => restoreField.mutate(field)}>Restore</Button></div>)}</Card>}
        <Card className="space-y-4 p-5"><h2 className="font-semibold">Custom modules</h2><div className="flex flex-wrap gap-3"><Input aria-label="Custom module name" placeholder="Module name" value={moduleLabel} onChange={(e) => setModuleLabel(e.target.value)} className="max-w-sm"/><Button disabled={!moduleLabel.trim() || createModule.isPending} onClick={() => createModule.mutate()}>Create module</Button></div><div className="flex flex-wrap gap-2">{(modules.data ?? []).map((module) => <span className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm" key={module.id}>{module.label} <span className="text-muted-foreground">({module.module_key})</span><Button size="sm" variant="ghost" onClick={() => { const label = window.prompt("Module label", module.label)?.trim(); if (label && label !== module.label) updateModule.mutate({ id: module.id, label }); }}>Rename</Button></span>)}</div></Card>
        <Card className="space-y-4 p-5"><h2 className="font-semibold">Field definitions and layout</h2><div className="grid gap-4 md:grid-cols-2"><div className="space-y-2"><Label>Module</Label><Select value={fieldModule} onValueChange={(value) => { setFieldModule(value); setRecordModule(value); }}><SelectTrigger><SelectValue placeholder="Choose module"/></SelectTrigger><SelectContent>{(modules.data ?? []).map((module) => <SelectItem key={module.id} value={module.module_key}>{module.label}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>Layout name</Label><Input value={layoutName} onChange={(e) => setLayoutName(e.target.value)}/></div><Input aria-label="Field label" placeholder="Field label" value={fieldLabel} onChange={(e) => { setFieldLabel(e.target.value); if (!fieldKey) setFieldKey(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_")); }}/><Input aria-label="Field key" placeholder="field_key" value={fieldKey} onChange={(e) => setFieldKey(e.target.value)}/><Select value={fieldType} onValueChange={setFieldType}><SelectTrigger aria-label="Field type"><SelectValue/></SelectTrigger><SelectContent>{["text","number","date","boolean","select"].map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select>{fieldType === "select" && <Input aria-label="Select options" placeholder="Option A, Option B" value={fieldOptions} onChange={(e) => setFieldOptions(e.target.value)}/>}</div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={fieldRequired} onChange={(e) => setFieldRequired(e.target.checked)}/>Required field</label><div className="flex flex-wrap gap-2"><Button disabled={!fieldModule || !fieldLabel.trim() || !fieldKey.trim() || createField.isPending} onClick={() => createField.mutate()}>Add field</Button><Button variant="outline" disabled={!fieldModule || saveLayout.isPending} onClick={() => saveLayout.mutate()}>Save layout in field order</Button></div><div className="space-y-2">{(fields.data ?? []).filter((field) => field.module_key === fieldModule && !field.is_archived).map((field, index) => <div className="flex items-center justify-between rounded border px-3 py-2 text-sm" key={field.id}><span>{index + 1}. {field.label} <span className="text-muted-foreground">{field.field_key} · {field.field_type}{field.is_required ? " · required" : ""}</span></span></div>)}</div></Card>
        <Card className="space-y-4 p-5"><h2 className="font-semibold">Edit fields and arrange layout</h2>{orderedModuleFields.map((field, index) => <div key={field.id} className="flex flex-wrap items-center gap-2 rounded border p-2"><Input aria-label={`Label for ${field.field_key}`} defaultValue={field.label} className="max-w-xs" onBlur={(event) => { if (event.target.value.trim() && event.target.value.trim() !== field.label) updateField.mutate({ id: field.id, patch: { label: event.target.value.trim() } }); }}/><span className="text-xs text-muted-foreground">{field.field_key} · {field.field_type}</span><Button size="sm" variant="outline" disabled={index === 0} onClick={() => setFieldOrder((order) => { const next = [...order]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>Move up</Button><Button size="sm" variant="outline" disabled={index === orderedModuleFields.length - 1} onClick={() => setFieldOrder((order) => { const next = [...order]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next; })}>Move down</Button><Button size="sm" variant="outline" onClick={() => updateField.mutate({ id: field.id, patch: { is_required: !field.is_required } })}>{field.is_required ? "Make optional" : "Make required"}</Button><Button size="sm" variant="destructive" onClick={() => { if (window.confirm(`Archive ${field.label}? Existing record values will be retained.`)) deleteField.mutate(field); }}>Archive</Button></div>)}</Card>        <Card className="space-y-4 p-5"><h2 className="font-semibold">Create and use module records</h2><div className="max-w-sm space-y-2"><Label>Module</Label><Select value={recordModule} onValueChange={(value) => { setRecordModule(value); setRecordValues({}); }}><SelectTrigger><SelectValue placeholder="Choose module"/></SelectTrigger><SelectContent>{(modules.data ?? []).map((module) => <SelectItem key={module.id} value={module.module_key}>{module.label}</SelectItem>)}</SelectContent></Select></div>{recordModule && <><Input aria-label="Record title" placeholder="Record title" value={recordTitle} onChange={(e) => setRecordTitle(e.target.value)}/><div className="grid gap-3 md:grid-cols-2">{selectedFields.map((field) => <div className="space-y-1" key={field.id}><Label>{field.label}{field.is_required ? " *" : ""}</Label>{field.field_type === "select" ? <Select value={recordValues[field.field_key] ?? ""} onValueChange={(value) => setRecordValues((current) => ({ ...current, [field.field_key]: value }))}><SelectTrigger><SelectValue placeholder="Choose"/></SelectTrigger><SelectContent>{(Array.isArray(field.options) ? field.options : []).map((option) => <SelectItem key={String(option)} value={String(option)}>{String(option)}</SelectItem>)}</SelectContent></Select> : field.field_type === "boolean" ? <Select value={recordValues[field.field_key] ?? ""} onValueChange={(value) => setRecordValues((current) => ({ ...current, [field.field_key]: value }))}><SelectTrigger><SelectValue placeholder="Choose"/></SelectTrigger><SelectContent><SelectItem value="true">Yes</SelectItem><SelectItem value="false">No</SelectItem></SelectContent></Select> : <Input type={field.field_type === "number" ? "number" : field.field_type === "date" ? "date" : "text"} required={field.is_required} value={recordValues[field.field_key] ?? ""} onChange={(e) => setRecordValues((current) => ({ ...current, [field.field_key]: e.target.value }))}/>}</div>)}</div><Button disabled={saveRecord.isPending || !recordTitle.trim()} onClick={() => saveRecord.mutate()}>Save record</Button><div className="space-y-2"><h3 className="text-sm font-medium">Recent records</h3>{(customRecords.data ?? []).map((record) => <div key={record.id} className="rounded border px-3 py-2 text-sm">{String((record.values as Record<string, unknown>)?.title ?? "Untitled record")} <span className="text-muted-foreground">· {new Date(record.created_at).toLocaleDateString()}</span></div>)}{customRecords.data?.length === 0 && <p className="text-sm text-muted-foreground">No records yet.</p>}</div></>}</Card>
      </div>}
      {tab === "audit" && <Card className="overflow-x-auto"><div className="p-5"><h2 className="font-semibold">CRM settings audit history</h2><p className="mt-1 text-sm text-muted-foreground">Append-only history of CRM access, team and customization changes.</p></div>{audit.isLoading && <p className="px-5 pb-4 text-sm text-muted-foreground">Loading audit events…</p>}{audit.isError && <p role="alert" className="px-5 pb-4 text-sm text-destructive">{audit.error.message}</p>}{audit.data?.length === 0 && <p className="px-5 pb-4 text-sm text-muted-foreground">No CRM settings changes have been recorded.</p>}<table className="w-full text-sm"><thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-3">When</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Entity</th><th className="px-4 py-3">Actor</th><th className="px-4 py-3">Configuration</th></tr></thead><tbody>{(audit.data ?? []).map((event) => <tr key={event.id} className="border-b"><td className="px-4 py-3">{new Date(event.occurred_at).toLocaleString()}</td><td className="px-4 py-3">{event.action}</td><td className="px-4 py-3">{event.entity_type} · {event.entity_id}</td><td className="px-4 py-3">{event.actor_id ?? "System"}</td><td className="max-w-sm truncate px-4 py-3">{JSON.stringify(event.after_state ?? event.before_state ?? {})}</td></tr>)}</tbody></table></Card>}
    </div>
  </div>;
}
