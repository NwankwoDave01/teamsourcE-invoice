# MFA direct Data API inventory

This read-only catalog audit found 66 `SECURITY DEFINER` routines in `public` executable by `authenticated`. All 66 are owned by a role with `BYPASSRLS`; none of the routines is executable by `anon`. One routine, `current_mfa_access_state()`, is intentionally allowed at AAL1 because it returns only the caller's own enforcement/factor/AAL state. The other **65 authenticated routines require the conditional MFA gate** whenever the user has a verified TOTP factor or is included in the server-owned rollout.

The functions retain their existing tenant, role, and business checks. The new PostgREST pre-request guard runs before any authenticated Data API request, so the assurance check is not repeated in dozens of function bodies and cannot be bypassed by calling a `SECURITY DEFINER` RPC directly. It blocks table, view, and RPC calls at AAL1 for users who require MFA. It allows only the exact `/rpc/current_mfa_access_state` route while such a user is at AAL1. At rollout phase `off`, a user with no verified TOTP and no explicit recovery assignment retains current access.

## Classification

| Area | Count | Catalog/body classification | Existing authorization pattern | MFA treatment |
|---|---:|---|---|---|
| Accounting | 46 | 25 routines contain direct DML; the others are report/read paths or controlled workflow dispatchers | Company-scoped accounting access helper, role and workflow validation | Gate all at Data API boundary when MFA is required |
| CRM | 8 | One conversion routine writes; seven are lead/company access and role checks | Company scope and CRM role/assignment helpers | Gate reads and writes when MFA is required |
| Invoice/payment | 3 | Payment record/reversal and atomic invoice update paths; DML or delegated workflow writes | Tenant/company and invoice state checks | Gate when MFA is required |
| Registration | 2 | Business registration completion/recovery; both write tenant-registration state | User-bound registration identity and server-owned registration flow | Gate only when MFA is required; phase-off remains unchanged; required registrations are deferred until AAL2 by the server auth flow |
| Authorization/readiness helpers | 6 | Role, membership, invoice-permission, and NRS-readiness checks; read/logic only | Return authorization/readiness facts to RLS and application callers | Gate direct API calls when MFA is required; safe MFA-state RPC is the sole AAL1 exception |

## Accounting routines (46)

`accounting_allocate_customer_payment`, `accounting_allocate_vendor_payment`, `accounting_approve_inventory_opening`, `accounting_approve_journal`, `accounting_approve_opening_balance`, `accounting_approve_vendor_bill`, `accounting_close_fiscal_year`, `accounting_complete_bank_reconciliation`, `accounting_confirm_customer_payment`, `accounting_confirm_vendor_payment`, `accounting_create_account`, `accounting_create_bank_account`, `accounting_create_bank_reconciliation`, `accounting_create_customer_payment`, `accounting_create_fiscal_year`, `accounting_create_inventory_location`, `accounting_create_inventory_opening`, `accounting_create_journal`, `accounting_create_opening_balance`, `accounting_create_period`, `accounting_create_tax_code`, `accounting_create_vendor`, `accounting_create_vendor_bill`, `accounting_create_vendor_payment`, `accounting_enqueue_historical_signed_invoices`, `accounting_exclude_bank_transaction`, `accounting_import_bank_transactions`, `accounting_inventory_valuation`, `accounting_match_bank_transaction`, `accounting_post_inventory_opening`, `accounting_post_journal`, `accounting_post_opening_balance`, `accounting_post_vendor_bill`, `accounting_process_invoice`, `accounting_process_pending_invoice_postings`, `accounting_reject_journal`, `accounting_retry_invoice_posting`, `accounting_reverse_journal`, `accounting_set_control_accounts`, `accounting_set_period_status`, `accounting_submit_journal`, `accounting_submit_vendor_bill`, `accounting_tax_summary`, `accounting_update_account`, `accounting_update_draft_journal`, `accounting_update_settings`.

## Other routines (19)

- CRM (8): `crm_can_access_lead`, `crm_can_convert_lead`, `crm_can_manage_lead`, `crm_can_read_lead`, `crm_convert_lead`, `crm_is_company_admin`, `crm_is_finance_officer`, `crm_is_staff_user`.
- Invoice/payment (3): `record_invoice_payment`, `reverse_customer_payment`, `update_invoice_atomic`.
- Registration (2): `complete_business_registration`, `recover_business_registration`.
- Authorization/readiness (6): `can_edit_invoice`, `can_manage_invoices`, `has_role`, `is_company_member`, `is_super_admin`, `nrs_si_configuration_ready`.

## Coverage boundaries

The PostgREST pre-request hook covers direct calls to all exposed authenticated REST tables, views, and RPCs, including all routines listed above. It does not cover Storage, Realtime, or Edge Functions. Current audit found no Storage buckets or Storage policies; adding a bucket requires MFA-aware `storage.objects` policies before rollout. All nine authenticated public views are `security_invoker=true`, so the underlying table policies apply. The six active service-role Edge Functions have separate conditional MFA checks before privileged operations. Service-role access remains gated at those server-owned Edge/Vercel entry points; never expose the service-role key to a client.

The SQL regression test checks the phase-off, AAL1, AAL2, recovery-assignment, view/table coverage, Storage inventory, and authenticator PostgREST-hook settings. The opt-in HTTP integration test calls `current_mfa_access_state()` and the read-only `is_super_admin(uuid)` RPC directly against an isolated staging project's REST endpoint to verify AAL1 denial and AAL2/phase-off success.
