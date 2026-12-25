import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  GitMerge,
  KeyRound,
  LayoutGrid,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Webhook,
  Workflow,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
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
import { useAuth } from "@/contexts/AuthContext";
import { validateWebhookTargetUrl } from "@/lib/crm/webhookUrl";
import { defaultCsvMapping, mapCsvRows, MAX_IMPORT_ROWS, parseCsv } from "@/lib/crm/csvImport";
import {
  useCrmApiTokens,
  useCrmApprovalProcesses,
  useCrmApprovalRequests,
  useCrmChannelConnections,
  useCrmImportJobs,
  useCrmOrgVariables,
  useCrmRecycleBin,
  useCrmRetentionPolicies,
  useCrmWebforms,
  useCrmWebhookDeliveries,
  useCrmWebhooks,
  useDecideCrmApprovalRequest,
  useRestoreCrmRecycleBinItem,
} from "@/hooks/useCrmEnterprise";
import { supabase } from "@/integrations/supabase/client";
import { downloadCsv, generateCsv } from "@/lib/csvExport";
import type { CrmChannelConnection, CrmImportJob, CrmRetentionPolicy } from "@/integrations/supabase/appSchema";
import type { Json } from "@/integrations/supabase/types";
import { toast } from "sonner";

const profiles = ["crm_admin", "sales_manager", "sales_rep", "sales_support", "crm_viewer"] as const;
type Profile = (typeof profiles)[number];
type SetupTab =
  | "home"
  | "users"
  | "profiles"
  | "channels"
  | "webforms"
  | "modules"
  | "process"
  | "experience"
  | "data"
  | "developer"
  | "audit";

type Member = { user_id: string; display_name: string | null; company_role: string | null; crm_profiles: string[] };
type Module = { id: string; module_key: string; label: string; description: string | null };
type Field = { id: string; module_key: string; field_key: string; label: string; field_type: string; is_required: boolean; is_archived: boolean; options: unknown; position: number };
type Layout = { id: string; module_key: string; name: string; field_order: string[] };
type AuditRow = { id: number; action: string; entity_type: string; entity_id: string; actor_id: string | null; occurred_at: string; before_state: unknown; after_state: unknown };

const FIELD_KEY_REGEX = /^[a-z][a-z0-9_]{1,39}$/;

export function normalizeFieldKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

const VALID_SECTIONS = new Set<SetupTab>(["home", "users", "profiles", "channels", "webforms", "modules", "process", "experience", "data", "developer", "audit"]);

const CHANNEL_CATALOG: Array<{ key: CrmChannelConnection["channel_key"]; label: string; description: string; providers: string }> = [
  { key: "email", label: "Email (SMTP / IMAP)", description: "Sync inbound replies and send workflow or record emails from your domain.", providers: "Microsoft 365, Google Workspace, SendGrid, Resend" },
  { key: "telephony", label: "Telephony & VoIP", description: "Click-to-call logging and call recording references on leads and deals.", providers: "Twilio, Africa's Talking, Aircall" },
  { key: "sms", label: "Notification SMS", description: "Send automated appointment and follow-up SMS alerts.", providers: "Termii, Twilio, Africa's Talking" },
  { key: "messaging", label: "Business Messaging", description: "Capture WhatsApp Business inquiries directly into CRM conversations.", providers: "Meta WhatsApp Cloud API" },
  { key: "chat", label: "Live Chat", description: "Embed website chat and convert visitor threads into leads.", providers: "Custom webhook / embed snippet" },
  { key: "social", label: "Social Monitoring", description: "Track brand mentions and link inquiries to contact records.", providers: "LinkedIn, X, Meta Graph API" },
  { key: "portals", label: "Customer Portal", description: "Self-service portal for approved accounts to view invoices and updates.", providers: "TS-Flow Tenant Portal" },
];

const WEBHOOK_EVENTS = ["lead.created", "lead.updated", "lead.status_changed", "contact.created", "contact.updated", "deal.created", "deal.updated", "deal.stage_changed"];

const RETENTION_RULES: Array<{ key: CrmRetentionPolicy["module_key"]; label: string; effect: string }> = [
  { key: "contacts", label: "Dormant contacts", effect: "Marks contacts inactive when they have had no changes, activities or open deals" },
  { key: "recycle_bin", label: "Recycle bin", effect: "Permanently deletes notes that can still be restored" },
  { key: "workflow_runs", label: "Workflow history", effect: "Deletes old run history" },
  { key: "webhook_deliveries", label: "Webhook history", effect: "Deletes completed and failed delivery records" },
];

const DATA_MODEL_SUMMARY = [
  { table: "crm_leads", desc: "Inbound prospects, scoring metadata, source, status, conversion links" },
  { table: "crm_contacts", desc: "Individual people linked to canonical customer accounts" },
  { table: "customers + crm_account_profiles", desc: "Canonical accounts shared with invoicing plus CRM tier/segment sidecar" },
  { table: "crm_deals", desc: "Pipeline opportunities with amount, owner, expected close, stage history" },
  { table: "crm_activities", desc: "Calls, emails, meetings, notes, and tasks linked to CRM records" },
  { table: "crm_custom_modules / crm_custom_fields / crm_layouts", desc: "Tenant-scoped metadata & field-level permission rules" },
  { table: "crm_workflows / crm_assignment_rules / crm_scoring_rules", desc: "Trigger-backed automation, routing, and lead scoring" },
  { table: "crm_approval_processes / crm_approval_requests", desc: "Manager approval gates with audited decisions" },
  { table: "crm_webhooks / crm_api_tokens / crm_org_variables", desc: "Developer integrations with column-level secret hiding" },
];

function MigrationPendingNotice({ label }: { label: string }) {
  return (
    <Card className="flex items-start gap-3 border-amber-300/60 bg-amber-50/70 p-4 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-100">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-medium">{label} requires database migration</p>
        <p className="mt-0.5 text-xs opacity-90">
          The additive SQL migration <code className="rounded bg-black/5 px-1 py-0.5">20261225102000_crm_phase7_automation_process_data_devhub.sql</code> is ready in the repository and awaiting review/application before live writes are enabled.
        </p>
      </div>
    </Card>
  );
}

export default function CrmSetup() {
  const { companyId, user } = useAuth();
  return <CrmSetupContent key={`${user?.id}:${companyId}`} />;
}

