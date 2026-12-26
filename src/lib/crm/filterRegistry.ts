import type { CrmModuleKey } from "@/integrations/supabase/appSchema";
import { CRM_FIELD_MODULES, customColumnKey, isCustomColumnKey, type CrmRecordField } from "./customFields";
import {
  createEmptyFilterConfig,
  type CrmFieldDefinition,
  type CrmFilterGroup,
  type CrmModuleDefinition,
  type CrmSortConfig,
} from "./filterEngine";

export const CRM_MODULE_REGISTRY: Record<CrmModuleKey, CrmModuleDefinition> = {
  leads: {
    moduleKey: "leads",
    label: "Leads",
    searchColumns: ["full_name", "business_name", "email", "phone", "tin", "source"],
    defaultSort: { field: "created_at", direction: "desc" },
    fields: [
      { key: "full_name", column: "full_name", label: "Name", type: "text", nullable: false, sortable: true },
      { key: "business_name", column: "business_name", label: "Business name", type: "text", nullable: true, sortable: true },
      { key: "email", column: "email", label: "Email", type: "text", nullable: true, sortable: true },
      { key: "phone", column: "phone", label: "Phone", type: "text", nullable: true, sortable: true },
      { key: "tin", column: "tin", label: "TIN", type: "text", nullable: true, sortable: true },
      { key: "source", column: "source", label: "Source", type: "text", nullable: false, sortable: true },
      {
        key: "status",
        column: "status",
        label: "Status",
        type: "select",
        nullable: false,
        sortable: true,
        optionsSource: "static",
        options: [
          { value: "New", label: "New" },
          { value: "Contacted", label: "Contacted" },
          { value: "Qualified", label: "Qualified" },
          { value: "Unqualified", label: "Unqualified" },
          { value: "Converted", label: "Converted" },
        ],
      },
      { key: "assigned_user_id", column: "assigned_user_id", label: "Assigned user", type: "select", nullable: true, sortable: false, optionsSource: "users" },
      { key: "follow_up_at", column: "follow_up_at", label: "Follow-up date", type: "date", nullable: true, isTimestamp: true, supportsOverdue: true, sortable: true },
      { key: "created_at", column: "created_at", label: "Created date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "updated_at", column: "updated_at", label: "Modified date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "related_activity_count", column: "related_activity_count", label: "Total activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "open_activity_count", column: "open_activity_count", label: "Open activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "overdue_activity_count", column: "overdue_activity_count", label: "Overdue activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "has_open_activity", column: "has_open_activity", label: "Has open activity", type: "boolean", nullable: false, sortable: false, group: "Related activities" },
      { key: "has_overdue_activity", column: "has_overdue_activity", label: "Has overdue activity", type: "boolean", nullable: false, sortable: false, group: "Related activities" },
      { key: "next_activity_due_at", column: "next_activity_due_at", label: "Next activity due", type: "date", nullable: true, isTimestamp: true, sortable: false, group: "Related activities" },
      { key: "last_activity_at", column: "last_activity_at", label: "Last activity date", type: "date", nullable: true, isTimestamp: true, sortable: false, group: "Related activities" },
      { key: "last_activity_type", column: "last_activity_type", label: "Last activity type", type: "select", nullable: true, sortable: false, optionsSource: "static", group: "Related activities", options: [{ value: "Call", label: "Call" }, { value: "Email", label: "Email" }, { value: "Meeting", label: "Meeting" }, { value: "Note", label: "Note" }, { value: "Task", label: "Task" }] },
    ],
    columns: [
      { key: "full_name", label: "Lead", locked: true, defaultVisible: true },
      { key: "business_name", label: "Business", defaultVisible: true },
      { key: "contact", label: "Contact", defaultVisible: true },
      { key: "source", label: "Source", defaultVisible: true },
      { key: "assigned_user_id", label: "Owner", defaultVisible: true },
      { key: "status", label: "Status", defaultVisible: true },
      { key: "follow_up_at", label: "Follow-up", defaultVisible: false },
      { key: "created_at", label: "Created", defaultVisible: false },
    ],
    standardViews: [
      {
        id: "std:leads:all",
        name: "All Records",
        description: "Every lead accessible in this company",
        buildFilters: () => createEmptyFilterConfig(),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:leads:mine",
        name: "My Records",
        description: "Leads assigned to you",
        buildFilters: (userId) =>
          userId
            ? { version: 1, match: "all", conditions: [{ id: "std-mine", field: "assigned_user_id", operator: "is", value: userId }] }
            : createEmptyFilterConfig(),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:leads:recent",
        name: "Recently Created",
        description: "Leads created this month",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-recent", field: "created_at", operator: "this_month" }],
        }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:leads:modified",
        name: "Recently Modified",
        description: "Leads updated this week",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-mod", field: "updated_at", operator: "this_week" }],
        }),
        sort: { field: "updated_at", direction: "desc" },
      },
      {
        id: "std:leads:new",
        name: "New Leads",
        description: "Leads that have not yet been contacted",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-lead-new", field: "status", operator: "is", value: "New" }] }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:leads:overdue-follow-ups",
        name: "Overdue Follow-ups",
        description: "Leads with a follow-up date that has passed",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-lead-overdue-follow-up", field: "follow_up_at", operator: "is_overdue" }] }),
        sort: { field: "follow_up_at", direction: "asc" },
      },
      {
        id: "std:leads:no-activity",
        name: "No Logged Activity",
        description: "Leads without any visible related activity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-lead-no-activity", field: "related_activity_count", operator: "equals", value: 0 }] }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:leads:overdue-activity",
        name: "Overdue Activities",
        description: "Leads with an overdue open activity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-lead-overdue-activity", field: "overdue_activity_count", operator: "gt", value: 0 }] }),
        sort: { field: "created_at", direction: "desc" },
      },
    ],
  },

  contacts: {
    moduleKey: "contacts",
    label: "Contacts",
    searchColumns: ["full_name", "job_title", "department", "email", "phone", "account_name", "account_city", "account_state", "account_tin", "account_rc_number", "account_status", "account_buyer_type", "account_lga", "account_country_code"],
    defaultSort: { field: "full_name", direction: "asc" },
    fields: [
      { key: "full_name", column: "full_name", label: "Full name", type: "text", nullable: false, sortable: true },
      { key: "job_title", column: "job_title", label: "Job title", type: "text", nullable: true, sortable: true },
      { key: "department", column: "department", label: "Department", type: "text", nullable: true, sortable: true },
      { key: "email", column: "email", label: "Email", type: "text", nullable: true, sortable: true },
      { key: "phone", column: "phone", label: "Phone", type: "text", nullable: true, sortable: true },
      { key: "customer_id", column: "customer_id", label: "Account / Customer", type: "select", nullable: false, sortable: false, optionsSource: "customers", group: "Related account" },
      { key: "account_name", column: "account_name", label: "Account name", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_city", column: "account_city", label: "Account city", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_state", column: "account_state", label: "Account state", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_tin", column: "account_tin", label: "Account TIN", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_rc_number", column: "account_rc_number", label: "Account RC number", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_status", column: "account_status", label: "Account status", type: "select", nullable: true, sortable: true, optionsSource: "static", group: "Related account", options: [{ value: "Active", label: "Active" }, { value: "Invited", label: "Invited" }, { value: "Disabled", label: "Disabled" }] },
      { key: "account_buyer_type", column: "account_buyer_type", label: "Account buyer type", type: "select", nullable: true, sortable: true, optionsSource: "static", group: "Related account", options: [{ value: "business", label: "Business" }, { value: "individual", label: "Individual" }, { value: "government", label: "Government" }, { value: "foreign", label: "Foreign" }] },
      { key: "account_lga", column: "account_lga", label: "Account LGA", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_country_code", column: "account_country_code", label: "Account country code", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "assigned_user_id", column: "assigned_user_id", label: "Assigned user", type: "select", nullable: true, sortable: false, optionsSource: "users" },
      { key: "is_primary", column: "is_primary", label: "Primary contact", type: "boolean", nullable: false, sortable: true },
      { key: "is_active", column: "is_active", label: "Active status", type: "boolean", nullable: false, sortable: true },
      { key: "created_at", column: "created_at", label: "Created date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "updated_at", column: "updated_at", label: "Modified date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "related_activity_count", column: "related_activity_count", label: "Total activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "open_activity_count", column: "open_activity_count", label: "Open activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "overdue_activity_count", column: "overdue_activity_count", label: "Overdue activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "has_open_activity", column: "has_open_activity", label: "Has open activity", type: "boolean", nullable: false, sortable: false, group: "Related activities" },
      { key: "has_overdue_activity", column: "has_overdue_activity", label: "Has overdue activity", type: "boolean", nullable: false, sortable: false, group: "Related activities" },
      { key: "next_activity_due_at", column: "next_activity_due_at", label: "Next activity due", type: "date", nullable: true, isTimestamp: true, sortable: false, group: "Related activities" },
      { key: "last_activity_at", column: "last_activity_at", label: "Last activity date", type: "date", nullable: true, isTimestamp: true, sortable: false, group: "Related activities" },
      { key: "last_activity_type", column: "last_activity_type", label: "Last activity type", type: "select", nullable: true, sortable: false, optionsSource: "static", group: "Related activities", options: [{ value: "Call", label: "Call" }, { value: "Email", label: "Email" }, { value: "Meeting", label: "Meeting" }, { value: "Note", label: "Note" }, { value: "Task", label: "Task" }] },
    ],
    columns: [
      { key: "full_name", label: "Contact", locked: true, defaultVisible: true },
      { key: "customer_id", label: "Account", defaultVisible: true },
      { key: "job_title", label: "Role / Department", defaultVisible: true },
      { key: "contact_info", label: "Email & Phone", defaultVisible: true },
      { key: "assigned_user_id", label: "Owner", defaultVisible: true },
      { key: "is_active", label: "Status", defaultVisible: true },
      { key: "created_at", label: "Created", defaultVisible: false },
    ],
    standardViews: [
      {
        id: "std:contacts:all",
        name: "All Records",
        description: "Every contact in this company",
        buildFilters: () => createEmptyFilterConfig(),
        sort: { field: "full_name", direction: "asc" },
      },
      {
        id: "std:contacts:mine",
        name: "My Records",
        description: "Contacts assigned to you",
        buildFilters: (userId) =>
          userId
            ? { version: 1, match: "all", conditions: [{ id: "std-mine", field: "assigned_user_id", operator: "is", value: userId }] }
            : createEmptyFilterConfig(),
        sort: { field: "full_name", direction: "asc" },
      },
      {
        id: "std:contacts:recent",
        name: "Recently Created",
        description: "Contacts created this month",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-recent", field: "created_at", operator: "this_month" }],
        }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:contacts:modified",
        name: "Recently Modified",
        description: "Contacts updated this week",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-mod", field: "updated_at", operator: "this_week" }],
        }),
        sort: { field: "updated_at", direction: "desc" },
      },
      {
        id: "std:contacts:primary",
        name: "Primary Contacts",
        description: "Primary contacts across accessible accounts",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-contact-primary", field: "is_primary", operator: "is_true" }] }),
        sort: { field: "full_name", direction: "asc" },
      },
      {
        id: "std:contacts:no-activity",
        name: "No Logged Activity",
        description: "Contacts without any visible related activity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-contact-no-activity", field: "related_activity_count", operator: "equals", value: 0 }] }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:contacts:overdue-activity",
        name: "Overdue Activities",
        description: "Contacts with an overdue open activity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-contact-overdue-activity", field: "overdue_activity_count", operator: "gt", value: 0 }] }),
        sort: { field: "created_at", direction: "desc" },
      },
    ],
  },

  deals: {
    moduleKey: "deals",
    label: "Deals",
    searchColumns: ["title", "description", "currency", "account_name", "account_city", "account_state", "account_tin", "account_rc_number", "account_status", "account_buyer_type", "account_lga", "account_country_code", "contact_name", "contact_email", "contact_job_title", "contact_department"],
    defaultSort: { field: "expected_close_date", direction: "asc" },
    fields: [
      { key: "title", column: "title", label: "Deal title", type: "text", nullable: false, sortable: true },
      { key: "description", column: "description", label: "Description", type: "text", nullable: true, sortable: false },
      { key: "amount", column: "amount", label: "Amount", type: "number", nullable: false, sortable: true },
      {
        key: "currency",
        column: "currency",
        label: "Currency",
        type: "select",
        nullable: false,
        sortable: true,
        optionsSource: "static",
        options: [
          { value: "NGN", label: "NGN" },
          { value: "USD", label: "USD" },
          { value: "GBP", label: "GBP" },
          { value: "EUR", label: "EUR" },
        ],
      },
      { key: "pipeline_id", column: "pipeline_id", label: "Pipeline", type: "select", nullable: false, sortable: false, optionsSource: "pipelines" },
      { key: "stage_id", column: "stage_id", label: "Stage", type: "select", nullable: false, sortable: false, optionsSource: "stages" },
      { key: "account_id", column: "account_id", label: "Account / Customer", type: "select", nullable: false, sortable: false, optionsSource: "customers", group: "Related account" },
      { key: "account_name", column: "account_name", label: "Account name", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_city", column: "account_city", label: "Account city", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_state", column: "account_state", label: "Account state", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_tin", column: "account_tin", label: "Account TIN", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_rc_number", column: "account_rc_number", label: "Account RC number", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_status", column: "account_status", label: "Account status", type: "select", nullable: true, sortable: true, optionsSource: "static", group: "Related account", options: [{ value: "Active", label: "Active" }, { value: "Invited", label: "Invited" }, { value: "Disabled", label: "Disabled" }] },
      { key: "account_buyer_type", column: "account_buyer_type", label: "Account buyer type", type: "select", nullable: true, sortable: true, optionsSource: "static", group: "Related account", options: [{ value: "business", label: "Business" }, { value: "individual", label: "Individual" }, { value: "government", label: "Government" }, { value: "foreign", label: "Foreign" }] },
      { key: "account_lga", column: "account_lga", label: "Account LGA", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "account_country_code", column: "account_country_code", label: "Account country code", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "contact_id", column: "contact_id", label: "Contact", type: "select", nullable: true, sortable: false, optionsSource: "contacts", group: "Related contact" },
      { key: "contact_name", column: "contact_name", label: "Contact name", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "contact_email", column: "contact_email", label: "Contact email", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "contact_job_title", column: "contact_job_title", label: "Contact job title", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "contact_department", column: "contact_department", label: "Contact department", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "owner_id", column: "owner_id", label: "Owner", type: "select", nullable: false, sortable: false, optionsSource: "users" },
      { key: "expected_close_date", column: "expected_close_date", label: "Expected close date", type: "date", nullable: true, isTimestamp: false, supportsOverdue: true, sortable: true },
      { key: "created_at", column: "created_at", label: "Created date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "updated_at", column: "updated_at", label: "Modified date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "related_activity_count", column: "related_activity_count", label: "Total activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "open_activity_count", column: "open_activity_count", label: "Open activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "overdue_activity_count", column: "overdue_activity_count", label: "Overdue activities", type: "number", nullable: false, sortable: false, group: "Related activities" },
      { key: "has_open_activity", column: "has_open_activity", label: "Has open activity", type: "boolean", nullable: false, sortable: false, group: "Related activities" },
      { key: "has_overdue_activity", column: "has_overdue_activity", label: "Has overdue activity", type: "boolean", nullable: false, sortable: false, group: "Related activities" },
      { key: "next_activity_due_at", column: "next_activity_due_at", label: "Next activity due", type: "date", nullable: true, isTimestamp: true, sortable: false, group: "Related activities" },
      { key: "last_activity_at", column: "last_activity_at", label: "Last activity date", type: "date", nullable: true, isTimestamp: true, sortable: false, group: "Related activities" },
      { key: "last_activity_type", column: "last_activity_type", label: "Last activity type", type: "select", nullable: true, sortable: false, optionsSource: "static", group: "Related activities", options: [{ value: "Call", label: "Call" }, { value: "Email", label: "Email" }, { value: "Meeting", label: "Meeting" }, { value: "Note", label: "Note" }, { value: "Task", label: "Task" }] },
    ],
    columns: [
      { key: "title", label: "Deal", locked: true, defaultVisible: true },
      { key: "account_id", label: "Account", defaultVisible: true },
      { key: "stage_id", label: "Stage", defaultVisible: true },
      { key: "amount", label: "Amount", defaultVisible: true },
      { key: "expected_close_date", label: "Expected close", defaultVisible: true },
      { key: "owner_id", label: "Owner", defaultVisible: true },
      { key: "created_at", label: "Created", defaultVisible: false },
    ],
    standardViews: [
      {
        id: "std:deals:all",
        name: "All Records",
        description: "Every deal in this company",
        buildFilters: () => createEmptyFilterConfig(),
        sort: { field: "expected_close_date", direction: "asc" },
      },
      {
        id: "std:deals:mine",
        name: "My Records",
        description: "Deals owned by you",
        buildFilters: (userId) =>
          userId
            ? { version: 1, match: "all", conditions: [{ id: "std-mine", field: "owner_id", operator: "is", value: userId }] }
            : createEmptyFilterConfig(),
        sort: { field: "expected_close_date", direction: "asc" },
      },
      {
        id: "std:deals:recent",
        name: "Recently Created",
        description: "Deals created this month",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-recent", field: "created_at", operator: "this_month" }],
        }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:deals:modified",
        name: "Recently Modified",
        description: "Deals updated this week",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-mod", field: "updated_at", operator: "this_week" }],
        }),
        sort: { field: "updated_at", direction: "desc" },
      },
      {
        id: "std:deals:no-activity",
        name: "Deals Without Activity",
        description: "Deals with no visible activity linked to the opportunity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-deal-no-activity", field: "related_activity_count", operator: "equals", value: 0 }] }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:deals:overdue-activity",
        name: "Overdue Activities",
        description: "Deals with at least one overdue open activity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-deal-overdue-activity", field: "overdue_activity_count", operator: "gt", value: 0 }] }),
        sort: { field: "expected_close_date", direction: "asc" },
      },
      {
        id: "std:deals:open-activity",
        name: "Open Activities",
        description: "Deals with an outstanding related activity",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-deal-open-activity", field: "open_activity_count", operator: "gt", value: 0 }] }),
        sort: { field: "expected_close_date", direction: "asc" },
      },
    ],
  },

  activities: {
    moduleKey: "activities",
    label: "Activities",
    searchColumns: ["subject", "details", "lead_business_name", "lead_name", "lead_email", "contact_name", "contact_email", "contact_job_title", "customer_name", "customer_city", "customer_state", "customer_tin", "customer_rc_number", "customer_status", "customer_buyer_type", "customer_lga", "customer_country_code", "deal_title"],
    defaultSort: { field: "created_at", direction: "desc" },
    fields: [
      { key: "subject", column: "subject", label: "Subject", type: "text", nullable: false, sortable: true },
      {
        key: "activity_type",
        column: "activity_type",
        label: "Activity type",
        type: "select",
        nullable: false,
        sortable: true,
        optionsSource: "static",
        options: [
          { value: "Call", label: "Call" },
          { value: "Email", label: "Email" },
          { value: "Meeting", label: "Meeting" },
          { value: "Note", label: "Note" },
          { value: "Task", label: "Task" },
        ],
      },
      { key: "details", column: "details", label: "Details", type: "text", nullable: true, sortable: false },
      { key: "assigned_user_id", column: "assigned_user_id", label: "Assigned user", type: "select", nullable: true, sortable: false, optionsSource: "users" },
      { key: "due_at", column: "due_at", label: "Due date", type: "date", nullable: true, isTimestamp: true, supportsOverdue: true, overdueExclusionColumn: "completed_at", sortable: true },
      { key: "completed_at", column: "completed_at", label: "Completion date", type: "date", nullable: true, isTimestamp: true, sortable: true },
      { key: "lead_id", column: "lead_id", label: "Related lead", type: "select", nullable: true, sortable: false, optionsSource: "leads", group: "Related lead" },
      { key: "lead_business_name", column: "lead_business_name", label: "Lead business", type: "text", nullable: true, sortable: true, group: "Related lead" },
      { key: "lead_name", column: "lead_name", label: "Lead name", type: "text", nullable: true, sortable: true, group: "Related lead" },
      { key: "lead_email", column: "lead_email", label: "Lead email", type: "text", nullable: true, sortable: true, group: "Related lead" },
      { key: "contact_id", column: "contact_id", label: "Related contact", type: "select", nullable: true, sortable: false, optionsSource: "contacts", group: "Related contact" },
      { key: "contact_name", column: "contact_name", label: "Contact name", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "contact_email", column: "contact_email", label: "Contact email", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "contact_job_title", column: "contact_job_title", label: "Contact job title", type: "text", nullable: true, sortable: true, group: "Related contact" },
      { key: "customer_id", column: "customer_id", label: "Related account", type: "select", nullable: true, sortable: false, optionsSource: "customers", group: "Related account" },
      { key: "customer_name", column: "customer_name", label: "Account name", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "customer_city", column: "customer_city", label: "Account city", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "customer_state", column: "customer_state", label: "Account state", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "customer_tin", column: "customer_tin", label: "Account TIN", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "customer_rc_number", column: "customer_rc_number", label: "Account RC number", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "customer_status", column: "customer_status", label: "Account status", type: "select", nullable: true, sortable: true, optionsSource: "static", group: "Related account", options: [{ value: "Active", label: "Active" }, { value: "Invited", label: "Invited" }, { value: "Disabled", label: "Disabled" }] },
      { key: "customer_buyer_type", column: "customer_buyer_type", label: "Account buyer type", type: "select", nullable: true, sortable: true, optionsSource: "static", group: "Related account", options: [{ value: "business", label: "Business" }, { value: "individual", label: "Individual" }, { value: "government", label: "Government" }, { value: "foreign", label: "Foreign" }] },
      { key: "customer_lga", column: "customer_lga", label: "Account LGA", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "customer_country_code", column: "customer_country_code", label: "Account country code", type: "text", nullable: true, sortable: true, group: "Related account" },
      { key: "deal_title", column: "deal_title", label: "Related deal", type: "text", nullable: true, sortable: true, group: "Related deal" },
      { key: "created_at", column: "created_at", label: "Created date", type: "date", nullable: false, isTimestamp: true, sortable: true },
      { key: "updated_at", column: "updated_at", label: "Modified date", type: "date", nullable: false, isTimestamp: true, sortable: true },
    ],
    columns: [
      { key: "subject", label: "Subject", locked: true, defaultVisible: true },
      { key: "activity_type", label: "Type", defaultVisible: true },
      { key: "record", label: "Related record", defaultVisible: true },
      { key: "due_at", label: "Due", defaultVisible: true },
      { key: "completed_at", label: "Status", defaultVisible: true },
      { key: "created_at", label: "Created", defaultVisible: false },
    ],
    standardViews: [
      {
        id: "std:activities:all",
        name: "All Records",
        description: "Every activity in this company",
        buildFilters: () => createEmptyFilterConfig(),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:activities:mine",
        name: "My Records",
        description: "Activities assigned to you",
        buildFilters: (userId) =>
          userId
            ? { version: 1, match: "all", conditions: [{ id: "std-mine", field: "assigned_user_id", operator: "is", value: userId }] }
            : createEmptyFilterConfig(),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:activities:recent",
        name: "Recently Created",
        description: "Activities created this month",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-recent", field: "created_at", operator: "this_month" }],
        }),
        sort: { field: "created_at", direction: "desc" },
      },
      {
        id: "std:activities:modified",
        name: "Recently Modified",
        description: "Activities updated this week",
        buildFilters: () => ({
          version: 1,
          match: "all",
          conditions: [{ id: "std-mod", field: "updated_at", operator: "this_week" }],
        }),
        sort: { field: "updated_at", direction: "desc" },
      },
      {
        id: "std:activities:open",
        name: "Open Activities",
        description: "Activities that have not been completed",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-activity-open", field: "completed_at", operator: "is_empty" }] }),
        sort: { field: "due_at", direction: "asc" },
      },
      {
        id: "std:activities:overdue",
        name: "Overdue Activities",
        description: "Uncompleted activities with a due date in the past",
        buildFilters: () => ({ version: 1, match: "all", conditions: [{ id: "std-activity-overdue", field: "due_at", operator: "is_overdue" }] }),
        sort: { field: "due_at", direction: "asc" },
      },
      {
        id: "std:activities:my-open",
        name: "My Open Activities",
        description: "Outstanding activities assigned to you",
        buildFilters: (userId) => userId
          ? { version: 1, match: "all", conditions: [
              { id: "std-activity-my-open-owner", field: "assigned_user_id", operator: "is", value: userId },
              { id: "std-activity-my-open-status", field: "completed_at", operator: "is_empty" },
            ] }
          : createEmptyFilterConfig(),
        sort: { field: "due_at", direction: "asc" },
      },
    ],
  },
};

