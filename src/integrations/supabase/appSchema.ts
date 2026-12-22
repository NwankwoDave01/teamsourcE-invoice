import type { Database, Json } from "./types";

export type AccountingAccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type AccountingNormalBalance = "debit" | "credit";
export type AccountingPeriodStatus = "open" | "closed" | "locked";
export type AccountingFiscalYearStatus = "open" | "closed";
export type AccountingJournalStatus = "draft" | "submitted" | "approved" | "rejected" | "posted" | "reversed";
export type NrsInvoicePaymentStatus = "PENDING" | "PAID" | "REJECTED";
export type AccountingReconciliationStatus = "not_required" | "required" | "reconciled";
export type AccountingInvoicePostingQueueRow = {
  id: string;
  company_id: string;
  invoice_id: string;
  status: "queued" | "processing" | "posted" | "failed" | "dead_letter";
  attempts: number;
  journal_id: string | null;
  last_error: string | null;
  queued_at: string;
  processed_at: string | null;
  updated_at: string;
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
  entry_number?: string | null;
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
    Tables: Omit<Database["public"]["Tables"], "customers" | "products" | "invoices" | "invoice_lines" | "accounting_chart_of_accounts" | "accounting_settings" | "accounting_fiscal_years" | "accounting_periods" | "accounting_journal_entries" | "accounting_journal_lines" | "accounting_audit_log" | "crm_leads" | "crm_activities" | "crm_contacts" | "crm_pipelines" | "crm_pipeline_stages" | "crm_deals" | "crm_deal_stage_history" | "crm_saved_views" | "crm_saved_view_preferences" | "crm_pipeline_board_preferences" | "crm_pipeline_stage_requirements" | "crm_profile_permissions" | "crm_profile_assignments" | "crm_teams" | "crm_team_members" | "crm_custom_modules" | "crm_custom_fields" | "crm_layouts" | "crm_custom_records" | "crm_custom_field_permissions" | "crm_settings_audit"> & {
      crm_profile_permissions: { Row: { profile: string; module_key: string; permission_key: string; scope: string }; Insert: never; Update: never; Relationships: [] };
      crm_profile_assignments: { Row: { id: string; company_id: string; user_id: string; profile: string; module_key: string; scope: string; assigned_by: string; created_at: string }; Insert: never; Update: never; Relationships: [] };
      crm_teams: { Row: { id: string; company_id: string; name: string; created_at: string }; Insert: { company_id: string; name: string }; Update: { name?: string }; Relationships: [] };
      crm_team_members: { Row: { company_id: string; team_id: string; user_id: string }; Insert: { company_id: string; team_id: string; user_id: string }; Update: never; Relationships: [] };
      crm_custom_modules: { Row: { id: string; company_id: string; module_key: string; label: string; description: string | null; created_by: string; created_at: string; updated_at: string }; Insert: { company_id: string; module_key: string; label: string; description?: string | null; created_by?: string }; Update: { label?: string; description?: string | null }; Relationships: [] };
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
      crm_list_assignment_targets: { Args: { _company_id: string; _permission: string; _current_owner?: string | null }; Returns: { user_id: string; display_name: string | null }[] };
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
      update_invoice_atomic: {
        Args: { p_invoice_id: string; p_company_id: string; p_header: Json; p_lines: Json };
        Returns: Json;
      };
      accounting_process_invoice: {
        Args: { p_company_id: string; p_invoice_id: string };
        Returns: string;
      };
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
