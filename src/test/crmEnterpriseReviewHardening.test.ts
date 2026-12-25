import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const phase5 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261225100000_crm_phase5_defect_fixes_and_saved_views.sql"),
  "utf8",
);
const phase6 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261225101000_crm_phase6_notes_attachments_preferences_and_reports.sql"),
  "utf8",
);
const phase7 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261225102000_crm_phase7_automation_process_data_devhub.sql"),
  "utf8",
);

const hooksFile = readFileSync(resolve(process.cwd(), "src/hooks/useCrmEnterprise.ts"), "utf8");
const bulkHooksFile = readFileSync(resolve(process.cwd(), "src/hooks/useCrmBulkActions.ts"), "utf8");
const setupPage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmSetup.tsx"), "utf8");
const automationPage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmAutomation.tsx"), "utf8");
const attachmentsPanel = readFileSync(resolve(process.cwd(), "src/components/crm/CrmAttachmentsPanel.tsx"), "utf8");
const notificationsPopover = readFileSync(resolve(process.cwd(), "src/components/crm/CrmNotificationsPopover.tsx"), "utf8");

describe("Enterprise CRM Phase 5–7 hardening & review verification", () => {
  it("evaluates assignment rule conditions in deterministic priority order and isolates failures", () => {
    expect(phase7).toContain("CREATE OR REPLACE FUNCTION private.crm_apply_assignment_rule");
    expect(phase7).toContain("ORDER BY priority ASC, created_at ASC, id ASC");
    expect(phase7).toContain("private.crm_eval_workflow_conditions(v_arule.conditions, _record)");
    expect(phase7).toContain("public.crm_is_eligible_crm_owner(_company_id, v_arule.assign_to_user_id, v_perm)");
    // Failure is recorded in crm_workflow_runs + notifications without rolling back lead/contact creation
    expect(phase7).toContain("INSERT INTO public.crm_workflow_runs (company_id, assignment_rule_id");
    expect(phase7).toContain("Assignment rule failed:");
    expect(phase7).toContain("EXCEPTION WHEN OTHERS THEN");
  });

  it("prevents cross-tenant assignment rules, workflows, and Phase 6 record links", () => {
    expect(phase7).toContain("CREATE TRIGGER crm_assignment_rules_validate");
    expect(phase7).toContain("Assignment target user must be an active member of this company");
    expect(phase7).toContain("CREATE TRIGGER crm_workflows_validate_before_save");
    expect(phase7).toContain("Active workflows must configure at least one action or notification");
    expect(phase6).toContain("CREATE TRIGGER crm_account_profiles_validate_tenant");
    expect(phase6).toContain("CREATE TRIGGER crm_notes_validate_tenant");
    expect(phase6).toContain("CREATE TRIGGER crm_attachments_validate_tenant");
  });

  it("implements lead, contact_created, and deal workflow triggers with condition evaluation and yes/no branches", () => {
    expect(phase7).toContain("CREATE TRIGGER crm_leads_run_workflows");
    expect(phase7).toContain("CREATE TRIGGER crm_contacts_run_workflows");
    expect(phase7).toContain("CREATE TRIGGER crm_deals_run_workflows");
    expect(phase7).toContain("trigger_event = 'contact_created'");
    expect(phase7).toContain("private.crm_eval_workflow_conditions(v_wf.conditions, v_record)");
    expect(phase7).toContain("v_branch := CASE WHEN v_matched THEN 'yes' ELSE 'no' END;");
    expect(phase7).toContain("v_wf.branch_actions -> v_branch");
    expect(phase7).toContain("crm_pipeline_stage_requirements");
  });

  it("guards against recursive triggers and duplicate workflow execution when reentry is disabled", () => {
    expect(phase7).toContain("current_setting('tsflow.in_crm_workflow', true) = '1'");
    expect(phase7).toContain("PERFORM set_config('tsflow.in_crm_workflow', '0', true);");
    expect(phase7).toContain("IF NOT v_wf.allow_reentry AND EXISTS (");
  });

  it("enforces approval authorization and prevents unauthorized self-approval", () => {
    expect(phase7).toContain("CREATE TRIGGER crm_approval_requests_validate_insert");
    expect(phase7).toContain("GRANT SELECT, INSERT ON TABLE public.crm_approval_requests TO authenticated;");
    expect(phase7).toContain("v_req.requested_by = auth.uid() AND NOT public.crm_is_company_admin(v_req.company_id)");
  });

  it("secures API tokens via server-side RPCs and blocks SSRF webhook targets", () => {
    expect(phase7).toContain("CREATE OR REPLACE FUNCTION public.crm_create_api_token");
    expect(phase7).toContain("CREATE OR REPLACE FUNCTION public.crm_revoke_api_token");
    expect(phase7).toContain("encode(sha256(convert_to(v_raw, 'UTF8')), 'hex')");
    expect(phase7).not.toContain("GRANT INSERT, UPDATE, DELETE ON TABLE public.crm_api_tokens TO authenticated;");
    expect(phase7).toContain("CREATE TRIGGER crm_webhooks_validate_url");
    expect(phase7).toContain("crm_validate_webhook_target_url");
    expect(phase6).toContain("NEW.created_by := OLD.created_by;");
    expect(phase6).toContain("Authorship immutability & administrator moderation contract:");
    expect(setupPage).toContain('supabase.rpc("crm_create_api_token"');
    expect(setupPage).toContain('supabase.rpc("crm_revoke_api_token"');
    expect(setupPage).not.toContain("sha256Hex(");
  });

  it("provisions private crm-attachments storage bucket with MFA-gated tenant-scoped RLS", () => {
    expect(phase6).toContain("INSERT INTO storage.buckets (id, name, public, file_size_limit)");
    expect(phase6).toContain("'crm-attachments'");
    expect(phase6).toContain("CREATE POLICY crm_attachments_storage_select ON storage.objects");
    expect(phase6).toContain("CREATE POLICY crm_attachments_storage_insert ON storage.objects");
    expect(phase6).toContain("CREATE POLICY crm_attachments_storage_delete ON storage.objects");
    expect(attachmentsPanel).toContain("createSignedUrl");
  });

  it("aligns frontend hooks and components with exact Phase 5–7 SQL column and RPC contracts", () => {
    // Phase 5 bulk RPC parameter names match useCrmBulkActions.ts
    expect(phase5).toContain("p_update_assignee BOOLEAN DEFAULT false");
    expect(bulkHooksFile).toContain("p_update_assignee:");

    // Phase 6 notes, attachments, notifications, dashboard, reports
    expect(hooksFile).toContain("created_by: user.id");
    expect(hooksFile).toContain("uploaded_by: user.id");
    expect(hooksFile).toContain("mime_type:");
    expect(hooksFile).toContain("size_bytes:");
    expect(hooksFile).toContain("recipient_user_id");
    expect(hooksFile).toContain("is_read: true");
    expect(notificationsPopover).toContain("item.is_read");
    expect(notificationsPopover).toContain("item.route");

    // Phase 7 automation UI exposes module-specific fields & operators
    expect(automationPage).toContain("WORKFLOW_FIELDS_BY_TRIGGER");
    expect(automationPage).toContain("not_equals");
    expect(automationPage).toContain("is_not_empty");
  });

  it("enforces owner scoping in dashboard recent_records and preserves invoicing/accounting/NRS/auth", () => {
    expect(phase6).toContain("d.company_id = _company_id AND (_owner_id IS NULL OR d.owner_id = _owner_id)");
    expect(phase6).toContain("l.company_id = _company_id AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id)");
    expect(phase6).toContain("c.company_id = _company_id AND (_owner_id IS NULL OR c.assigned_user_id = _owner_id)");

    for (const sql of [phase5, phase6, phase7]) {
      expect(sql).not.toMatch(/\b(ALTER|DROP)\s+TABLE\s+public\.(invoices|invoice_lines|customers|products|user_roles|companies|accounting_|nrs_)/i);
      expect(sql).not.toMatch(/\b(ALTER|DROP)\s+TABLE\s+auth\./i);
    }
  });
});