function CrmSetupContent() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const paramSection = searchParams.get("section") as SetupTab | null;
  const initialTab: SetupTab = paramSection && VALID_SECTIONS.has(paramSection) ? paramSection : "home";

  const [tab, setTabState] = useState<SetupTab>(initialTab);
  const [settingsSearch, setSettingsSearch] = useState("");

  useEffect(() => {
    const s = searchParams.get("section") as SetupTab | null;
    if (s && VALID_SECTIONS.has(s) && s !== tab) setTabState(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const setTab = (next: SetupTab) => {
    setTabState(next);
    if (next === "home") {
      const p = new URLSearchParams(searchParams);
      p.delete("section");
      setSearchParams(p, { replace: true });
    } else {
      const p = new URLSearchParams(searchParams);
      p.set("section", next);
      setSearchParams(p, { replace: true });
    }
  };

  // Phase 4 state (users / profiles / modules / fields / layouts / audit)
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
  const [teamName, setTeamName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [teamMemberId, setTeamMemberId] = useState("");

  // D6 Radix dialogs replacing native browser prompts/confirms
  const [renameTarget, setRenameTarget] = useState<Module | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<Field | null>(null);

  // Webforms state
  const [wfName, setWfName] = useState("");
  const [wfSource, setWfSource] = useState("Website");
  const [wfRequireCaptcha, setWfRequireCaptcha] = useState(true);

  // Approval process state
  const [apName, setApName] = useState("");
  const [apModule, setApModule] = useState<"deals" | "leads">("deals");
  const [apApprover, setApApprover] = useState("");
  const [apThresholdAmount, setApThresholdAmount] = useState("");

  // Data Admin CSV import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importModule, setImportModule] = useState<CrmImportJob["module_key"]>("leads");
  const [importFileName, setImportFileName] = useState("");
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvMapping, setCsvMapping] = useState<Record<string, string>>({});
  const [importErrors, setImportErrors] = useState<Array<{ row: number; error: string }>>([]);

  // Developer Hub state
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [whEvents, setWhEvents] = useState<string[]>(["lead.created"]);
  const [webhookSecretOnce, setWebhookSecretOnce] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState<Record<string, number>>({});
  const [tokName, setTokName] = useState("");
  const [tokScopes, setTokScopes] = useState("crm.read");
  const [createdTokenOnce, setCreatedTokenOnce] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [varKey, setVarKey] = useState("");
  const [varValue, setVarValue] = useState("");
  const [varDescription, setVarDescription] = useState("");

  // Phase 4 queries
  const members = useQuery({
    queryKey: ["crm-setup-members", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_list_members", { _company_id: companyId! });
      if (error) throw error;
      return data as Member[];
    },
  });
  const assignments = useQuery({
    queryKey: ["crm-profile-assignments", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_profile_assignments").select("id,user_id,profile,module_key,scope").eq("company_id", companyId!);
      if (error) throw error;
      return data;
    },
  });
  const teams = useQuery({
    queryKey: ["crm-teams", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_teams").select("id,name").eq("company_id", companyId!);
      if (error) throw error;
      return data;
    },
  });
  const teamMemberships = useQuery({
    queryKey: ["crm-team-members", companyId, teamId],
    enabled: !!companyId && !!teamId,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_team_members").select("user_id").eq("company_id", companyId!).eq("team_id", teamId);
      if (error) throw error;
      return data;
    },
  });
  const catalogue = useQuery({
    queryKey: ["crm-profile-catalogue"],
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_profile_permissions").select("profile,module_key,permission_key,scope");
      if (error) throw error;
      return data;
    },
  });
  const modules = useQuery({
    queryKey: ["crm-custom-modules", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_custom_modules").select("id,module_key,label,description").eq("company_id", companyId!);
      if (error) throw error;
      return data as Module[];
    },
  });
  const fields = useQuery({
    queryKey: ["crm-custom-fields", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_custom_fields").select("id,module_key,field_key,label,field_type,is_required,is_archived,options,position").eq("company_id", companyId!).order("position");
      if (error) throw error;
      return data as Field[];
    },
  });
  const customRecords = useQuery({
    queryKey: ["crm-custom-records", companyId, recordModule],
    enabled: !!companyId && !!recordModule,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_list_custom_records", { _company_id: companyId!, _module_key: recordModule });
      if (error) throw error;
      return data;
    },
  });
  const layouts = useQuery({
    queryKey: ["crm-layouts", companyId, fieldModule],
    enabled: !!companyId && !!fieldModule,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_layouts").select("id,module_key,name,field_order").eq("company_id", companyId!).eq("module_key", fieldModule).order("name");
      if (error) throw error;
      return (data ?? []).map((row) => ({ ...row, field_order: Array.isArray(row.field_order) ? row.field_order.map(String) : [] })) as Layout[];
    },
  });
  const fieldPermissions = useQuery({
    queryKey: ["crm-field-permissions", companyId, fieldModule],
    enabled: !!companyId && !!fieldModule,
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_custom_field_permissions").select("field_key,profile,can_read,can_write").eq("company_id", companyId!).eq("module_key", fieldModule);
      if (error) throw error;
      return data;
    },
  });
  const audit = useQuery({
    queryKey: ["crm-settings-audit", companyId],
    enabled: !!companyId && (tab === "audit" || settingsSearch.trim().length > 0),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_settings_audit").select("id,action,entity_type,entity_id,actor_id,occurred_at,before_state,after_state").eq("company_id", companyId!).order("occurred_at", { ascending: false }).limit(200);
      if (error) throw error;
      return data as AuditRow[];
    },
  });

  // Phase 7 queries
  const channelsQuery = useCrmChannelConnections(tab === "channels");
  const webformsQuery = useCrmWebforms(tab === "webforms");
  const approvalProcessesQuery = useCrmApprovalProcesses(tab === "process");
  const approvalRequestsQuery = useCrmApprovalRequests(tab === "process");
  const decideApproval = useDecideCrmApprovalRequest();
  const restoreItem = useRestoreCrmRecycleBinItem();
  const importJobsQuery = useCrmImportJobs(tab === "data");
  const recycleBinQuery = useCrmRecycleBin(tab === "data");
  const retentionQuery = useCrmRetentionPolicies(tab === "data");
  const webhooksQuery = useCrmWebhooks(tab === "developer");
  const deliveriesQuery = useCrmWebhookDeliveries(tab === "developer");
  const apiTokensQuery = useCrmApiTokens(tab === "developer");
  const orgVarsQuery = useCrmOrgVariables(tab === "developer");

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
    const staticEntries: Array<{ kind: SetupTab; label: string; detail: string }> = [
      { kind: "channels", label: "Email, Telephony & Messaging", detail: "Channels setup" },
      { kind: "webforms", label: "Webforms", detail: "Lead & contact capture forms" },
      { kind: "process", label: "Approval Processes", detail: "Process Management" },
      { kind: "experience", label: "Signals & Segmentation", detail: "Experience Centre" },
      { kind: "data", label: "Import, Export, Recycle Bin & Retention", detail: "Data Administration" },
      { kind: "developer", label: "Webhooks, API Tokens, Variables & Data Model", detail: "Developer Hub" },
      { kind: "audit", label: "Settings Audit History", detail: "Governance" },
    ];
    for (const entry of staticEntries) if (`${entry.label} ${entry.detail}`.toLowerCase().includes(term)) results.push(entry);
    return results.slice(0, 30);
  }, [audit.data, fields.data, layouts.data, members.data, modules.data, profileRows, settingsSearch, teams.data]);

  // Fixed D6 indexOf(-1) sort bug
  const orderIndex = (order: string[], key: string) => {
    const idx = order.indexOf(key);
    return idx < 0 ? Number.MAX_SAFE_INTEGER : idx;
  };

  const orderedModuleFields = useMemo(() => {
    const rows = (fields.data ?? []).filter((field) => field.module_key === fieldModule && !field.is_archived);
    return [...rows].sort((a, b) => {
      const diff = orderIndex(fieldOrder, a.field_key) - orderIndex(fieldOrder, b.field_key);
      return diff !== 0 ? diff : a.position - b.position;
    });
  }, [fields.data, fieldModule, fieldOrder]);

  const selectedFields = useMemo(() => {
    const rows = (fields.data ?? []).filter((field) => field.module_key === recordModule && !field.is_archived);
    const savedOrder = recordModule === fieldModule ? fieldOrder : [];
    return [...rows].sort((a, b) => {
      if (!savedOrder.length) return a.position - b.position;
      const diff = orderIndex(savedOrder, a.field_key) - orderIndex(savedOrder, b.field_key);
      return diff !== 0 ? diff : a.position - b.position;
    });
  }, [fields.data, recordModule, fieldModule, fieldOrder]);

  useEffect(() => {
    const saved = layouts.data?.find((layout) => layout.id === layoutId) ?? layouts.data?.find((layout) => layout.name === "Default");
    const actual = (fields.data ?? []).filter((field) => field.module_key === fieldModule).sort((a, b) => a.position - b.position).map((field) => field.field_key);
    const requested = saved?.field_order ?? [];
    setFieldOrder([...requested.filter((key) => actual.includes(key)), ...actual.filter((key) => !requested.includes(key))]);
    if (!layoutId && saved) setLayoutId(saved.id);
  }, [fields.data, fieldModule, layouts.data, layoutId]);

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["crm-profile-assignments", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-setup-members", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-teams", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-team-members", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-custom-modules", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-custom-fields", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-custom-records", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-layouts", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-field-permissions", companyId] }),
      qc.invalidateQueries({ queryKey: ["crm-settings-audit", companyId] }),
    ]);
  };

  // Phase 4 mutations
  const assign = useMutation({
    mutationFn: async () => {
      if (!companyId || !selectedMember || selectedMember === user?.id) throw new Error("Choose another active company member.");
      const { error } = await supabase.rpc("crm_assign_profile_bundle", { _company_id: companyId, _user_id: selectedMember, _profile: selectedProfile });
      if (error) throw error;
    },
    onSuccess: async () => { toast.success("CRM profile assigned."); await refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const revoke = useMutation({
    mutationFn: async ({ userId, profile }: { userId: string; profile: string }) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.rpc("crm_revoke_profile_bundle", { _company_id: companyId, _user_id: userId, _profile: profile });
      if (error) throw error;
    },
    onSuccess: async () => { toast.success("CRM profile revoked."); await refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const createTeam = useMutation({
    mutationFn: async () => {
      if (!companyId || !teamName.trim()) throw new Error("Enter a team name.");
      const { error } = await supabase.from("crm_teams").insert({ company_id: companyId, name: teamName.trim() });
      if (error) throw error;
    },
    onSuccess: async () => { setTeamName(""); await refresh(); toast.success("CRM team created."); },
    onError: (error) => toast.error(error.message),
  });
  const addTeamMember = useMutation({
    mutationFn: async () => {
      if (!companyId || !teamId || !teamMemberId) throw new Error("Choose a team and active member.");
      const { error } = await supabase.from("crm_team_members").insert({ company_id: companyId, team_id: teamId, user_id: teamMemberId });
      if (error) throw error;
    },
    onSuccess: async () => { setTeamMemberId(""); await refresh(); toast.success("Member added to CRM team."); },
    onError: (error) => toast.error(error.message),
  });
  const createModule = useMutation({
    mutationFn: async () => {
      if (!companyId) throw new Error("No active company.");
      const label = moduleLabel.trim();
      const key = normalizeFieldKey(label);
      if (!FIELD_KEY_REGEX.test(key)) throw new Error("Use a module name starting with a letter that produces a 2 to 40 character key.");
      const { error } = await supabase.from("crm_custom_modules").insert({ company_id: companyId, module_key: key, label });
      if (error) throw error;
    },
    onSuccess: async () => { setModuleLabel(""); await refresh(); toast.success("Custom module created."); },
    onError: (error) => toast.error(error.message),
  });
  const updateModule = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error } = await supabase.from("crm_custom_modules").update({ label }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => { setRenameTarget(null); await refresh(); toast.success("Module updated."); },
    onError: (error) => toast.error(error.message),
  });
  const createField = useMutation({
    mutationFn: async () => {
      if (!companyId || !fieldModule) throw new Error("Choose a custom module.");
      const normalizedKey = normalizeFieldKey(fieldKey);
      if (!FIELD_KEY_REGEX.test(normalizedKey)) {
        throw new Error("Field key must start with a letter and contain 2–40 lowercase letters, numbers, or underscores.");
      }
      const options = fieldType === "select" ? fieldOptions.split(",").map((option) => option.trim()).filter(Boolean) : [];
      if (fieldType === "select" && (!options.length || options.length > 100)) throw new Error("Select fields need between 1 and 100 comma-separated options.");
      const { error } = await supabase.from("crm_custom_fields").insert({
        company_id: companyId,
        module_key: fieldModule,
        field_key: normalizedKey,
        label: fieldLabel.trim(),
        field_type: fieldType,
        is_required: fieldRequired,
        options,
        position: (fields.data ?? []).filter((f) => f.module_key === fieldModule && !f.is_archived).length,
      });
      if (error) throw error;
    },
    onSuccess: async () => { setFieldLabel(""); setFieldKey(""); setFieldOptions(""); setFieldRequired(false); await refresh(); toast.success("Custom field created."); },
    onError: (error) => toast.error(error.message),
  });
  const saveLayout = useMutation({
    mutationFn: async () => {
      if (!companyId || !fieldModule) throw new Error("Choose a custom module.");
      const { error } = await supabase.from("crm_layouts").upsert({ company_id: companyId, module_key: fieldModule, name: layoutName.trim() || "Default", field_order: fieldOrder }, { onConflict: "company_id,module_key,name" });
      if (error) throw error;
    },
    onSuccess: async () => { await refresh(); toast.success("Layout saved."); },
    onError: (error) => toast.error(error.message),
  });
  const updateField = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { label?: string; is_required?: boolean } }) => {
      const { error } = await supabase.from("crm_custom_fields").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => { await refresh(); toast.success("Field updated."); },
    onError: (error) => toast.error(error.message),
  });
  const deleteField = useMutation({
    mutationFn: async (field: Field) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.rpc("crm_delete_custom_field", { _company_id: companyId, _module_key: field.module_key, _field_key: field.field_key });
      if (error) throw error;
    },
    onSuccess: async () => { setArchiveTarget(null); await refresh(); toast.success("Field archived."); },
    onError: (error) => toast.error(error.message),
  });
  const restoreField = useMutation({
    mutationFn: async (field: Field) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.rpc("crm_restore_custom_field", { _company_id: companyId, _module_key: field.module_key, _field_key: field.field_key });
      if (error) throw error;
    },
    onSuccess: async () => { await refresh(); toast.success("Custom field restored."); },
    onError: (error) => toast.error(error.message),
  });
  const saveRecord = useMutation({
    mutationFn: async () => {
      if (!companyId || !recordModule) throw new Error("Choose a custom module.");
      const values = {
        title: recordTitle.trim(),
        ...Object.fromEntries(
          selectedFields.map((field) => {
            const raw = recordValues[field.field_key] ?? "";
            if (raw === "") return [field.field_key, null];
            if (field.field_type === "number") return [field.field_key, Number(raw)];
            if (field.field_type === "boolean") return [field.field_key, raw === "true"];
            return [field.field_key, raw];
          }),
        ),
      };
      if (!values.title) throw new Error("Enter a record title.");
      const { error } = await supabase.rpc("crm_save_custom_record", { _company_id: companyId, _module_key: recordModule, _record_id: null, _values: values });
      if (error) throw error;
    },
    onSuccess: async () => { setRecordTitle(""); setRecordValues({}); await refresh(); toast.success("Record saved."); },
    onError: (error) => toast.error(error.message),
  });
  const saveFieldPermission = useMutation({
    mutationFn: async (field: Field) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.from("crm_custom_field_permissions").upsert({ company_id: companyId, module_key: field.module_key, field_key: field.field_key, profile: fieldPermissionProfile, can_read: fieldPermissionRead || fieldPermissionWrite, can_write: fieldPermissionWrite }, { onConflict: "company_id,module_key,field_key,profile" });
      if (error) throw error;
    },
    onSuccess: async () => { await refresh(); toast.success("Field permissions saved."); },
    onError: (error) => toast.error(error.message),
  });

  // Phase 7 mutations
  const createWebform = useMutation({
    mutationFn: async () => {
      if (!companyId || !user || wfName.trim().length < 2) throw new Error("Enter a webform name.");
      const { error } = await supabase.from("crm_webforms").insert({
        company_id: companyId,
        name: wfName.trim(),
        default_source: wfSource,
        require_captcha: wfRequireCaptcha,
        fields: ["full_name", "business_name", "email", "phone"] as unknown as Json,
        is_active: false,
        created_by: user.id,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setWfName("");
      toast.success("Webform created.");
      await qc.invalidateQueries({ queryKey: ["crm-webforms", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not create webform."),
  });

  const createApprovalProcess = useMutation({
    mutationFn: async () => {
      if (!companyId || !user || apName.trim().length < 2 || !apApprover) throw new Error("Name and approver are required.");
      const { error } = await supabase.from("crm_approval_processes").insert({
        company_id: companyId,
        name: apName.trim(),
        module_key: apModule,
        approver_user_id: apApprover,
        threshold_amount: apThresholdAmount.trim() ? Number(apThresholdAmount) : null,
        is_active: true,
        created_by: user.id,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setApName("");
      setApThresholdAmount("");
      toast.success("Approval process created.");
      await qc.invalidateQueries({ queryKey: ["crm-approval-processes", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not create approval process."),
  });

  const createWebhook = useMutation({
    mutationFn: async () => {
      if (!companyId || !user || whName.trim().length < 2 || !whUrl.trim()) throw new Error("Webhook name and HTTPS URL are required.");
      const validated = validateWebhookTargetUrl(whUrl);
      if (!validated.ok) throw new Error((validated as { ok: false; reason: string }).reason);
      if (whEvents.length === 0) throw new Error("Choose at least one event.");
      const { data: created, error } = await supabase.from("crm_webhooks").insert({
        company_id: companyId,
        name: whName.trim(),
        target_url: validated.url.toString(),
        event_types: whEvents,
        is_active: true,
        created_by: user.id,
      }).select("id").single();
      if (error) throw error;
      const secret = await supabase.rpc("crm_rotate_webhook_secret", { _webhook_id: created.id });
      if (secret.error) throw secret.error;
      return secret.data as string;
    },
    onSuccess: async (secret) => {
      setWebhookSecretOnce(secret);
      setWhName("");
      setWhUrl("");
      toast.success("Webhook registered. Copy its signing secret now.");
      await qc.invalidateQueries({ queryKey: ["crm-webhooks", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not register webhook."),
  });

  const updateWebhook = useMutation({
    mutationFn: async (change: { id: string; is_active?: boolean; rotate?: boolean; remove?: boolean }) => {
      if (!companyId) throw new Error("No active company.");
      if (change.rotate) {
        const { data, error } = await supabase.rpc("crm_rotate_webhook_secret", { _webhook_id: change.id });
        if (error) throw error;
        return data as string;
      }
      const table = supabase.from("crm_webhooks");
      const { error } = await (change.remove ? table.delete() : table.update({ is_active: change.is_active })).eq("company_id", companyId).eq("id", change.id);
      if (error) throw error;
      return null;
    },
    onSuccess: async (secret) => {
      if (secret) setWebhookSecretOnce(secret);
      await qc.invalidateQueries({ queryKey: ["crm-webhooks", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not update the webhook."),
  });

  const toggleWebform = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.from("crm_webforms").update({ is_active: active }).eq("company_id", companyId).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-webforms", companyId] }),
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not update the webform."),
  });

  const createApiToken = useMutation({
    mutationFn: async () => {
      if (!companyId || !user || tokName.trim().length < 2) throw new Error("Token name is required.");
      const scopes = tokScopes.split(",").map((s) => s.trim()).filter(Boolean);
      const { data, error } = await supabase.rpc("crm_create_api_token", {
        _company_id: companyId,
        _name: tokName.trim(),
        _scopes: scopes.length ? scopes : ["crm.read"],
      });
      if (error) throw error;
      const created = Array.isArray(data) ? data[0] : data;
      if (!created?.raw_token) throw new Error("Server did not return a token.");
      return created.raw_token as string;
    },
    onSuccess: async (secret) => {
      setTokName("");
      setCreatedTokenOnce(secret);
      setCopiedToken(false);
      toast.success("API token created. Copy it now — it will not be shown again.");
      await qc.invalidateQueries({ queryKey: ["crm-api-tokens", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not create API token."),
  });

  const revokeApiToken = useMutation({
    mutationFn: async (id: string) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.rpc("crm_revoke_api_token", {
        _company_id: companyId,
        _token_id: id,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("API token revoked.");
      await qc.invalidateQueries({ queryKey: ["crm-api-tokens", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not revoke token."),
  });

  const saveOrgVar = useMutation({
    mutationFn: async () => {
      if (!companyId || !varKey.trim()) throw new Error("Variable key is required.");
      const normalized = varKey.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(normalized)) {
        throw new Error("Key must start with a letter and use 2–50 uppercase letters, digits, or underscores.");
      }
      const { error } = await supabase.from("crm_org_variables").upsert(
        {
          company_id: companyId,
          var_key: normalized,
          var_value: varValue,
          description: varDescription.trim() || null,
        },
        { onConflict: "company_id,var_key" },
      );
      if (error) throw error;
    },
    onSuccess: async () => {
      setVarKey("");
      setVarValue("");
      setVarDescription("");
      toast.success("Organization variable saved.");
      await qc.invalidateQueries({ queryKey: ["crm-org-variables", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save variable."),
  });

  const saveRetention = useMutation({
    mutationFn: async (policy: { module_key: CrmRetentionPolicy["module_key"]; retain_days: number; auto_archive: boolean }) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.from("crm_retention_policies").upsert(
        {
          company_id: companyId,
          module_key: policy.module_key,
          retain_days: Math.max(30, Math.min(3650, policy.retain_days)),
          auto_archive: policy.auto_archive,
        },
        { onConflict: "company_id,module_key" },
      );
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Retention policy saved.");
      await qc.invalidateQueries({ queryKey: ["crm-retention-policies", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save retention policy."),
  });

  const runImport = useMutation({
    mutationFn: async () => {
      if (!companyId || !csvRows.length) throw new Error("Choose a CSV file first.");
      const { data, error } = await supabase.rpc("crm_import_records", {
        _company_id: companyId,
        _module_key: importModule,
        _file_name: importFileName || "upload.csv",
        _rows: mapCsvRows(csvHeaders, csvRows, csvMapping) as unknown as Json,
      });
      if (error) throw error;
      return data as unknown as { total: number; imported: number; failed: number; errors: Array<{ row: number; error: string }> };
    },
    onSuccess: async (result) => {
      setImportErrors(result.errors);
      const summary = `${result.imported} of ${result.total} rows imported.`;
      if (result.failed) toast.warning(summary);
      else toast.success(summary);
      setCsvHeaders([]);
      setCsvRows([]);
      setCsvMapping({});
      setImportFileName("");
      await Promise.all(["crm-import-jobs", "crm-leads", "crm-contacts", "crm-facet-counts"].map((key) => qc.invalidateQueries({ queryKey: [key, companyId] })));
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "The import could not be completed."),
  });

  const handleCsvFileChange = async (file: File | null) => {
    if (!file) return;
    if (fileInputRef.current) fileInputRef.current.value = "";
    const parsed = parseCsv(await file.text());
    if (parsed.rows.length === 0) {
      toast.error("CSV file must include a header row and at least one data row.");
      return;
    }
    if (parsed.rows.length > MAX_IMPORT_ROWS) {
      toast.error(`This file has ${parsed.rows.length} rows. Import up to ${MAX_IMPORT_ROWS} at a time.`);
      return;
    }
    setImportErrors([]);
    setImportFileName(file.name);
    setCsvHeaders(parsed.headers);
    setCsvRows(parsed.rows);
    setCsvMapping(defaultCsvMapping(parsed.headers));
  };

  const handleExportModule = async (moduleKey: "leads" | "contacts" | "deals") => {
    if (!companyId) return;
    try {
      if (moduleKey === "leads") {
        const { data, error } = await supabase.from("crm_leads").select("full_name,business_name,email,phone,source,status,created_at").eq("company_id", companyId).limit(500);
        if (error) throw error;
        const rows = (data ?? []).map((r) => [r.full_name, r.business_name ?? "", r.email ?? "", r.phone ?? "", r.source, r.status, r.created_at]);
        downloadCsv(generateCsv(["Full Name", "Business", "Email", "Phone", "Source", "Status", "Created At"], rows), "tsflow-crm-leads.csv");
      } else if (moduleKey === "contacts") {
        const { data, error } = await supabase.from("crm_contacts").select("full_name,job_title,email,phone,is_active,created_at").eq("company_id", companyId).limit(500);
        if (error) throw error;
        const rows = (data ?? []).map((r) => [r.full_name, r.job_title ?? "", r.email ?? "", r.phone ?? "", r.is_active ? "Active" : "Inactive", r.created_at]);
        downloadCsv(generateCsv(["Full Name", "Job Title", "Email", "Phone", "Status", "Created At"], rows), "tsflow-crm-contacts.csv");
      } else {
        const { data, error } = await supabase.from("crm_deals").select("title,amount,currency,expected_close_date,created_at").eq("company_id", companyId).limit(500);
        if (error) throw error;
        const rows = (data ?? []).map((r) => [r.title, String(r.amount), r.currency, r.expected_close_date ?? "", r.created_at]);
        downloadCsv(generateCsv(["Title", "Amount", "Currency", "Expected Close", "Created At"], rows), "tsflow-crm-deals.csv");
      }
      toast.success(`Exported ${moduleKey} CSV.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed.");
    }
  };

  // Setup Centre 9-category cards matching the Zoho Setup Centre screenshot
  const setupCards: Array<{
    category: string;
    subtitle?: string;
    icon: React.ElementType;
    items: Array<{ label: string; onClick?: () => void; to?: string; badge?: string }>;
  }> = [
    {
      category: "General",
      icon: Settings,
      items: [
        { label: "Users & teams", onClick: () => setTab("users") },
        { label: "Company Settings", to: "/app/settings" },
        { label: "Personal Settings", to: "/app/settings" },
        { label: "Calendar & Activities", to: "/app/crm/activities" },
      ],
    },
    {
      category: "Security Control",
      subtitle: "Security & Governance",
      icon: Shield,
      items: [
        { label: "Profiles & permissions", onClick: () => setTab("profiles") },
        { label: "Teams & Sharing", onClick: () => setTab("users") },
        { label: "MFA & Sessions", to: "/app/settings" },
        { label: "Settings audit history", onClick: () => setTab("audit") },
      ],
    },
    {
      category: "Channels",
      icon: MessageSquare,
      items: [
        { label: "Email (SMTP / IMAP)", onClick: () => setTab("channels"), badge: "Setup" },
        { label: "Telephony", onClick: () => setTab("channels"), badge: "Setup" },
        { label: "Business Messaging", onClick: () => setTab("channels") },
        { label: "Notification SMS", onClick: () => setTab("channels") },
        { label: "Webforms", onClick: () => setTab("webforms") },
        { label: "Social & Chat", onClick: () => setTab("channels") },
        { label: "Customer Portal", onClick: () => setTab("channels") },
      ],
    },
    {
      category: "Customization",
      icon: LayoutGrid,
      items: [
        { label: "Modules, fields & layouts", onClick: () => setTab("modules") },
        { label: "Pipelines & Stages", to: "/app/crm/pipelines" },
        { label: "Custom Records", to: "/app/crm/custom-modules" },
        { label: "Reports & Dashboards", to: "/app/crm/reports" },
      ],
    },
    {
      category: "Automation",
      icon: Workflow,
      items: [
        { label: "Workflow Rules", to: "/app/crm/automation" },
        { label: "Assignment Rules", to: "/app/crm/automation" },
        { label: "Scoring Rules", to: "/app/crm/automation" },
        { label: "Run History", to: "/app/crm/automation" },
      ],
    },
    {
      category: "Process Management",
      icon: GitMerge,
      items: [
        { label: "Approval Processes", onClick: () => setTab("process") },
        { label: "Pending Approvals Queue", onClick: () => setTab("process") },
        { label: "Pipeline Transition Rules", to: "/app/crm/pipelines" },
      ],
    },
    {
      category: "Experience Centre",
      icon: Sparkles,
      items: [
        { label: "Signals & Alerts", onClick: () => setTab("experience") },
        { label: "Segmentation", onClick: () => setTab("experience") },
        { label: "Notifications Preferences", onClick: () => setTab("experience") },
      ],
    },
    {
      category: "Data Administration",
      icon: Database,
      items: [
        { label: "Import CSV", onClick: () => setTab("data") },
        { label: "Export Records", onClick: () => setTab("data") },
        { label: "Recycle Bin", onClick: () => setTab("data") },
        { label: "Retention Policies", onClick: () => setTab("data") },
      ],
    },
    {
      category: "Developer Hub",
      icon: Code2,
      items: [
        { label: "Webhooks & Deliveries", onClick: () => setTab("developer") },
        { label: "API Tokens", onClick: () => setTab("developer") },
        { label: "Organization Variables", onClick: () => setTab("developer") },
        { label: "Data Model", onClick: () => setTab("developer") },
        { label: "API Reference", to: "/api-docs" },
      ],
    },
  ];

  return (
    <div className="min-h-full">
      <PageHeader title="CRM Setup Centre" description="Manage CRM access, channels, customization, automation, governance, data administration, and developer integrations." />
      <CrmNavigation />

      <div className="space-y-5 p-6">
        {/* Global Setup Search Bar */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="relative w-full max-w-lg space-y-2">
            <Label htmlFor="crm-settings-search">Search loaded CRM settings</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="crm-settings-search"
                className="pl-9"
                placeholder="Search users, teams, permissions, modules, fields, layouts, audit…"
                value={settingsSearch}
                onChange={(event) => setSettingsSearch(event.target.value)}
              />
            </div>
          </div>
          {tab !== "home" && (
            <Button variant="outline" size="sm" onClick={() => setTab("home")}>
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              All Setup categories
            </Button>
          )}
        </div>

        {/* Live Search Results */}
        {settingsSearch.trim() && (
          <Card className="space-y-2 p-4">
            <h2 className="text-sm font-semibold">Matching settings</h2>
            {setupSearchResults.length ? (
              setupSearchResults.map((result, index) => (
                <button
                  key={`${result.kind}-${result.label}-${index}`}
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded border px-3 py-2 text-left text-sm hover:bg-muted/50"
                  onClick={() => {
                    setTab(result.kind);
                    if (result.moduleKey) {
                      setFieldModule(result.moduleKey);
                      setRecordModule(result.moduleKey);
                    }
                    if (result.memberId) setSelectedMember(result.memberId);
                  }}
                >
                  <span className="font-medium">
                    {result.label}
                    <span className="ml-2 font-normal text-muted-foreground">{result.detail}</span>
                  </span>
                  <span className="text-xs capitalize text-muted-foreground">{result.kind}</span>
                </button>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">No matches in the settings currently loaded for this company.</p>
            )}
          </Card>
        )}

        {/* Quick core tab bar preserving Phase 4 tablist & Governance label */}
        <div role="tablist" aria-label="CRM setup sections" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="space-y-2 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">General</p>
            <Button role="tab" aria-selected={tab === "users"} variant={tab === "users" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("users")}>
              Users & teams
            </Button>
          </Card>
          <Card className="space-y-2 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Security</p>
            <Button role="tab" aria-selected={tab === "profiles"} variant={tab === "profiles" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("profiles")}>
              Profiles & permissions
            </Button>
          </Card>
          <Card className="space-y-2 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customization</p>
            <Button role="tab" aria-selected={tab === "modules"} variant={tab === "modules" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("modules")}>
              Modules, fields & layouts
            </Button>
          </Card>
          <Card className="space-y-2 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Governance</p>
            <Button role="tab" aria-selected={tab === "audit"} variant={tab === "audit" ? "default" : "outline"} size="sm" className="w-full justify-start" onClick={() => setTab("audit")}>
              Settings audit history
            </Button>
          </Card>
        </div>

        {/* 9-CATEGORY SETUP CENTRE GRID (HOME) */}
        {tab === "home" && (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {setupCards.map((card) => {
              const Icon = card.icon;
              return (
                <Card key={card.category} className="overflow-hidden">
                  <div className="flex items-center gap-2.5 border-b bg-muted/40 px-4 py-3">
                    <Icon className="h-4 w-4 text-primary" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold">{card.category}</h2>
                      {card.subtitle && <p className="text-[11px] text-muted-foreground">{card.subtitle}</p>}
                    </div>
                  </div>
                  <ul className="divide-y divide-border/50 p-2">
                    {card.items.map((item) => (
                      <li key={item.label}>
                        {item.to ? (
                          <Link
                            to={item.to}
                            className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-foreground/90 transition-colors hover:bg-muted/60 hover:text-primary"
                          >
                            <span>{item.label}</span>
                            {item.badge && <Badge variant="outline" className="text-[10px]">{item.badge}</Badge>}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={item.onClick}
                            className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm text-foreground/90 transition-colors hover:bg-muted/60 hover:text-primary"
                          >
                            <span>{item.label}</span>
                            {item.badge && <Badge variant="outline" className="text-[10px]">{item.badge}</Badge>}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
        )}

        {/* USERS & TEAMS */}
        {tab === "users" && (
          <>
            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Assign a CRM profile</h2>
              <p className="text-sm text-muted-foreground">Company role access remains separate. Assignments are checked by Supabase and cannot grant other product access.</p>
              <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <div className="space-y-2">
                  <Label>Active company member</Label>
                  <Select value={selectedMember} onValueChange={setSelectedMember}>
                    <SelectTrigger><SelectValue placeholder="Choose member" /></SelectTrigger>
                    <SelectContent>
                      {(members.data ?? []).filter((member) => member.user_id !== user?.id).map((member) => (
                        <SelectItem key={member.user_id} value={member.user_id}>
                          {member.display_name || member.user_id} · {member.company_role || "Member"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>CRM profile</Label>
                  <Select value={selectedProfile} onValueChange={(value) => setSelectedProfile(value as Profile)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {profiles.map((profile) => (
                        <SelectItem key={profile} value={profile}>{profile.replace(/_/g, " ")}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button disabled={assign.isPending || !selectedMember} onClick={() => assign.mutate()}>Assign profile</Button>
              </div>
              {members.isError && <p role="alert" className="text-sm text-destructive">{members.error.message}</p>}
            </Card>

            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Company role</th>
                    <th className="px-4 py-3">CRM profiles</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(members.data ?? []).map((member) => {
                    const current = [...new Set((assignments.data ?? []).filter((row) => row.user_id === member.user_id).map((row) => row.profile))];
                    return (
                      <tr className="border-b last:border-0" key={member.user_id}>
                        <td className="px-4 py-3">{member.display_name || member.user_id}</td>
                        <td className="px-4 py-3">{member.company_role || "Member"}</td>
                        <td className="px-4 py-3">{current.length ? current.join(", ") : "No CRM profile"}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-2">
                            {current.map((profile) => (
                              <Button key={profile} variant="outline" size="sm" disabled={revoke.isPending || member.user_id === user?.id} onClick={() => revoke.mutate({ userId: member.user_id, profile })}>
                                Revoke {profile.replace(/_/g, " ")}
                              </Button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>

            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">CRM teams and team scope</h2>
              <p className="text-sm text-muted-foreground">Team scoped profiles only see and manage records owned by a member of one of their CRM teams.</p>
              <div className="flex flex-wrap gap-2">
                <Input aria-label="CRM team name" placeholder="Team name" value={teamName} onChange={(event) => setTeamName(event.target.value)} className="max-w-sm" />
                <Button disabled={!teamName.trim() || createTeam.isPending} onClick={() => createTeam.mutate()}>Create team</Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <Select value={teamId} onValueChange={setTeamId}>
                  <SelectTrigger aria-label="CRM team"><SelectValue placeholder="Choose team" /></SelectTrigger>
                  <SelectContent>{(teams.data ?? []).map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={teamMemberId} onValueChange={setTeamMemberId}>
                  <SelectTrigger aria-label="Active member"><SelectValue placeholder="Choose member" /></SelectTrigger>
                  <SelectContent>{(members.data ?? []).map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || member.user_id}</SelectItem>)}</SelectContent>
                </Select>
                <Button disabled={!teamId || !teamMemberId || addTeamMember.isPending} onClick={() => addTeamMember.mutate()}>Add member</Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {(teamMemberships.data ?? []).map((row) => {
                  const member = (members.data ?? []).find((item) => item.user_id === row.user_id);
                  return (
                    <span key={row.user_id} className="flex items-center gap-2 rounded border px-3 py-2 text-sm">
                      {member?.display_name || row.user_id}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          if (!companyId || !teamId) return;
                          const { error } = await supabase.from("crm_team_members").delete().eq("company_id", companyId).eq("team_id", teamId).eq("user_id", row.user_id);
                          if (error) toast.error(error.message);
                          else { await refresh(); toast.success("Member removed from CRM team."); }
                        }}
                      >
                        Remove
                      </Button>
                    </span>
                  );
                })}
              </div>
            </Card>
          </>
        )}

        {/* PROFILES & PERMISSIONS */}
        {tab === "profiles" && (
          <Card className="overflow-x-auto">
            <div className="p-5">
              <h2 className="font-semibold">Permission catalogue</h2>
              <p className="mt-1 text-sm text-muted-foreground">Profiles have fixed CRM-only permissions and explicit record scope. Company roles remain unchanged.</p>
            </div>
            <table className="w-full text-sm">
              <thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Profile</th>
                  <th className="px-4 py-3">CRM module</th>
                  <th className="px-4 py-3">Permission</th>
                  <th className="px-4 py-3">Scope</th>
                </tr>
              </thead>
              <tbody>
                {profileRows.map((row) => (
                  <tr key={`${row.profile}-${row.module_key}-${row.permission_key}-${row.scope}`} className="border-b last:border-0">
                    <td className="px-4 py-2">{row.profile.replace(/_/g, " ")}</td>
                    <td className="px-4 py-2">{row.module_key}</td>
                    <td className="px-4 py-2">{row.permission_key}</td>
                    <td className="px-4 py-2">{row.scope}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {catalogue.isError && <p role="alert" className="px-5 pb-4 text-sm text-destructive">{catalogue.error.message}</p>}
          </Card>
        )}

        {/* CHANNELS */}
        {tab === "channels" && (
          <div className="space-y-4">
            {channelsQuery.data?.migrationPending && <MigrationPendingNotice label="Channel connections" />}
            <div className="grid gap-4 md:grid-cols-2">
              {CHANNEL_CATALOG.map((ch) => {
                const row = (channelsQuery.data?.rows ?? []).find((r) => r.channel_key === ch.key);
                const status = row?.status ?? "not_configured";
                return (
                  <Card key={ch.key} className="flex flex-col justify-between gap-3 p-5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-semibold">{ch.label}</h3>
                        <Badge variant={status === "connected" ? "default" : "secondary"}>
                          {status.replace(/_/g, " ")}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{ch.description}</p>
                      <p className="text-xs text-muted-foreground">Supported providers: {ch.providers}</p>
                    </div>
                    <div className="border-t pt-3 text-xs text-muted-foreground">
                      {status === "connected" && row?.provider_name
                        ? `Connected via ${row.provider_name}`
                        : "Server-side provider credentials are required in deployment environment variables before outbound/inbound sync activates. No messages are simulated."}
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {/* WEBFORMS */}
        {tab === "webforms" && (
          <div className="space-y-4">
            {webformsQuery.data?.migrationPending ? (
              <MigrationPendingNotice label="Webforms" />
            ) : (
              <>
                <Card className="space-y-4 p-5">
                  <div>
                    <h2 className="font-semibold">Create lead capture webform</h2>
                    <p className="text-xs text-muted-foreground">Define capture forms stored in <code className="rounded bg-muted px-1">crm_webforms</code>. Each active form has a public page. Submissions become leads and go through your assignment rules.</p>
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    <Input placeholder="Form name" value={wfName} onChange={(e) => setWfName(e.target.value)} />
                    <Select value={wfSource} onValueChange={setWfSource}>
                      <SelectTrigger aria-label="Lead source"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["Website", "Referral", "Direct outreach", "Partner", "Event", "Other"].map((source) => <SelectItem key={source} value={source}>{source}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={wfRequireCaptcha} onCheckedChange={setWfRequireCaptcha} />
                      Require CAPTCHA
                    </label>
                  </div>
                  <Button size="sm" disabled={createWebform.isPending || wfName.trim().length < 2} onClick={() => createWebform.mutate()}>
                    <Plus className="mr-1.5 h-4 w-4" /> Create webform
                  </Button>
                </Card>
                <Card className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Name</th>
                        <th className="px-4 py-3">Source</th>
                        <th className="px-4 py-3">CAPTCHA</th>
                        <th className="px-4 py-3">Submissions</th>
                        <th className="px-4 py-3">Accepting submissions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(webformsQuery.data?.rows ?? []).map((f) => (
                        <tr key={f.id} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{f.name}</td>
                          <td className="px-4 py-3">{f.default_source}</td>
                          <td className="px-4 py-3">{f.require_captcha ? "Required" : "Optional"}</td>
                          <td className="px-4 py-3">{f.submissions_count}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <Switch checked={f.is_active} disabled={toggleWebform.isPending} onCheckedChange={(active) => toggleWebform.mutate({ id: f.id, active })} aria-label={`Accept submissions for ${f.name}`} />
                              {f.is_active && <a className="text-primary hover:underline" href={`/forms/${f.id}`} target="_blank" rel="noreferrer">Open form</a>}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {(webformsQuery.data?.rows ?? []).length === 0 && (
                        <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No webforms created yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </Card>
              </>
            )}
          </div>
        )}

        {/* CUSTOMIZATION: MODULES, FIELDS & LAYOUTS (D6 FIXED) */}
        {tab === "modules" && fieldModule && (
          <Card className="space-y-4 p-5">
            <h2 className="font-semibold">Saved layout and field access</h2>
            <div className="max-w-sm space-y-2">
              <Label>Selected saved layout</Label>
              <Select value={layoutId} onValueChange={setLayoutId}>
                <SelectTrigger><SelectValue placeholder="Choose a layout" /></SelectTrigger>
                <SelectContent>{(layouts.data ?? []).map((layout) => <SelectItem key={layout.id} value={layout.id}>{layout.name}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">The selected layout is applied on the Custom Modules page. New fields are appended safely until saved again.</p>
            </div>
            <p className="text-sm text-muted-foreground">An explicit profile override replaces inherited module-level access; edit access always includes read access.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select value={fieldPermissionProfile} onValueChange={(value) => setFieldPermissionProfile(value as Profile)}>
                <SelectTrigger aria-label="Profile for field access"><SelectValue /></SelectTrigger>
                <SelectContent>{profiles.map((profile) => <SelectItem key={profile} value={profile}>{profile.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={fieldKey} onValueChange={setFieldKey}>
                <SelectTrigger aria-label="Field to secure"><SelectValue placeholder="Choose field" /></SelectTrigger>
                <SelectContent>{orderedModuleFields.map((field) => <SelectItem key={field.id} value={field.field_key}>{field.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={fieldPermissionRead || fieldPermissionWrite} onChange={(event) => { setFieldPermissionRead(event.target.checked); if (!event.target.checked) setFieldPermissionWrite(false); }} />
                Can read
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={fieldPermissionWrite} onChange={(event) => { setFieldPermissionWrite(event.target.checked); if (event.target.checked) setFieldPermissionRead(true); }} />
                Can edit
              </label>
              <Button disabled={!fieldKey || saveFieldPermission.isPending} onClick={() => { const field = orderedModuleFields.find((row) => row.field_key === fieldKey); if (field) saveFieldPermission.mutate(field); }}>
                Save field access
              </Button>
            </div>
            {(fieldPermissions.data ?? []).map((permission) => (
              <p key={`${permission.profile}-${permission.field_key}`} className="text-xs text-muted-foreground">
                {permission.profile.replace(/_/g, " ")} · {permission.field_key}: {permission.can_read ? "read" : "hidden"}{permission.can_write ? ", edit" : ""}
              </p>
            ))}
          </Card>
        )}

        {tab === "modules" && (
          <div className="space-y-5">
            {(fields.data ?? []).some((field) => field.module_key === fieldModule && field.is_archived) && (
              <Card className="space-y-3 p-5">
                <h2 className="font-semibold">Archived fields</h2>
                <p className="text-sm text-muted-foreground">Archived fields are hidden from record forms. Existing values remain stored and can be restored.</p>
                {(fields.data ?? []).filter((field) => field.module_key === fieldModule && field.is_archived).map((field) => (
                  <div key={field.id} className="flex items-center justify-between gap-3 rounded border p-3 text-sm">
                    <span>{field.label} <span className="text-muted-foreground">({field.field_key})</span></span>
                    <Button size="sm" variant="outline" disabled={restoreField.isPending} onClick={() => restoreField.mutate(field)}>Restore</Button>
                  </div>
                ))}
              </Card>
            )}

            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Custom modules</h2>
              <div className="flex flex-wrap gap-3">
                <Input aria-label="Custom module name" placeholder="Module name" value={moduleLabel} onChange={(e) => setModuleLabel(e.target.value)} className="max-w-sm" />
                <Button disabled={!moduleLabel.trim() || createModule.isPending} onClick={() => createModule.mutate()}>Create module</Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {(modules.data ?? []).map((module) => (
                  <span className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm" key={module.id}>
                    {module.label} <span className="text-muted-foreground">({module.module_key})</span>
                    <Button size="sm" variant="ghost" onClick={() => { setRenameTarget(module); setRenameValue(module.label); }}>
                      Rename
                    </Button>
                  </span>
                ))}
              </div>
            </Card>

            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Field definitions and layout</h2>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Module</Label>
                  <Select value={fieldModule} onValueChange={(value) => { setFieldModule(value); setRecordModule(value); }}>
                    <SelectTrigger><SelectValue placeholder="Choose module" /></SelectTrigger>
                    <SelectContent>{(modules.data ?? []).map((module) => <SelectItem key={module.id} value={module.module_key}>{module.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Layout name</Label>
                  <Input value={layoutName} onChange={(e) => setLayoutName(e.target.value)} />
                </div>
                <Input
                  aria-label="Field label"
                  placeholder="Field label"
                  value={fieldLabel}
                  onChange={(e) => {
                    setFieldLabel(e.target.value);
                    if (!fieldKey) setFieldKey(normalizeFieldKey(e.target.value));
                  }}
                />
                <div className="space-y-1">
                  <Input
                    aria-label="Field key"
                    placeholder="field_key (e.g. account_code)"
                    value={fieldKey}
                    onChange={(e) => setFieldKey(e.target.value)}
                  />
                  {fieldKey && !FIELD_KEY_REGEX.test(normalizeFieldKey(fieldKey)) && (
                    <p className="text-xs text-destructive">Must start with a letter and be 2–40 lowercase letters, numbers, or underscores.</p>
                  )}
                </div>
                <Select value={fieldType} onValueChange={setFieldType}>
                  <SelectTrigger aria-label="Field type"><SelectValue /></SelectTrigger>
                  <SelectContent>{["text", "number", "date", "boolean", "select"].map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent>
                </Select>
                {fieldType === "select" && <Input aria-label="Select options" placeholder="Option A, Option B" value={fieldOptions} onChange={(e) => setFieldOptions(e.target.value)} />}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={fieldRequired} onChange={(e) => setFieldRequired(e.target.checked)} />
                Required field
              </label>
              <div className="flex flex-wrap gap-2">
                <Button disabled={!fieldModule || !fieldLabel.trim() || !FIELD_KEY_REGEX.test(normalizeFieldKey(fieldKey)) || createField.isPending} onClick={() => createField.mutate()}>
                  Add field
                </Button>
                <Button variant="outline" disabled={!fieldModule || saveLayout.isPending} onClick={() => saveLayout.mutate()}>
                  Save layout in field order
                </Button>
              </div>
              <div className="space-y-2">
                {(fields.data ?? []).filter((field) => field.module_key === fieldModule && !field.is_archived).map((field, index) => (
                  <div className="flex items-center justify-between rounded border px-3 py-2 text-sm" key={field.id}>
                    <span>{index + 1}. {field.label} <span className="text-muted-foreground">{field.field_key} · {field.field_type}{field.is_required ? " · required" : ""}</span></span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Edit fields and arrange layout</h2>
              {orderedModuleFields.map((field, index) => (
                <div key={field.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
                  <Input
                    aria-label={`Label for ${field.field_key}`}
                    defaultValue={field.label}
                    className="max-w-xs"
                    onBlur={(event) => {
                      if (event.target.value.trim() && event.target.value.trim() !== field.label) {
                        updateField.mutate({ id: field.id, patch: { label: event.target.value.trim() } });
                      }
                    }}
                  />
                  <span className="text-xs text-muted-foreground">{field.field_key} · {field.field_type}</span>
                  <Button size="sm" variant="outline" disabled={index === 0} onClick={() => setFieldOrder((order) => { const next = [...order]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>Move up</Button>
                  <Button size="sm" variant="outline" disabled={index === orderedModuleFields.length - 1} onClick={() => setFieldOrder((order) => { const next = [...order]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next; })}>Move down</Button>
                  <Button size="sm" variant="outline" onClick={() => updateField.mutate({ id: field.id, patch: { is_required: !field.is_required } })}>
                    {field.is_required ? "Make optional" : "Make required"}
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => setArchiveTarget(field)}>
                    Archive
                  </Button>
                </div>
              ))}
            </Card>

            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Create and use module records</h2>
              <div className="max-w-sm space-y-2">
                <Label>Module</Label>
                <Select value={recordModule} onValueChange={(value) => { setRecordModule(value); setRecordValues({}); }}>
                  <SelectTrigger><SelectValue placeholder="Choose module" /></SelectTrigger>
                  <SelectContent>{(modules.data ?? []).map((module) => <SelectItem key={module.id} value={module.module_key}>{module.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {recordModule && (
                <>
                  <Input aria-label="Record title" placeholder="Record title" value={recordTitle} onChange={(e) => setRecordTitle(e.target.value)} />
                  <div className="grid gap-3 md:grid-cols-2">
                    {selectedFields.map((field) => (
                      <div className="space-y-1" key={field.id}>
                        <Label>{field.label}{field.is_required ? " *" : ""}</Label>
                        {field.field_type === "select" ? (
                          <Select value={recordValues[field.field_key] ?? ""} onValueChange={(value) => setRecordValues((current) => ({ ...current, [field.field_key]: value }))}>
                            <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                            <SelectContent>{(Array.isArray(field.options) ? field.options : []).map((option) => <SelectItem key={String(option)} value={String(option)}>{String(option)}</SelectItem>)}</SelectContent>
                          </Select>
                        ) : field.field_type === "boolean" ? (
                          <Select value={recordValues[field.field_key] ?? ""} onValueChange={(value) => setRecordValues((current) => ({ ...current, [field.field_key]: value }))}>
                            <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                            <SelectContent><SelectItem value="true">Yes</SelectItem><SelectItem value="false">No</SelectItem></SelectContent>
                          </Select>
                        ) : (
                          <Input
                            type={field.field_type === "number" ? "number" : field.field_type === "date" ? "date" : "text"}
                            required={field.is_required}
                            value={recordValues[field.field_key] ?? ""}
                            onChange={(e) => setRecordValues((current) => ({ ...current, [field.field_key]: e.target.value }))}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                  <Button disabled={saveRecord.isPending || !recordTitle.trim()} onClick={() => saveRecord.mutate()}>Save record</Button>
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">Recent records</h3>
                    {(customRecords.data ?? []).map((record) => (
                      <div key={record.id} className="rounded border px-3 py-2 text-sm">
                        {String((record.values as Record<string, unknown>)?.title ?? "Untitled record")} <span className="text-muted-foreground">· {new Date(record.created_at).toLocaleDateString()}</span>
                      </div>
                    ))}
                    {customRecords.data?.length === 0 && <p className="text-sm text-muted-foreground">No records yet.</p>}
                  </div>
                </>
              )}
            </Card>
          </div>
        )}

        {/* PROCESS MANAGEMENT (APPROVALS) */}
        {tab === "process" && (
          <div className="space-y-4">
            {approvalProcessesQuery.data?.migrationPending ? (
              <MigrationPendingNotice label="Approval processes" />
            ) : (
              <>
                <Card className="space-y-4 p-5">
                  <div>
                    <h2 className="font-semibold">Create approval process</h2>
                    <p className="text-xs text-muted-foreground">Deals at or above the threshold cannot be marked won, and leads cannot be converted, until the approver signs off. Nobody can approve their own request.</p>
                  </div>
                  <div className="grid gap-3 md:grid-cols-4">
                    <Input placeholder="Process name" value={apName} onChange={(e) => setApName(e.target.value)} />
                    <Select value={apModule} onValueChange={(v) => setApModule(v as "deals" | "leads")}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="deals">Deals</SelectItem>
                        <SelectItem value="leads">Leads</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select value={apApprover} onValueChange={setApApprover}>
                      <SelectTrigger><SelectValue placeholder="Choose approver" /></SelectTrigger>
                      <SelectContent>
                        {(members.data ?? []).map((m) => (
                          <SelectItem key={m.user_id} value={m.user_id}>{m.display_name || m.user_id}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input type="number" placeholder="Threshold amount (optional)" value={apThresholdAmount} onChange={(e) => setApThresholdAmount(e.target.value)} />
                  </div>
                  <Button size="sm" disabled={createApprovalProcess.isPending || apName.trim().length < 2 || !apApprover} onClick={() => createApprovalProcess.mutate()}>
                    <Plus className="mr-1.5 h-4 w-4" /> Create process
                  </Button>
                </Card>

                <Card className="overflow-x-auto">
                  <div className="p-4"><h3 className="font-semibold">Pending & recent approval requests</h3></div>
                  <table className="w-full text-sm">
                    <thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Entity</th>
                        <th className="px-4 py-3">Reason</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Created</th>
                        <th className="px-4 py-3 text-right">Decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(approvalRequestsQuery.data?.rows ?? []).map((req) => (
                        <tr key={req.id} className="border-b last:border-0">
                          <td className="px-4 py-3 capitalize font-medium">{req.entity_type} · <span className="font-mono text-xs">{req.entity_id.slice(0, 8)}</span></td>
                          <td className="px-4 py-3 text-muted-foreground">{req.reason || "—"}</td>
                          <td className="px-4 py-3"><Badge variant={req.status === "approved" ? "default" : req.status === "rejected" ? "destructive" : "secondary"}>{req.status}</Badge></td>
                          <td className="px-4 py-3">{new Date(req.created_at).toLocaleDateString()}</td>
                          <td className="px-4 py-3 text-right">
                            {req.status === "pending" && req.requested_by !== user?.id ? (
                              <div className="flex justify-end gap-2">
                                <Button size="sm" onClick={() => decideApproval.mutate({ requestId: req.id, decision: "approved" }, { onSuccess: () => toast.success("Approved."), onError: (e) => toast.error((e as Error).message) })}>
                                  Approve
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => decideApproval.mutate({ requestId: req.id, decision: "rejected" }, { onSuccess: () => toast.success("Rejected."), onError: (e) => toast.error((e as Error).message) })}>
                                  Reject
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">{req.decision_note || "—"}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {(approvalRequestsQuery.data?.rows ?? []).length === 0 && (
                        <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No approval requests yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </Card>
              </>
            )}
          </div>
        )}

        {/* EXPERIENCE CENTRE */}
        {tab === "experience" && (
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="space-y-2 p-5">
              <h3 className="font-semibold">Signals & Alerts</h3>
              <p className="text-sm text-muted-foreground">Real-time in-app notifications are powered by <code className="rounded bg-muted px-1">crm_in_app_notifications</code> and surfaced in the top-bar bell menu.</p>
              <Badge variant="outline">Active in workspace header</Badge>
            </Card>
            <Card className="space-y-2 p-5">
              <h3 className="font-semibold">Segmentation</h3>
              <p className="text-sm text-muted-foreground">Use saved views and persistent filter sidebars on Leads, Contacts, Deals, and Activities to segment records by owner, stage, source, and activity health.</p>
              <Button variant="outline" size="sm" asChild><Link to="/app/crm/leads">Open Leads Filters</Link></Button>
            </Card>
            <Card className="space-y-2 p-5">
              <h3 className="font-semibold">Customer Experience</h3>
              <p className="text-sm text-muted-foreground">Canonical customer accounts include a 360° CRM Account view with contacts, deals, activities, notes, attachments, and role-gated invoice summaries.</p>
              <Button variant="outline" size="sm" asChild><Link to="/app/crm/accounts">Open CRM Accounts</Link></Button>
            </Card>
          </div>
        )}

        {/* DATA ADMINISTRATION */}
        {tab === "data" && (
          <div className="space-y-5">
            {importJobsQuery.data?.migrationPending && <MigrationPendingNotice label="Data administration logs & policies" />}

            {/* CSV Import Wizard */}
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 font-semibold"><FileSpreadsheet className="h-4 w-4 text-primary" /> CSV Import Wizard</h2>
                  <p className="text-xs text-muted-foreground">Import up to {MAX_IMPORT_ROWS} rows. Unassigned leads and contacts go through your assignment rules. Contacts are matched to an existing account by name.</p>
                </div>
                <Select value={importModule} onValueChange={(v) => setImportModule(v as CrmImportJob["module_key"])}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="leads">Leads</SelectItem>
                    <SelectItem value="contacts">Contacts</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input ref={fileInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void handleCsvFileChange(e.target.files?.[0] ?? null)} />
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>Choose CSV file</Button>
                {importFileName && <span className="text-xs text-muted-foreground">{importFileName} ({csvRows.length} rows)</span>}
              </div>
              {csvHeaders.length > 0 && (
                <div className="space-y-3">
                  <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                    {csvHeaders.map((h) => (
                      <div key={h} className="space-y-1 rounded border p-2">
                        <p className="truncate text-xs font-medium">{h}</p>
                        <Select value={csvMapping[h] ?? "ignore"} onValueChange={(v) => setCsvMapping((m) => ({ ...m, [h]: v }))}>
                          <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ignore">Ignore column</SelectItem>
                            <SelectItem value="full_name">Full name</SelectItem>
                            <SelectItem value="business_name">Business / account name</SelectItem>
                            <SelectItem value="job_title">Job title</SelectItem>
                            <SelectItem value="tin">TIN</SelectItem>
                            <SelectItem value="email">Email</SelectItem>
                            <SelectItem value="phone">Phone</SelectItem>
                            <SelectItem value="source">Source</SelectItem>
                            <SelectItem value="notes">Notes</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                  <Button size="sm" disabled={runImport.isPending || importJobsQuery.data?.migrationPending || !Object.values(csvMapping).includes("full_name")} onClick={() => runImport.mutate()}>
                    {runImport.isPending ? "Importing…" : `Import ${csvRows.length} rows`}
                  </Button>
                </div>
              )}
              {importErrors.length > 0 && (
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded border border-destructive/40 p-3 text-xs">
                  {importErrors.map((e) => <li key={e.row}><span className="font-medium">Row {e.row}:</span> {e.error}</li>)}
                </ul>
              )}
            </Card>

            {/* Export Records */}
            <Card className="space-y-3 p-5">
              <h2 className="flex items-center gap-2 font-semibold"><Download className="h-4 w-4 text-primary" /> Export CRM Data</h2>
              <p className="text-xs text-muted-foreground">Exports are scoped strictly by your authenticated tenant permissions (up to 500 records per download).</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => void handleExportModule("leads")}>Export Leads CSV</Button>
                <Button variant="outline" size="sm" onClick={() => void handleExportModule("contacts")}>Export Contacts CSV</Button>
                <Button variant="outline" size="sm" onClick={() => void handleExportModule("deals")}>Export Deals CSV</Button>
              </div>
            </Card>

            {/* Recycle Bin */}
            <Card className="overflow-x-auto">
              <div className="p-4"><h2 className="flex items-center gap-2 font-semibold"><RotateCcw className="h-4 w-4 text-primary" /> Recycle Bin</h2></div>
              <table className="w-full text-sm">
                <thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2">Record</th>
                    <th className="px-4 py-2">Module</th>
                    <th className="px-4 py-2">Deleted</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(recycleBinQuery.data?.rows ?? []).map((row) => (
                    <tr key={row.id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">{row.label}</td>
                      <td className="px-4 py-2 capitalize">{row.module_key}</td>
                      <td className="px-4 py-2">{new Date(row.deleted_at).toLocaleDateString()}</td>
                      <td className="px-4 py-2">
                        {row.restored_at ? "Restored" : (
                          <Button size="sm" variant="outline" disabled={restoreItem.isPending} onClick={() => restoreItem.mutate(row.id, { onSuccess: () => toast.success("Note restored."), onError: (e) => toast.error((e as Error).message) })}>Restore</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(recycleBinQuery.data?.rows ?? []).length === 0 && (
                    <tr><td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">Recycle bin is empty.</td></tr>
                  )}
                </tbody>
              </table>
            </Card>

            {/* Retention Policies */}
            <Card className="space-y-3 p-5">
              <h2 className="font-semibold">Data Retention Policies</h2>
              <p className="text-xs text-muted-foreground">Runs every night for the rules you switch on. Leads, deals and activities are never removed automatically.</p>
              <div className="grid gap-3 md:grid-cols-2">
                {RETENTION_RULES.map(({ key: mod, label, effect }) => {
                  const existing = (retentionQuery.data?.rows ?? []).find((r) => r.module_key === mod);
                  return (
                    <div key={mod} className="flex items-center justify-between gap-3 rounded border p-3 text-sm">
                      <div>
                        <p className="font-medium">{label}</p>
                        <p className="text-xs text-muted-foreground">{effect}.</p>
                        {existing?.last_run_at && <p className="text-xs text-muted-foreground">Last run {new Date(existing.last_run_at).toLocaleDateString()}: {existing.last_affected ?? 0} affected</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Input
                          type="number" min={30} max={3650} className="h-8 w-20" aria-label={`Days to keep: ${label}`}
                          value={retentionDays[mod] ?? existing?.retain_days ?? 365}
                          onChange={(e) => setRetentionDays((days) => ({ ...days, [mod]: Number(e.target.value) }))}
                        />
                        <span className="text-xs text-muted-foreground">days</span>
                        <Switch
                          checked={Boolean(existing?.auto_archive)}
                          disabled={saveRetention.isPending || retentionQuery.data?.migrationPending}
                          onCheckedChange={(on) => saveRetention.mutate({ module_key: mod, retain_days: retentionDays[mod] ?? existing?.retain_days ?? 365, auto_archive: on })}
                          aria-label={`Apply retention: ${label}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>
        )}

        {/* DEVELOPER HUB */}
        {tab === "developer" && (
          <div className="space-y-5">
            {webhooksQuery.data?.migrationPending && <MigrationPendingNotice label="Developer Hub tables" />}

            {/* Webhooks */}
            <Card className="space-y-4 p-5">
              <div>
                <h2 className="flex items-center gap-2 font-semibold"><Webhook className="h-4 w-4 text-primary" /> Webhooks</h2>
                <p className="text-xs text-muted-foreground">Changes are sent as signed HTTPS POST requests, usually within a minute, and retried up to 6 times. Verify the X-TSFlow-Signature header with the signing secret.</p>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <Input placeholder="Webhook name" value={whName} onChange={(e) => setWhName(e.target.value)} />
                <Input placeholder="https://example.com/crm-hook" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {WEBHOOK_EVENTS.map((event) => (
                  <label key={event} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={whEvents.includes(event)} onChange={(e) => setWhEvents((current) => e.target.checked ? [...current, event] : current.filter((item) => item !== event))} />
                    {event}
                  </label>
                ))}
              </div>
              <Button size="sm" disabled={createWebhook.isPending || webhooksQuery.data?.migrationPending} onClick={() => createWebhook.mutate()}>
                <Plus className="mr-1.5 h-4 w-4" /> Register webhook
              </Button>
              {(webhooksQuery.data?.rows ?? []).length > 0 && (
                <div className="space-y-2 pt-2">
                  {(webhooksQuery.data?.rows ?? []).map((wh) => (
                    <div key={wh.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm">
                      <div>
                        <p className="font-medium">{wh.name}</p>
                        <p className="text-xs text-muted-foreground">{wh.target_url} · {wh.event_types.join(", ")}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch checked={wh.is_active} disabled={updateWebhook.isPending} onCheckedChange={(active) => updateWebhook.mutate({ id: wh.id, is_active: active })} aria-label={`Deliver events to ${wh.name}`} />
                        <Button size="sm" variant="outline" disabled={updateWebhook.isPending} onClick={() => updateWebhook.mutate({ id: wh.id, rotate: true })}>New secret</Button>
                        <Button size="sm" variant="outline" aria-label={`Delete ${wh.name}`} disabled={updateWebhook.isPending} onClick={() => updateWebhook.mutate({ id: wh.id, remove: true })}><Trash2 className="h-3.5 w-3.5" /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {(deliveriesQuery.data?.rows ?? []).length > 0 && (
                <ul className="space-y-1 text-xs">
                  {(deliveriesQuery.data?.rows ?? []).slice(0, 10).map((d) => (
                    <li key={d.id} className="flex flex-wrap gap-2 text-muted-foreground">
                      <Badge variant={d.status === "succeeded" ? "default" : d.status === "failed" ? "destructive" : "secondary"}>{d.status}</Badge>
                      <span>{d.event_type} · {new Date(d.created_at).toLocaleString()} · {d.attempts} attempt{d.attempts === 1 ? "" : "s"}{d.error_message ? ` · ${d.error_message}` : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
              {webhookSecretOnce && (
                <div className="space-y-1 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-xs dark:border-emerald-800 dark:bg-emerald-950/30">
                  <p className="font-medium">Signing secret (shown once)</p>
                  <code className="break-all font-mono">{webhookSecretOnce}</code>
                </div>
              )}
            </Card>

            {/* API Tokens */}
            <Card className="space-y-4 p-5">
              <div>
                <h2 className="flex items-center gap-2 font-semibold"><KeyRound className="h-4 w-4 text-primary" /> API Tokens</h2>
                <p className="text-xs text-muted-foreground">Shown once. Use it as a Bearer token on GET /api/crm/leads, /contacts or /deals (crm.read) and POST /api/crm/leads (crm.write).</p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Input placeholder="Token name (e.g. ERP Sync)" value={tokName} onChange={(e) => setTokName(e.target.value)} />
                <Input placeholder="Scopes (e.g. crm.read, crm.write)" value={tokScopes} onChange={(e) => setTokScopes(e.target.value)} />
              </div>
              <Button size="sm" disabled={createApiToken.isPending || apiTokensQuery.data?.migrationPending || tokName.trim().length < 2} onClick={() => createApiToken.mutate()}>
                <Plus className="mr-1.5 h-4 w-4" /> Generate token
              </Button>
              {createdTokenOnce && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-xs dark:border-emerald-800 dark:bg-emerald-950/30">
                  <code className="break-all font-mono">{createdTokenOnce}</code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(createdTokenOnce);
                      setCopiedToken(true);
                      toast.success("Copied token to clipboard.");
                    }}
                  >
                    {copiedToken ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
                    {copiedToken ? "Copied" : "Copy"}
                  </Button>
                </div>
              )}
              <div className="space-y-2">
                {(apiTokensQuery.data?.rows ?? []).map((tok) => (
                  <div key={tok.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm">
                    <div>
                      <p className="font-medium">{tok.name} <span className="font-mono text-xs text-muted-foreground">({tok.token_prefix}…)</span></p>
                      <p className="text-xs text-muted-foreground">Scopes: {tok.scopes.join(", ")}</p>
                    </div>
                    {tok.revoked_at ? (
                      <Badge variant="destructive">Revoked</Badge>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => revokeApiToken.mutate(tok.id)}>
                        <Trash2 className="mr-1 h-3.5 w-3.5" /> Revoke
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Card>

            {/* Org Variables */}
            <Card className="space-y-4 p-5">
              <h2 className="font-semibold">Organization Variables</h2>
              <div className="grid gap-3 md:grid-cols-3">
                <Input placeholder="VAR_KEY (e.g. DEFAULT_REGION)" value={varKey} onChange={(e) => setVarKey(e.target.value)} />
                <Input placeholder="Value" value={varValue} onChange={(e) => setVarValue(e.target.value)} />
                <Input placeholder="Description (optional)" value={varDescription} onChange={(e) => setVarDescription(e.target.value)} />
              </div>
              <Button size="sm" disabled={saveOrgVar.isPending || orgVarsQuery.data?.migrationPending || !varKey.trim()} onClick={() => saveOrgVar.mutate()}>
                Save variable
              </Button>
              <div className="space-y-2">
                {(orgVarsQuery.data?.rows ?? []).map((v) => (
                  <div key={v.id} className="flex items-center justify-between rounded border px-3 py-2 text-sm">
                    <span><span className="font-mono text-xs">{v.var_key}</span>{v.description ? ` · ${v.description}` : ""}</span>
                    <span className="text-muted-foreground">{v.var_value}</span>
                  </div>
                ))}
              </div>
            </Card>

            {/* Data Model */}
            <Card className="overflow-x-auto">
              <div className="p-4"><h2 className="font-semibold">CRM Data Model Overview</h2></div>
              <table className="w-full text-sm">
                <thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2">Table(s)</th>
                    <th className="px-4 py-2">Responsibility</th>
                  </tr>
                </thead>
                <tbody>
                  {DATA_MODEL_SUMMARY.map((item) => (
                    <tr key={item.table} className="border-b last:border-0">
                      <td className="px-4 py-2 font-mono text-xs">{item.table}</td>
                      <td className="px-4 py-2 text-muted-foreground">{item.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        )}

        {/* AUDIT HISTORY */}
        {tab === "audit" && (
          <Card className="overflow-x-auto">
            <div className="p-5">
              <h2 className="font-semibold">CRM settings audit history</h2>
              <p className="mt-1 text-sm text-muted-foreground">Append-only history of CRM access, team and customization changes.</p>
            </div>
            {audit.isLoading && <p className="px-5 pb-4 text-sm text-muted-foreground">Loading audit events…</p>}
            {audit.isError && <p role="alert" className="px-5 pb-4 text-sm text-destructive">{audit.error.message}</p>}
            {audit.data?.length === 0 && <p className="px-5 pb-4 text-sm text-muted-foreground">No CRM settings changes have been recorded.</p>}
            <table className="w-full text-sm">
              <thead className="border-y bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Configuration</th>
                </tr>
              </thead>
              <tbody>
                {(audit.data ?? []).map((event) => (
                  <tr key={event.id} className="border-b">
                    <td className="px-4 py-3">{new Date(event.occurred_at).toLocaleString()}</td>
                    <td className="px-4 py-3">{event.action}</td>
                    <td className="px-4 py-3">{event.entity_type} · {event.entity_id}</td>
                    <td className="px-4 py-3">{event.actor_id ?? "System"}</td>
                    <td className="max-w-sm truncate px-4 py-3">{JSON.stringify(event.after_state ?? event.before_state ?? {})}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>

      {/* D6: Rename Module Radix Dialog */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename custom module</DialogTitle>
            <DialogDescription>Update the display label for {renameTarget?.module_key}. The underlying module key remains unchanged.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="rename-module-input">Module label</Label>
            <Input
              id="rename-module-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>Cancel</Button>
            <Button
              disabled={updateModule.isPending || !renameValue.trim() || renameValue.trim() === renameTarget?.label}
              onClick={() => renameTarget && updateModule.mutate({ id: renameTarget.id, label: renameValue.trim() })}
            >
              Save label
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* D6: Archive Field Radix AlertDialog */}
      <AlertDialog open={Boolean(archiveTarget)} onOpenChange={(open) => !open && setArchiveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {archiveTarget?.label}?</AlertDialogTitle>
            <AlertDialogDescription>Existing record values will be retained. You can restore this field at any time from Archived fields.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => archiveTarget && deleteField.mutate(archiveTarget)}
            >
              Archive field
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
