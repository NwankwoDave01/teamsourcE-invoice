import type { Database, Json } from "./types";

export type AccountingAccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type AccountingNormalBalance = "debit" | "credit";
export type AccountingPeriodStatus = "open" | "closed" | "locked";
export type AccountingFiscalYearStatus = "open" | "closed";
export type AccountingJournalStatus = "draft" | "submitted" | "approved" | "rejected" | "posted" | "reversed";
export type NrsInvoicePaymentStatus = "PENDING" | "PAID" | "REJECTED";
export type NrsInvoiceCheckRow = {
  id: string;
  invoice_id: string;
  company_id: string;
  environment?: string;
  outcome: "found" | "not_found" | "unclear";
  http_status: number | null;
  nrs_payment_status: "PENDING" | "PARTIAL" | "PAID" | "REJECTED" | null;
  message: string | null;
  checked_at: string;
};
export type NrsPaymentUpdateRow = {
  id: string;
  invoice_id: string;
  company_id: string;
  environment?: string;
  payment_status: "PARTIAL" | "PAID";
  amount: number | null;
  status: "processing" | "confirmed" | "refused" | "unknown";
  http_status: number | null;
  message: string | null;
  created_at: string;
};
export type CompanyPlanRow = {
  plan: "basic" | "pro";
  renews_on: string | null;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  chosen_at: string | null;
};
export type PlanPricesRow = {
  basic_setup: number;
  basic_year: number;
  pro_month: number;
  pro_year: number;
  shown_to_customers: boolean;
};
type PlanPayment = { id: string; plan: "basic" | "pro"; amount: number; paid_on: string; covers_until: string; term: "month" | "year" | "first" | null };
export type OwnerMe = { owner: false } | { owner: true; needs_code: true } | { owner: true; needs_code: false; id: string; name: string; email: string };
export type OwnerCompanyRow = CompanyPlanRow & { id: string; name: string; tin: string | null; status: string; created_at: string; people: number; invoices: number; signed: number };
export type OwnerChange = { id: number; at: string; by: string; kind: "plan" | "trial" | "payment" | "price" | "admin" | "phone"; what: string };
export type OwnerCompanyDetails = {
  people: { id: string; name: string; role: string | null; phone_code: boolean }[];
  payments: (PlanPayment & { note: string | null })[];
  changes: OwnerChange[];
};
export type OwnerMoney = { year: number; months: { basic: number; pro: number }[]; latest: (PlanPayment & { company_id: string; company: string })[] };
export type OwnerAdmin = { id: string; user_id: string | null; name: string; email: string; you: boolean; joined: boolean; last_seen_at: string | null; has_account: boolean };
export type OwnerAdmins = { admins: OwnerAdmin[]; changes: OwnerChange[] };
export type OwnerPhoneRequest = { id: string; user_id: string; person: string; asked_by: string; mine: boolean; about_me: boolean; reason: string; expires_at: string };
export type AccountingReconciliationStatus = "not_required" | "required" | "reconciled";
export type AccountingInvoicePostingQueueRow = {
  id: string;
  company_id: string;
  invoice_id: string;
  status: "queued" | "processing" | "posted" | "failed" | "dead_letter" | "skipped";
  attempts: number;
  next_attempt_at: string | null;
  journal_id: string | null;
  last_error: string | null;
  queued_at: string;
  processed_at: string | null;
  updated_at: string;
};

export type InvoicePaymentRow = {
  id: string;
  company_id: string;
  invoice_id: string;
  request_id: string;
  payment_number: string;
  amount: number;
  payment_date: string;
  method: "bank_transfer" | "cash" | "card" | "cheque" | "pos" | "other";
  reference: string | null;
  notes: string | null;
  status: "recorded" | "reversed";
  recorded_by: string | null;
  created_at: string;
  reversal_date: string | null;
  reversal_reason: string | null;
  reversed_by: string | null;
  reversed_at: string | null;
};
export type AccountingPaymentPostingQueueRow = {
  payment_id: string;
  company_id: string;
  step: "payment" | "reversal";
  status: "queued" | "failed" | "dead_letter" | "posted" | "skipped";
  attempts: number;
  last_error: string | null;
  next_attempt_at: string | null;
  queued_at: string;
  processed_at: string | null;
};

export type AccountingChartAccount = {
  id: string;
  company_id: string;
  account_code: string;
  account_name: string;
  account_type: AccountingAccountType;
  account_subtype: string | null;
  normal_balance: AccountingNormalBalance;
  parent_account_id: string | null;
  is_control_account: boolean;
  allow_manual_posting: boolean;
  is_active: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
};

export type AccountingSettings = {
  company_id: string;
  base_currency: string;
  decimal_places: number;
  require_separate_approver: boolean;
  accounting_enabled: boolean;
  payments_bank_account_id: string | null;
};

export type AccountingFiscalYear = {
  id: string;
  company_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  status: AccountingFiscalYearStatus;
  created_at?: string;
};

export type AccountingPeriod = {
  id: string;
  company_id: string;
  fiscal_year_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  status: AccountingPeriodStatus;
  created_at?: string;
};

export type AccountingJournalEntry = {
  id: string;
  company_id: string;
  journal_date: string;
  period_id: string;
  description: string;
  reference: string | null;
  currency: string | null;
  status: AccountingJournalStatus;
  created_at?: string;
  created_by?: string | null;
  submitted_at?: string | null;
  submitted_by?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  rejected_at?: string | null;
  rejected_by?: string | null;
  rejection_reason?: string | null;
  posted_at?: string | null;
  posted_by?: string | null;
  reversal_of_journal_id?: string | null;
  journal_number?: string | null;
  source_module?: string | null;
  source_record_id?: string | null;
};

export type AccountingJournalLine = {
  id?: string;
  company_id?: string;
  journal_entry_id?: string;
  account_id: string;
  description?: string | null;
  debit: number;
  credit: number;
  line_number?: number;
};

export type AccountingAuditEntry = {
  id?: string;
  company_id: string;
  entity_type?: string;
  entity_id?: string;
  action?: string;
  actor_id?: string | null;
  details?: Json | null;
  created_at?: string;
};