export function getDefaultVisibleColumns(moduleKey: CrmModuleKey): string[] {
  return CRM_MODULE_REGISTRY[moduleKey].columns
    .filter((c) => c.defaultVisible !== false)
    .map((c) => c.key);
}

export function sanitizeColumnsForModule(moduleKey: CrmModuleKey, raw: unknown): string[] {
  const def = CRM_MODULE_REGISTRY[moduleKey];
  const allowed = new Set(def.columns.map((c) => c.key));
  const allowsCustom = CRM_FIELD_MODULES.some((module) => module.key === moduleKey);
  const locked = def.columns.filter((c) => c.locked).map((c) => c.key);
  if (!Array.isArray(raw)) return getDefaultVisibleColumns(moduleKey);
  const picked = raw.filter((c): c is string => typeof c === "string" && (allowed.has(c) || (allowsCustom && isCustomColumnKey(c))));
  const merged = Array.from(new Set([...locked, ...picked]));
  return merged.length > 0 ? merged : getDefaultVisibleColumns(moduleKey);
}

export function sanitizeSortForModule(moduleKey: CrmModuleKey, raw: unknown, def = CRM_MODULE_REGISTRY[moduleKey]): { field: string; direction: "asc" | "desc" } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return def.defaultSort;
  const { field, direction } = raw as { field?: unknown; direction?: unknown };
  const validField = def.fields.find((f) => f.key === field && f.sortable !== false);
  if (!validField) return def.defaultSort;
  return {
    field: validField.key,
    direction: direction === "asc" || direction === "desc" ? direction : def.defaultSort.direction,
  };
}