export type CrmLeadStatus = "New" | "Contacted" | "Qualified" | "Unqualified" | "Converted";
export type CrmActivityType = "Call" | "Email" | "Meeting" | "Note" | "Task";
export type CrmLead = {
  id: string;
  company_id: string;
  full_name: string;
  business_name: string | null;
  email: string | null;
  phone: string | null;
  tin: string | null;
  source: string;
  assigned_user_id: string | null;
  status: CrmLeadStatus;
  notes: string | null;
  follow_up_at: string | null;
  created_by: string | null;
  converted_customer_id: string | null;
  converted_contact_id: string | null;
  converted_at: string | null;
  score?: number;
  score_updated_at?: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmActivitySummary = {
  related_activity_count: number;
  open_activity_count: number;
  overdue_activity_count: number;
  has_open_activity: boolean;
  has_overdue_activity: boolean;
  next_activity_due_at: string | null;
  last_activity_at: string | null;
  last_activity_type: string | null;
};
export type CrmLeadSearchRow = CrmLead & CrmActivitySummary;
export type CrmActivity = {
  id: string;
  company_id: string;
  lead_id: string | null;
  customer_id: string | null;
  contact_id: string | null;
  deal_id: string | null;
  assigned_user_id: string | null;
  activity_type: CrmActivityType;
  subject: string;
  details: string | null;
  due_at: string | null;
  completed_at: string | null;
  priority?: "low" | "normal" | "high" | "urgent";
  /** Added in phase 12. */
  remind_before_minutes?: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmContact = {
  id: string;
  company_id: string;
  customer_id: string;
  full_name: string;
  job_title: string | null;
  department: string | null;
  email: string | null;
  phone: string | null;
  assigned_user_id: string | null;
  source_lead_id: string | null;
  is_primary: boolean;
  is_active: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmPipeline = {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmPipelineStage = {
  id: string;
  company_id: string;
  pipeline_id: string;
  name: string;
  position: number;
  probability: number;
  is_won: boolean;
  is_lost: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};
export type CrmDeal = {
  id: string;
  company_id: string;
  pipeline_id: string;
  stage_id: string;
  account_id: string;
  contact_id: string | null;
  title: string;
  description: string | null;
  amount: number;
  currency: string;
  owner_id: string;
  expected_close_date: string | null;
  lost_reason?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmDealStageHistory = {
  id: string;
  company_id: string;
  deal_id: string;
  from_stage_id: string | null;
  to_stage_id: string;
  changed_by: string | null;
  change_reason: string | null;
  transition_checklist: Array<{ key: string; label: string; completed: boolean }>;
  changed_at: string;
};
export type CrmDealPipelineMetric = {
  company_id: string;
  pipeline_id: string;
  stage_id: string;
  stage_name: string;
  stage_probability: number;
  is_won: boolean;
  is_lost: boolean;
  owner_id: string;
  currency: string;
  deal_count: number | string;
  total_amount: number | string;
  weighted_amount: number | string;
};
export type CrmBoardCardField = "account_name" | "contact_name" | "amount" | "owner_id" | "expected_close_date" | "description" | "created_at" | "stage_age_days";
export type CrmStageRequiredField = "contact_id" | "description" | "expected_close_date";
export type CrmPipelineStageChecklistItem = { key: string; label: string };
export type CrmPipelineBoardPreference = {
  id: string;
  company_id: string;
  pipeline_id: string;
  user_id: string;
  card_fields: CrmBoardCardField[];
  created_at: string;
  updated_at: string;
};
export type CrmPipelineStageRequirement = {
  stage_id: string;
  company_id: string;
  pipeline_id: string;
  required_fields: CrmStageRequiredField[];
  checklist_items: CrmPipelineStageChecklistItem[];
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmDealStageAgeingMetric = {
  company_id: string;
  pipeline_id: string;
  stage_id: string;
  deal_count: number | string;
  average_age_days: number | string;
  oldest_age_days: number | string;
};
export type CrmDealStageAgeingRow = {
  deal_id: string;
  company_id: string;
  pipeline_id: string;
  stage_id: string;
  stage_entered_at: string;
  stage_age_days: number;
};

export type CrmContactSearchRow = CrmContact & CrmActivitySummary & {
  account_name: string | null;
  account_city: string | null;
  account_state: string | null;
  account_tin: string | null;
  account_rc_number: string | null;
  account_status: string | null;
  account_buyer_type: string | null;
  account_lga: string | null;
  account_country_code: string | null;
};
export type CrmActivitySearchRow = CrmActivity & {
  lead_business_name: string | null;
  lead_name: string | null;
  contact_name: string | null;
  customer_name: string | null;
  deal_title: string | null;
  lead_email: string | null;
  contact_email: string | null;
  contact_job_title: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_tin: string | null;
  customer_rc_number: string | null;
  customer_status: string | null;
  customer_buyer_type: string | null;
  customer_lga: string | null;
  customer_country_code: string | null;
};
export type CrmDealSearchRow = CrmDeal & CrmActivitySummary & {
  account_name: string | null;
  contact_name: string | null;
  account_city: string | null;
  account_state: string | null;
  account_tin: string | null;
  account_rc_number: string | null;
  contact_email: string | null;
  contact_job_title: string | null;
  contact_department: string | null;
  account_status: string | null;
  account_buyer_type: string | null;
  account_lga: string | null;
  account_country_code: string | null;
  stage_entered_at: string | null;
  stage_age_days: number | null;
};
export type CrmAccountSearchRow = {
  id: string;
  company_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  tin: string | null;
  city: string | null;
  state: string | null;
  status: "Active" | "Invited" | "Disabled";
  created_at: string;
  updated_at: string;
  classification: CrmAccountProfile["classification"];
  industry: string | null;
  website: string | null;
  account_owner_id: string | null;
  contact_count: number;
  open_deal_count: number;
  won_deal_count: number;
  last_activity_at: string | null;
  has_owner: boolean;
};
export type CrmDealTimelineRow = {
  event_id: string;
  event_type: "activity" | "stage_change";
  company_id: string;
  deal_id: string;
  occurred_at: string;
  actor_id: string | null;
  activity_type: CrmActivityType | null;
  subject: string | null;
  details: string | null;
  due_at: string | null;
  completed_at: string | null;
  from_stage_id: string | null;
  to_stage_id: string | null;
  change_reason: string | null;
  transition_checklist: Array<{ key: string; label: string; completed: boolean }> | null;
};
export type CrmModuleKey = "leads" | "contacts" | "deals" | "activities";
export type CrmSavedViewVisibility = "personal" | "shared";
export type CrmSavedView = {
  id: string;
  company_id: string;
  module_key: CrmModuleKey;
  name: string;
  visibility: CrmSavedViewVisibility;
  filters: Json;
  columns: Json;
  sort: Json;
  is_default: boolean;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmSavedViewPreference = {
  company_id: string;
  user_id: string;
  saved_view_id: string;
  created_at: string;
};
export type CrmAccountProfile = {
  customer_id: string;
  company_id: string;
  account_owner_id: string | null;
  parent_customer_id: string | null;
  classification: "Enterprise" | "Mid-Market" | "SMB" | "Partner" | "Government" | "Standard";
  industry: string | null;
  website: string | null;
  employee_count: number | null;
  annual_revenue: number | null;
  crm_notes: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmNote = {
  id: string;
  company_id: string;
  lead_id: string | null;
  contact_id: string | null;
  customer_id: string | null;
  deal_id: string | null;
  custom_record_id?: string | null;
  title: string | null;
  body: string;
  is_pinned: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
};
export type CrmAttachment = {
  id: string;
  company_id: string;
  lead_id: string | null;
  contact_id: string | null;
  customer_id: string | null;
  deal_id: string | null;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string;
  created_at: string;
};
export type CrmUserPreference = {
  company_id: string;
  user_id: string;
  default_module: "dashboard" | "leads" | "contacts" | "accounts" | "deals" | "activities";
  default_page_size: number;
  default_date_range: "this_week" | "this_month" | "last_30_days" | "this_quarter" | "this_year";
  column_preferences: Json;
  sort_preferences: Json;
  dashboard_layout: Json;
  updated_at: string;
};
export type CrmSavedReport = {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  report_type: "sales" | "leads" | "activities" | "performance" | "custom";
  visibility: CrmSavedViewVisibility;
  config: Json;
  created_by: string;
  created_at: string;
  updated_at: string;
};
export type CrmInAppNotification = {
  id: string;
  company_id: string;
  recipient_user_id: string;
  title: string;
  body: string | null;
  route: string | null;
  category: "crm" | "workflow" | "approval" | "reminder" | "system";
  is_read: boolean;
  created_at: string;
};
export type CrmWorkflow = {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  trigger_event: "lead_created" | "lead_status_changed" | "lead_updated" | "contact_created" | "deal_created" | "deal_stage_changed";
  conditions: Json;
  actions: Json;
  branch_actions: Json;
  is_active: boolean;
  allow_reentry: boolean;
  notify_owner: boolean;
  create_followup_if_no_response: boolean;
  followup_delay_days: number;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};
export type CrmWorkflowRun = {
  id: string;
  company_id: string;
  workflow_id: string | null;
  assignment_rule_id: string | null;
  entity_type: string;
  entity_id: string;
  trigger_event: string;
  branch_taken: "yes" | "no" | "default" | null;
  status: "succeeded" | "failed" | "skipped";
  actions_executed: Json;
  error_message: string | null;
  executed_at: string;
};
export type CrmAssignmentRule = {
  id: string;
  company_id: string;
  module_key: "leads" | "deals" | "contacts";
  name: string;
  conditions: Json;
  assign_to_user_id: string | null;
  priority: number;
  is_active: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
};
export type CrmScoringRule = {
  id: string;
  company_id: string;
  name: string;
  field_key: string;
  operator: "is_not_empty" | "equals" | "contains";
  match_value: string | null;
  score_delta: number;
  is_active: boolean;
  created_by: string;
  created_at: string;
};
export type CrmApprovalProcess = {
  id: string;
  company_id: string;
  module_key: "deals" | "leads";
  name: string;
  description: string | null;
  threshold_amount: number | null;
  approver_user_id: string | null;
  is_active: boolean;
  created_by: string;
  created_at: string;
};
export type CrmApprovalRequest = {
  id: string;
  company_id: string;
  process_id: string | null;
  entity_type: "deal" | "lead";
  entity_id: string;
  requested_by: string;
  approver_user_id: string | null;
  requested_amount: number | null;
  requested_currency: string | null;
  reason: string | null;
  status: "pending" | "approved" | "rejected";
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
};
export type CrmImportJob = {
  id: string;
  company_id: string;
  module_key: "leads" | "contacts" | "accounts";
  file_name: string;
  total_rows: number;
  imported_rows: number;
  failed_rows: number;
  status: "pending" | "processing" | "completed" | "failed";
  error_log: Json;
  created_by: string;
  created_at: string;
};
export type CrmRecycleBinRow = {
  id: string;
  company_id: string;
  module_key: "leads" | "contacts" | "deals" | "activities" | "notes" | "custom_records";
  original_id: string;
  label: string;
  snapshot: Json;
  deleted_by: string | null;
  deleted_at: string;
  restored_at: string | null;
};
export type CrmRetentionPolicy = {
  company_id: string;
  module_key: "contacts" | "recycle_bin" | "workflow_runs" | "webhook_deliveries";
  retain_days: number;
  auto_archive: boolean;
  last_run_at: string | null;
  last_affected: number | null;
  updated_by: string | null;
  updated_at: string;
};
export type CrmWebhook = {
  id: string;
  company_id: string;
  name: string;
  target_url: string;
  event_types: string[];
  is_active: boolean;
  created_by: string;
  created_at: string;
};
export type CrmWebhookDelivery = {
  id: string;
  company_id: string;
  webhook_id: string;
  event_type: string;
  response_status: number | null;
  success: boolean;
  status: "pending" | "delivering" | "succeeded" | "failed";
  attempts: number;
  next_attempt_at: string;
  error_message: string | null;
  delivered_at: string | null;
  created_at: string;
};
export type CrmApiToken = {
  id: string;
  company_id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_by: string;
  created_at: string;
};
export type CrmOrgVariable = {
  id: string;
  company_id: string;
  var_key: string;
  var_value: string;
  description: string | null;
  updated_by: string | null;
  updated_at: string;
};
export type CrmWebform = {
  id: string;
  company_id: string;
  name: string;
  fields: Json;
  default_source: string;
  assign_to_user_id: string | null;
  require_captcha: boolean;
  is_active: boolean;
  submissions_count: number;
  created_by: string;
  created_at: string;
};
export type CrmChannelConnection = {
  company_id: string;
  channel_key: "email" | "telephony" | "sms" | "messaging" | "social" | "chat" | "portals";
  provider_name: string | null;
  status: "not_configured" | "pending_setup" | "connected";
  updated_by: string | null;
  updated_at: string;
};
export type CrmFacetCountsResult = {
  system_views: Record<string, number>;
  facets: Record<string, Record<string, number>>;
};
export type CrmGlobalSearchResult = {
  entity_type: "lead" | "contact" | "deal" | "account" | "activity";
  entity_id: string;
  title: string;
  subtitle: string | null;
  badge: string | null;
  path: string;
};
export type CrmDashboardSummaryResult = {
  period: { from: string; to: string; prev_from: string; prev_to: string };
  kpis: {
    new_leads: number;
    prev_new_leads: number;
    open_deals_count: number;
    open_deals_value: number;
    prev_open_deals_value: number | null;
    won_deals_count: number;
    won_deals_value: number;
    prev_won_deals_value: number;
    activities_due: number;
    prev_activities_due: number | null;
    overdue_activities: number;
    total_contacts: number;
    total_accounts: number;
  };
  pipeline_stages: Array<{ stage_id: string; stage_name: string; position: number; is_won: boolean; is_lost: boolean; deal_count: number; total_amount: number }>;
  deal_trend: Array<{ bucket: string; current_value: number; previous_value: number }>;
  my_activities: Array<{ id: string; subject: string; activity_type: string; due_at: string | null; completed_at: string | null; related_label: string | null; lead_id: string | null; contact_id: string | null; deal_id: string | null; customer_id: string | null }>;
  recent_records: Array<{ entity_type: string; entity_id: string; title: string; subtitle: string | null; value: number | null; occurred_at: string; path: string }>;
};
export type CrmAnalyticsReportResult = {
  summary: {
    total_revenue: number;
    won_deals: number;
    lost_deals: number;
    open_deals: number;
    win_rate: number;
    avg_deal_size: number;
    total_leads: number;
    converted_leads: number;
    conversion_rate: number;
    completed_activities: number;
    overdue_activities: number;
  };
  deals_by_stage: Array<{ stage_name: string; deal_count: number; total_amount: number; is_won: boolean; is_lost: boolean }>;
  sales_by_owner: Array<{ owner_id: string; display_name: string; won_count: number; won_amount: number; open_amount: number }>;
  leads_by_source: Array<{ source: string; count: number; converted: number }>;
  leads_by_status: Array<{ status: string; count: number }>;
  activities_by_type: Array<{ activity_type: string; total: number; completed: number; overdue: number }>;
  monthly_trend: Array<{ month: string; won_amount: number; deal_count: number; leads_created: number }>;
};
// Reporting views verified on the connected accounting backend (read-only).

type Num = number | string;
export type AccountingTrialBalanceRow = { company_id: string; account_id: string; account_code: string; account_name: string; account_type: string; normal_balance: string; total_debits: Num; total_credits: Num; net_balance: Num };
export type AccountingProfitAndLossRow = { company_id: string; account_id: string; account_code: string; account_name: string; account_type: string; account_subtype: string | null; total_debits: Num; total_credits: Num; period_amount: Num };
export type AccountingBalanceSheetRow = { company_id: string; account_id: string; account_code: string; account_name: string; account_type: string; account_subtype: string | null; total_debits: Num; total_credits: Num; balance: Num };
export type AccountingGeneralLedgerRow = { journal_line_id: string; company_id: string; journal_entry_id: string; journal_number: string | null; journal_date: string; journal_description: string | null; reference: string | null; currency: string | null; status: string; account_id: string; account_code: string; account_name: string; line_number: number; line_description: string | null; debit: Num; credit: Num; running_balance: Num };
export type AccountingReceivablesAgingRow = { company_id: string; invoice_id: string; invoice_number: string; customer_id: string | null; customer_name: string | null; issue_date: string; due_date: string; currency: string; total: Num; amount_paid: Num; balance_due: Num; aging_bucket: string };
export type AccountingPayablesAgingRow = { company_id: string; bill_id: string; bill_number: string; vendor_id: string | null; vendor_name: string | null; bill_date: string; due_date: string; currency: string; total: Num; amount_paid: Num; balance_due: Num; aging_bucket: string };
export type AccountingInventoryOnHandRow = { company_id: string; product_id: string; sku: string | null; product_name: string; location_id: string; location_name: string | null; quantity_on_hand: Num; weighted_average_cost: Num | null };
type ViewDef<R> = { Row: R; Relationships: [] };

// Frontend-only types for checked-in migrations and contracts; these are not
// generated schema types, and the existing authenticated client remains unchanged.
export type AppDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Functions" | "Tables" | "Views"> & {
    Tables: Omit<Database["public"]["Tables"], "customers" | "products" | "invoices" | "invoice_lines" | "accounting_chart_of_accounts" | "accounting_settings" | "accounting_fiscal_years" | "accounting_periods" | "accounting_journal_entries" | "accounting_journal_lines" | "accounting_audit_log" | "crm_leads" | "crm_activities" | "crm_contacts" | "crm_pipelines" | "crm_pipeline_stages" | "crm_deals" | "crm_deal_stage_history" | "crm_saved_views" | "crm_saved_view_preferences" | "crm_pipeline_board_preferences" | "crm_pipeline_stage_requirements" | "crm_profile_permissions" | "crm_profile_assignments" | "crm_teams" | "crm_team_members" | "crm_custom_modules" | "crm_custom_fields" | "crm_layouts" | "crm_custom_records" | "crm_custom_field_permissions" | "crm_settings_audit" | "crm_account_profiles" | "crm_notes" | "crm_attachments" | "crm_user_preferences" | "crm_saved_reports" | "crm_in_app_notifications" | "crm_workflows" | "crm_workflow_runs" | "crm_assignment_rules" | "crm_scoring_rules" | "crm_approval_processes" | "crm_approval_requests" | "crm_import_jobs" | "crm_recycle_bin" | "crm_retention_policies" | "crm_webhooks" | "crm_webhook_deliveries" | "crm_api_tokens" | "crm_org_variables" | "crm_webforms" | "crm_channel_connections"> & {
      crm_profile_permissions: { Row: { profile: string; module_key: string; permission_key: string; scope: string }; Insert: never; Update: never; Relationships: [] };
      crm_profile_assignments: { Row: { id: string; company_id: string; user_id: string; profile: string; module_key: string; scope: string; assigned_by: string; created_at: string }; Insert: never; Update: never; Relationships: [] };
      crm_teams: { Row: { id: string; company_id: string; name: string; created_at: string }; Insert: { company_id: string; name: string }; Update: { name?: string }; Relationships: [] };
      crm_team_members: { Row: { company_id: string; team_id: string; user_id: string }; Insert: { company_id: string; team_id: string; user_id: string }; Update: never; Relationships: [] };
      crm_custom_modules: { Row: { id: string; company_id: string; module_key: string; label: string; singular_label: string | null; icon: string; position: number; is_hidden: boolean; description: string | null; created_by: string; created_at: string; updated_at: string }; Insert: { company_id: string; module_key: string; label: string; singular_label?: string | null; icon?: string; position?: number; description?: string | null; created_by?: string }; Update: { label?: string; singular_label?: string | null; icon?: string; position?: number; is_hidden?: boolean; description?: string | null }; Relationships: [] };
      crm_custom_fields: { Row: { id: string; company_id: string; module_key: string; field_key: string; label: string; field_type: string; is_required: boolean; is_archived: boolean; options: Json; position: number; created_by: string; created_at: string }; Insert: { company_id: string; module_key: string; field_key: string; label: string; field_type: string; is_required?: boolean; is_archived?: boolean; options?: Json; position?: number; created_by?: string }; Update: { label?: string; field_type?: string; is_required?: boolean; options?: Json; position?: number }; Relationships: [] };
      crm_layouts: { Row: { id: string; company_id: string; module_key: string; name: string; field_order: Json; updated_by: string; updated_at: string }; Insert: { company_id: string; module_key: string; name: string; field_order?: Json; updated_by?: string }; Update: { name?: string; field_order?: Json; updated_by?: string }; Relationships: [] };
      crm_custom_records: { Row: { id: string; company_id: string; module_key: string; values: Json; owner_id: string; created_by: string; created_at: string; updated_at: string }; Insert: never; Update: never; Relationships: [] };
      crm_custom_field_permissions: { Row: { company_id: string; module_key: string; field_key: string; profile: string; can_read: boolean; can_write: boolean; updated_by: string; updated_at: string }; Insert: { company_id: string; module_key: string; field_key: string; profile: string; can_read?: boolean; can_write?: boolean }; Update: { can_read?: boolean; can_write?: boolean }; Relationships: [] };
      crm_settings_audit: { Row: { id: number; company_id: string; actor_id: string | null; action: string; entity_type: string; entity_id: string; before_state: Json | null; after_state: Json | null; occurred_at: string }; Insert: never; Update: never; Relationships: [] };
      customers: Database["public"]["Tables"]["customers"] & {
        Row: Database["public"]["Tables"]["customers"]["Row"] & {
          notes: string | null;
        };
        Insert: Database["public"]["Tables"]["customers"]["Insert"] & {
          notes?: string | null;
        };
        Update: Database["public"]["Tables"]["customers"]["Update"] & {
          notes?: string | null;
        };
      };
      plan_prices: { Row: PlanPricesRow; Insert: never; Update: never; Relationships: [] };
      nrs_invoice_checks: {
        Row: NrsInvoiceCheckRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      nrs_payment_updates: {
        Row: NrsPaymentUpdateRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      products: Database["public"]["Tables"]["products"] & {
        Row: Database["public"]["Tables"]["products"]["Row"] & {
          description: string | null;
        };
        Insert: Database["public"]["Tables"]["products"]["Insert"] & {
          description?: string | null;
        };
        Update: Database["public"]["Tables"]["products"]["Update"] & {
          description?: string | null;
        };
      };
      invoices: Database["public"]["Tables"]["invoices"] & {
        Row: Database["public"]["Tables"]["invoices"]["Row"] & {
          discount_total: number;
          document_uuid: string | null;
          original_invoice_id: string | null;
          nrs_payment_status: NrsInvoicePaymentStatus;
          accounting_reconciliation_status: AccountingReconciliationStatus;
          payment_status: string;
          amount_paid: number;
          nrs_reopen_count: number;
        };
        Insert: Database["public"]["Tables"]["invoices"]["Insert"] & {
          discount_total?: number;
          document_uuid?: string | null;
          original_invoice_id?: string | null;
          nrs_payment_status?: NrsInvoicePaymentStatus;
          accounting_reconciliation_status?: AccountingReconciliationStatus;
          payment_status?: string;
          amount_paid?: number;
        };
        Update: Database["public"]["Tables"]["invoices"]["Update"] & {
          discount_total?: number;
          document_uuid?: string | null;
          original_invoice_id?: string | null;
          nrs_payment_status?: NrsInvoicePaymentStatus;
          accounting_reconciliation_status?: AccountingReconciliationStatus;
          payment_status?: string;
          amount_paid?: number;
        };
      };
      invoice_lines: Database["public"]["Tables"]["invoice_lines"] & {
        Row: Database["public"]["Tables"]["invoice_lines"]["Row"] & {
          line_uuid: string | null;
        };
        Insert: Database["public"]["Tables"]["invoice_lines"]["Insert"] & {
          line_uuid?: string | null;
        };
        Update: Database["public"]["Tables"]["invoice_lines"]["Update"] & {
          line_uuid?: string | null;
        };
      };
      accounting_chart_of_accounts: {
        Row: AccountingChartAccount;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      accounting_settings: { Row: AccountingSettings; Insert: never; Update: never; Relationships: [] };
      accounting_invoice_posting_queue: {
        Row: AccountingInvoicePostingQueueRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      invoice_payments: { Row: InvoicePaymentRow; Insert: never; Update: never; Relationships: [] };
      accounting_payment_posting_queue: { Row: AccountingPaymentPostingQueueRow; Insert: never; Update: never; Relationships: [] };
      accounting_fiscal_years: { Row: AccountingFiscalYear; Insert: never; Update: never; Relationships: [] };
      accounting_periods: { Row: AccountingPeriod; Insert: never; Update: never; Relationships: [] };
      accounting_journal_entries: { Row: AccountingJournalEntry; Insert: never; Update: never; Relationships: [] };
      accounting_journal_lines: { Row: AccountingJournalLine; Insert: never; Update: never; Relationships: [] };
      accounting_audit_log: { Row: AccountingAuditEntry; Insert: never; Update: never; Relationships: [] };
      crm_leads: {
        Row: CrmLead;
        Insert: Omit<CrmLead, "id" | "created_by" | "converted_customer_id" | "converted_contact_id" | "converted_at" | "created_at" | "updated_at"> & {
          id?: string; created_by?: string | null; converted_customer_id?: string | null; converted_contact_id?: string | null; converted_at?: string | null;
          created_at?: string; updated_at?: string;
        };
        Update: Partial<Omit<CrmLead, "id" | "company_id" | "created_by" | "converted_customer_id" | "converted_contact_id" | "converted_at" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_activities: {
        Row: CrmActivity;
        Insert: Omit<CrmActivity, "id" | "created_by" | "created_at" | "updated_at" | "assigned_user_id"> & {
          id?: string; created_by?: string | null; created_at?: string; updated_at?: string; assigned_user_id?: string | null;
        };
        Update: Partial<Omit<CrmActivity, "id" | "company_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_contacts: {
        Row: CrmContact;
        Insert: Omit<CrmContact, "id" | "created_by" | "created_at" | "updated_at" | "source_lead_id"> & {
          id?: string; created_by?: string | null; created_at?: string; updated_at?: string; source_lead_id?: string | null;
        };
        Update: Partial<Omit<CrmContact, "id" | "company_id" | "customer_id" | "source_lead_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_pipelines: {
        Row: CrmPipeline;
        Insert: Omit<CrmPipeline, "id" | "created_by" | "created_at" | "updated_at"> & { id?: string; created_by?: string | null; created_at?: string; updated_at?: string };
        Update: { name?: string; description?: string | null; is_active?: boolean };
        Relationships: [];
      };
      crm_pipeline_stages: {
        Row: CrmPipelineStage;
        Insert: Omit<CrmPipelineStage, "id" | "created_at" | "updated_at"> & { id?: string; created_at?: string; updated_at?: string };
        Update: { name?: string; probability?: number };
        Relationships: [];
      };
      crm_pipeline_board_preferences: {
        Row: CrmPipelineBoardPreference;
        Insert: Omit<CrmPipelineBoardPreference, "id" | "created_at" | "updated_at"> & { id?: string; created_at?: string; updated_at?: string };
        Update: Partial<Pick<CrmPipelineBoardPreference, "card_fields" | "updated_at">>;
        Relationships: [];
      };
      crm_pipeline_stage_requirements: {
        Row: CrmPipelineStageRequirement;
        Insert: Omit<CrmPipelineStageRequirement, "created_at" | "updated_at" | "created_by" | "updated_by"> & { created_by?: string | null; updated_by?: string | null; created_at?: string; updated_at?: string };
        Update: Partial<Pick<CrmPipelineStageRequirement, "required_fields" | "checklist_items" | "updated_by" | "updated_at">>;
        Relationships: [];
      };
      crm_deals: {
        Row: CrmDeal;
        Insert: Omit<CrmDeal, "id" | "created_by" | "created_at" | "updated_at"> & { id?: string; created_by?: string | null; created_at?: string; updated_at?: string };
        Update: Partial<Omit<CrmDeal, "id" | "company_id" | "pipeline_id" | "stage_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_deal_stage_history: {
        Row: CrmDealStageHistory;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      crm_saved_views: {
        Row: CrmSavedView;
        Insert: Omit<CrmSavedView, "id" | "created_at" | "updated_at"> & { id?: string; created_at?: string; updated_at?: string };
        Update: Partial<Omit<CrmSavedView, "id" | "company_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_saved_view_preferences: {
        Row: CrmSavedViewPreference;
        Insert: Omit<CrmSavedViewPreference, "created_at"> & { created_at?: string };
        Update: never;
        Relationships: [];
      };
      crm_account_profiles: {
        Row: CrmAccountProfile;
        Insert: Partial<Omit<CrmAccountProfile, "created_at" | "updated_at">> & { customer_id: string; company_id: string };
        Update: Partial<Omit<CrmAccountProfile, "customer_id" | "company_id" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_notes: {
        Row: CrmNote;
        Insert: Omit<CrmNote, "id" | "created_by" | "created_at" | "updated_at" | "is_pinned"> & { id?: string; created_by?: string; is_pinned?: boolean };
        Update: Partial<Pick<CrmNote, "title" | "body" | "is_pinned">>;
        Relationships: [];
      };
      crm_attachments: {
        Row: CrmAttachment;
        Insert: Omit<CrmAttachment, "id" | "uploaded_by" | "created_at"> & { id?: string; uploaded_by?: string };
        Update: Partial<Pick<CrmAttachment, "file_name">>;
        Relationships: [];
      };
      crm_user_preferences: {
        Row: CrmUserPreference;
        Insert: Partial<Omit<CrmUserPreference, "updated_at">> & { company_id: string; user_id: string };
        Update: Partial<Omit<CrmUserPreference, "company_id" | "user_id" | "updated_at">>;
        Relationships: [];
      };
      crm_saved_reports: {
        Row: CrmSavedReport;
        Insert: Omit<CrmSavedReport, "id" | "created_by" | "created_at" | "updated_at"> & { id?: string; created_by?: string };
        Update: Partial<Omit<CrmSavedReport, "id" | "company_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_in_app_notifications: {
        Row: CrmInAppNotification;
        Insert: never;
        Update: { is_read?: boolean };
        Relationships: [];
      };
      crm_workflows: {
        Row: CrmWorkflow;
        Insert: Partial<Omit<CrmWorkflow, "id" | "created_at" | "updated_at">> & { company_id: string; name: string; trigger_event: CrmWorkflow["trigger_event"]; created_by: string };
        Update: Partial<Omit<CrmWorkflow, "id" | "company_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_workflow_runs: {
        Row: CrmWorkflowRun;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      crm_assignment_rules: {
        Row: CrmAssignmentRule;
        Insert: Partial<Omit<CrmAssignmentRule, "id" | "created_at" | "updated_at">> & { company_id: string; name: string; module_key: CrmAssignmentRule["module_key"]; created_by: string };
        Update: Partial<Omit<CrmAssignmentRule, "id" | "company_id" | "created_by" | "created_at" | "updated_at">>;
        Relationships: [];
      };
      crm_scoring_rules: {
        Row: CrmScoringRule;
        Insert: Partial<Omit<CrmScoringRule, "id" | "created_at">> & { company_id: string; name: string; field_key: string; operator: CrmScoringRule["operator"]; score_delta: number; created_by: string };
        Update: Partial<Omit<CrmScoringRule, "id" | "company_id" | "created_by" | "created_at">>;
        Relationships: [];
      };
      crm_approval_processes: {
        Row: CrmApprovalProcess;
        Insert: Partial<Omit<CrmApprovalProcess, "id" | "created_at">> & { company_id: string; name: string; module_key: CrmApprovalProcess["module_key"]; created_by: string };
        Update: Partial<Omit<CrmApprovalProcess, "id" | "company_id" | "created_by" | "created_at">>;
        Relationships: [];
      };
      crm_approval_requests: {
        Row: CrmApprovalRequest;
        Insert: Partial<Pick<CrmApprovalRequest, "process_id" | "reason">> & { company_id: string; entity_type: CrmApprovalRequest["entity_type"]; entity_id: string; requested_by: string };
        Update: never;
        Relationships: [];
      };
      crm_import_jobs: {
        Row: CrmImportJob;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      crm_recycle_bin: {
        Row: CrmRecycleBinRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      crm_retention_policies: {
        Row: CrmRetentionPolicy;
        Insert: Pick<CrmRetentionPolicy, "company_id" | "module_key" | "retain_days" | "auto_archive">;
        Update: Partial<Pick<CrmRetentionPolicy, "retain_days" | "auto_archive">>;
        Relationships: [];
      };
      crm_webhooks: {
        Row: CrmWebhook;
        Insert: { company_id: string; name: string; target_url: string; event_types?: string[]; is_active?: boolean; created_by: string };
        Update: { name?: string; target_url?: string; event_types?: string[]; is_active?: boolean };
        Relationships: [];
      };
      crm_webhook_deliveries: {
        Row: CrmWebhookDelivery;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      crm_api_tokens: {
        Row: CrmApiToken;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      crm_org_variables: {
        Row: CrmOrgVariable;
        Insert: Omit<CrmOrgVariable, "id" | "updated_at" | "updated_by"> & { id?: string; updated_by?: string | null };
        Update: Partial<Pick<CrmOrgVariable, "var_value" | "description" | "updated_by">>;
        Relationships: [];
      };
      crm_webforms: {
        Row: CrmWebform;
        Insert: Partial<Omit<CrmWebform, "id" | "submissions_count" | "created_at">> & { company_id: string; name: string; created_by: string };
        Update: Partial<Omit<CrmWebform, "id" | "company_id" | "created_by" | "created_at">>;
        Relationships: [];
      };
      crm_channel_connections: {
        Row: CrmChannelConnection;
        Insert: Partial<Omit<CrmChannelConnection, "updated_at">> & { company_id: string; channel_key: CrmChannelConnection["channel_key"] };
        Update: Partial<Omit<CrmChannelConnection, "company_id" | "channel_key" | "updated_at">>;
        Relationships: [];
      };
    };
    Views: Database["public"]["Views"] & {
      accounting_trial_balance: ViewDef<AccountingTrialBalanceRow>;
      accounting_profit_and_loss: ViewDef<AccountingProfitAndLossRow>;
      accounting_balance_sheet: ViewDef<AccountingBalanceSheetRow>;
      accounting_general_ledger: ViewDef<AccountingGeneralLedgerRow>;
      accounting_receivables_aging: ViewDef<AccountingReceivablesAgingRow>;
      accounting_payables_aging: ViewDef<AccountingPayablesAgingRow>;
      accounting_inventory_on_hand: ViewDef<AccountingInventoryOnHandRow>;
      crm_deal_pipeline_metrics: ViewDef<CrmDealPipelineMetric>;
      crm_leads_search: ViewDef<CrmLeadSearchRow>;
      crm_contacts_search: ViewDef<CrmContactSearchRow>;
      crm_activities_search: ViewDef<CrmActivitySearchRow>;
      crm_deals_search: ViewDef<CrmDealSearchRow>;
      crm_leads_search_custom: ViewDef<CrmLeadSearchRow & { cf: Json | null }>;
      crm_contacts_search_custom: ViewDef<CrmContactSearchRow & { cf: Json | null }>;
      crm_deals_search_custom: ViewDef<CrmDealSearchRow & { cf: Json | null }>;
      crm_accounts_search: ViewDef<CrmAccountSearchRow>;
      crm_deal_timeline: ViewDef<CrmDealTimelineRow>;
      crm_deal_stage_ageing: ViewDef<CrmDealStageAgeingRow>;
      crm_deal_stage_ageing_metrics: ViewDef<CrmDealStageAgeingMetric>;
    };
    Functions: Database["public"]["Functions"] & {
      crm_has_permission: { Args: { _company_id: string; _permission: string; _record_user_id?: string | null }; Returns: boolean };
      crm_assign_profile: { Args: { _company_id: string; _user_id: string; _profile: string; _scope: string; _module_key?: string }; Returns: string };
      crm_revoke_profile: { Args: { _company_id: string; _user_id: string; _profile: string; _module_key?: string }; Returns: boolean };
      crm_assign_profile_bundle: { Args: { _company_id: string; _user_id: string; _profile: string }; Returns: number };
      crm_revoke_profile_bundle: { Args: { _company_id: string; _user_id: string; _profile: string }; Returns: number };
      crm_delete_custom_field: { Args: { _company_id: string; _module_key: string; _field_key: string }; Returns: boolean };
      crm_list_members: { Args: { _company_id: string }; Returns: { user_id: string; display_name: string | null; company_role: string | null; crm_profiles: string[] }[] };
      crm_list_custom_fields: { Args: { _company_id: string; _module_key: string; _owner_id?: string | null }; Returns: { id: string; field_key: string; label: string; field_type: string; is_required: boolean; options: Json; position: number; can_read: boolean; can_write: boolean }[] };
      crm_list_custom_layouts: { Args: { _company_id: string; _module_key: string; _owner_id?: string | null }; Returns: { id: string; name: string; field_order: Json; updated_at: string }[] };
      crm_list_custom_records: { Args: { _company_id: string; _module_key: string }; Returns: { id: string; values: Json; created_at: string; updated_at: string }[] };
      crm_save_custom_record: { Args: { _company_id: string; _module_key: string; _record_id: string | null; _values: Json }; Returns: string };
      crm_query_custom_records: { Args: { _company_id: string; _module_key: string; _search?: string | null; _filters?: Json | null; _sort_field?: string; _sort_desc?: boolean; _limit?: number; _offset?: number; _record_id?: string | null; _count_by?: string | null }; Returns: Json };
      crm_list_custom_record_owners: { Args: { _company_id: string; _module_key: string }; Returns: { user_id: string; display_name: string | null }[] };
      crm_assign_custom_records: { Args: { _company_id: string; _module_key: string; _record_ids: string[]; _owner_id: string }; Returns: number };
      crm_delete_custom_records: { Args: { _company_id: string; _module_key: string; _record_ids: string[] }; Returns: number };
      crm_delete_records: { Args: { _company_id: string; _module_key: string; _record_ids: string[] }; Returns: number };
      crm_find_duplicate_records: { Args: { _company_id: string; _module_key: string }; Returns: Json };
      crm_merge_records: { Args: { _company_id: string; _module_key: string; _keep_id: string; _merge_ids: string[]; _choices?: Json }; Returns: number };
      crm_list_assignment_targets: { Args: { _company_id: string; _permission: string; _current_owner?: string | null }; Returns: { user_id: string; display_name: string | null }[] };
      crm_list_record_fields: { Args: { _company_id: string; _module_key: string }; Returns: { id: string; field_key: string; label: string; field_type: string; is_required: boolean; options: Json; position: number; can_write: boolean }[] };
      crm_get_record_custom_values: { Args: { _company_id: string; _module_key: string; _record_ids: string[] }; Returns: { record_id: string; values: Json }[] };
      crm_save_record_custom_values: { Args: { _company_id: string; _module_key: string; _record_id: string; _values: Json }; Returns: Json };
      crm_restore_custom_field: { Args: { _company_id: string; _module_key: string; _field_key: string }; Returns: boolean };
      crm_convert_lead: {
        Args: { p_lead_id: string; p_existing_customer_id?: string | null };
        Returns: Json;
      };
      crm_create_pipeline: {
        Args: { p_company_id: string; p_name: string };
        Returns: string;
      };
      crm_set_default_pipeline: {
        Args: { p_pipeline_id: string };
        Returns: undefined;
      };
      crm_reorder_pipeline_stages: {
        Args: { p_pipeline_id: string; p_stage_ids: string[] };
        Returns: undefined;
      };
      crm_move_deal_stage: {
        Args: { p_deal_id: string; p_stage_id: string; p_change_reason?: string | null; p_completed_checklist_keys?: string[] };
        Returns: Json;
      };
      crm_bulk_update_leads: {
        Args: { p_lead_ids: string[]; p_status: string | null; p_update_assignee: boolean; p_assigned_user_id: string | null };
        Returns: number;
      };
      crm_bulk_assign_deals: {
        Args: { p_deal_ids: string[]; p_owner_id: string };
        Returns: number;
      };
      crm_bulk_move_deals_stage: {
        Args: { p_deal_ids: string[]; p_stage_id: string };
        Returns: number;
      };
      crm_can_manage_shared_views: {
        Args: { _company_id: string };
        Returns: boolean;
      };
      crm_bulk_update_contacts: {
        Args: { p_contact_ids: string[]; p_is_active: boolean | null; p_update_assignee: boolean; p_assigned_user_id: string | null };
        Returns: number;
      };
      crm_bulk_update_activities: {
        Args: { p_activity_ids: string[]; p_mark_complete: boolean | null; p_update_assignee: boolean; p_assigned_user_id: string | null; p_due_at?: string | null };
        Returns: number;
      };
      crm_global_search: {
        Args: { _company_id: string; _query: string; _limit?: number };
        Returns: CrmGlobalSearchResult[];
      };
      crm_get_module_facet_counts: {
        Args: { _company_id: string; _module_key: string };
        Returns: CrmFacetCountsResult;
      };
      crm_dashboard_summary: {
        Args: { _company_id: string; _from?: string | null; _to?: string | null; _owner_id?: string | null };
        Returns: CrmDashboardSummaryResult;
      };
      crm_analytics_report: {
        Args: { _company_id: string; _report_type?: string; _from?: string | null; _to?: string | null; _pipeline_id?: string | null; _owner_id?: string | null };
        Returns: CrmAnalyticsReportResult;
      };
      crm_decide_approval_request: {
        Args: { _request_id: string; _decision: "approved" | "rejected"; _note?: string | null };
        Returns: undefined;
      };
      crm_create_api_token: {
        Args: { _company_id: string; _name: string; _scopes?: string[]; _expires_at?: string | null };
        Returns: Array<{ id: string; token_prefix: string; raw_token: string }>;
      };
      crm_rotate_webhook_secret: {
        Args: { _webhook_id: string };
        Returns: string;
      };
      crm_restore_recycle_bin_item: {
        Args: { _item_id: string };
        Returns: string;
      };
      crm_import_records: {
        Args: { _company_id: string; _module_key: string; _file_name: string; _rows: Json };
        Returns: Json;
      };
      crm_revoke_api_token: {
        Args: { _company_id: string; _token_id: string };
        Returns: undefined;
      };
      company_plan_state: { Args: { p_company_id: string }; Returns: Json };
      company_start_pro_trial: { Args: { p_company_id: string }; Returns: undefined };
      owner_me: { Args: never; Returns: Json };
      owner_companies: { Args: never; Returns: Json };
      owner_company: { Args: { p_company_id: string }; Returns: Json };
      owner_money: { Args: never; Returns: Json };
      owner_prices: { Args: never; Returns: Json };
      owner_admins: { Args: never; Returns: Json };
      owner_phone_requests: { Args: never; Returns: Json };
      owner_add_admin: { Args: { p_email: string; p_name: string }; Returns: undefined };
      owner_remove_admin: { Args: { p_id: string }; Returns: undefined };
      owner_set_company_plan: { Args: { p_company_id: string; p_plan: "basic" | "pro" | "trial"; p_renews_on?: string | null }; Returns: undefined };
      owner_record_plan_payment: {
        Args: { p_id: string; p_company_id: string; p_plan: "basic" | "pro"; p_amount: number; p_paid_on: string; p_covers_until: string; p_note?: string | null; p_term?: "month" | "year" | "first" | null };
        Returns: undefined;
      };
      owner_save_plan_prices: {
        Args: { p_basic_setup: number; p_basic_year: number; p_pro_month: number; p_pro_year: number; p_shown: boolean };
        Returns: undefined;
      };
      update_invoice_atomic: {
        Args: { p_invoice_id: string; p_company_id: string; p_header: Json; p_lines: Json };
        Returns: Json;
      };
      nrs_reopen_rejected_invoice: {
        Args: { p_company_id: string; p_invoice_id: string };
        Returns: Json;
      };
      accounting_process_invoice: {
        Args: { p_company_id: string; p_invoice_id: string };
        Returns: string;
      };
      invoice_record_payment: {
        Args: {
          p_company_id: string; p_invoice_id: string; p_request_id: string; p_amount: number;
          p_payment_date: string; p_method: string; p_reference?: string | null; p_notes?: string | null;
        };
        Returns: Json;
      };
      invoice_reverse_payment: {
        Args: { p_company_id: string; p_payment_id: string; p_reversal_date: string; p_reason: string };
        Returns: Json;
      };
      accounting_set_enabled: { Args: { p_company_id: string; p_enabled: boolean }; Returns: undefined };
      accounting_retry_payment_posting: { Args: { p_company_id: string; p_payment_id: string }; Returns: undefined };
      accounting_enqueue_historical_signed_invoices: { Args: { p_company_id: string }; Returns: number };
      accounting_retry_invoice_posting: {
        Args: { p_company_id: string; p_invoice_id: string };
        Returns: Json;
      };
      accounting_create_account: {
        Args: {
          p_company_id: string;
          p_account_code: string;
          p_account_name: string;
          p_account_type: string;
          p_normal_balance: string;
          p_account_subtype?: string | null;
          p_parent_account_id?: string | null;
          p_is_control_account?: boolean;
          p_allow_manual_posting?: boolean;
          p_description?: string | null;
        };
        Returns: string;
      };
      accounting_update_account: {
        Args: {
          p_company_id: string;
          p_account_id: string;
          p_account_name: string;
          p_account_subtype?: string | null;
          p_parent_account_id?: string | null;
          p_is_control_account?: boolean;
          p_allow_manual_posting?: boolean;
          p_description?: string | null;
          p_is_active?: boolean;
        };
        Returns: undefined;
      };
      accounting_update_settings: {
        Args: {
          p_company_id: string;
          p_base_currency?: string;
          p_decimal_places?: number;
          p_require_separate_approver?: boolean;
        };
        Returns: unknown;
      };
      accounting_create_fiscal_year: {
        Args: { p_company_id: string; p_name: string; p_starts_on: string; p_ends_on: string };
        Returns: unknown;
      };
      accounting_close_fiscal_year: {
        Args: { p_company_id: string; p_fiscal_year_id: string };
        Returns: unknown;
      };
      accounting_create_period: {
        Args: { p_company_id: string; p_fiscal_year_id: string; p_name: string; p_starts_on: string; p_ends_on: string };
        Returns: unknown;
      };
      accounting_set_period_status: {
        Args: { p_company_id: string; p_period_id: string; p_status: string };
        Returns: unknown;
      };
      accounting_create_journal: {
        Args: {
          p_company_id: string;
          p_journal_date: string;
          p_period_id: string;
          p_description: string;
          p_lines: Json;
          p_reference?: string;
          p_currency?: string;
        };
        Returns: unknown;
      };
      accounting_update_draft_journal: {
        Args: {
          p_company_id: string;
          p_journal_id: string;
          p_journal_date: string;
          p_period_id: string;
          p_description: string;
          p_lines: Json;
          p_reference?: string;
        };
        Returns: unknown;
      };
      accounting_submit_journal: {
        Args: { p_company_id: string; p_journal_id: string };
        Returns: unknown;
      };
      accounting_approve_journal: {
        Args: { p_company_id: string; p_journal_id: string };
        Returns: unknown;
      };
      accounting_reject_journal: {
        Args: { p_company_id: string; p_journal_id: string; p_reason: string };
        Returns: unknown;
      };
      accounting_post_journal: {
        Args: { p_company_id: string; p_journal_id: string };
        Returns: unknown;
      };
      accounting_reverse_journal: {
        Args: {
          p_company_id: string;
          p_journal_id: string;
          p_reversal_date: string;
          p_period_id: string;
          p_reason: string;
        };
        Returns: unknown;
      };
    };
  };
};