/** The built-in list plus the company's own fields, which are read from the `cf` column of the *_custom views. */
export function withCustomFields(moduleKey: CrmModuleKey, fields: CrmRecordField[]): CrmModuleDefinition {
  const def = CRM_MODULE_REGISTRY[moduleKey];
  if (fields.length === 0) return def;
  return {
    ...def,
    fields: [
      ...def.fields,
      ...fields.map((field): CrmFieldDefinition => ({
        key: customColumnKey(field.field_key),
        // Numbers stay JSON so that 10 comes after 9; everything else compares as text.
        column: `cf${field.field_type === "number" ? "->" : "->>"}${field.field_key}`,
        label: field.label,
        type: field.field_type,
        group: "Your own fields",
        nullable: true,
        sortable: true,
        json: true,
        ...(field.field_type === "select" ? { optionsSource: "static" as const, options: field.options.map((option) => ({ value: option, label: option })) } : {}),
      })),
    ],
  };
}

/** Whether a list has to read the company's own fields to answer these filters and this order. */
export function usesCustomFields(filters?: CrmFilterGroup, sort?: CrmSortConfig): boolean {
  return Boolean(sort && isCustomColumnKey(sort.field))
    || Boolean(filters && (filters.conditions.some((condition) => isCustomColumnKey(condition.field)) || (filters.groups ?? []).some((group) => usesCustomFields(group))));
}
