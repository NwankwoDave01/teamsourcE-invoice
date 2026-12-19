BEGIN;

-- These views are read models only. Keep caller privileges and underlying RLS
-- in force while exposing additional related-record attributes for filtering.
CREATE OR REPLACE VIEW public.crm_contacts_search
WITH (security_invoker = true)
AS
SELECT
  c.id,
  c.company_id,
  c.customer_id,
  c.full_name,
  c.job_title,
  c.department,
  c.email,
  c.phone,
  c.assigned_user_id,
  c.source_lead_id,
  c.is_primary,
  c.is_active,
  c.notes,
  c.created_by,
  c.created_at,
  c.updated_at,
  customer.name AS account_name,
  customer.city AS account_city,
  customer.state AS account_state,
  customer.tin AS account_tin,
  customer.rc_number AS account_rc_number,
  customer.status::text AS account_status,
  customer.buyer_type::text AS account_buyer_type,
  customer.lga AS account_lga,
  customer.country_code AS account_country_code
FROM public.crm_contacts AS c
LEFT JOIN public.customers AS customer
  ON customer.id = c.customer_id
 AND customer.company_id = c.company_id;

CREATE OR REPLACE VIEW public.crm_deals_search
WITH (security_invoker = true)
AS
SELECT
  d.id,
  d.company_id,
  d.pipeline_id,
  d.stage_id,
  d.account_id,
  d.contact_id,
  d.title,
  d.description,
  d.amount,
  d.currency,
  d.owner_id,
  d.expected_close_date,
  d.created_by,
  d.created_at,
  d.updated_at,
  customer.name AS account_name,
  contact.full_name AS contact_name,
  customer.city AS account_city,
  customer.state AS account_state,
  customer.tin AS account_tin,
  customer.rc_number AS account_rc_number,
  contact.email AS contact_email,
  contact.job_title AS contact_job_title,
  contact.department AS contact_department,
  customer.status::text AS account_status,
  customer.buyer_type::text AS account_buyer_type,
  customer.lga AS account_lga,
  customer.country_code AS account_country_code
FROM public.crm_deals AS d
LEFT JOIN public.customers AS customer
  ON customer.id = d.account_id
 AND customer.company_id = d.company_id
LEFT JOIN public.crm_contacts AS contact
  ON contact.id = d.contact_id
 AND contact.company_id = d.company_id;

CREATE OR REPLACE VIEW public.crm_activities_search
WITH (security_invoker = true)
AS
SELECT
  activity.id,
  activity.company_id,
  activity.lead_id,
  activity.customer_id,
  activity.activity_type,
  activity.subject,
  activity.details,
  activity.due_at,
  activity.completed_at,
  activity.created_by,
  activity.created_at,
  activity.updated_at,
  activity.contact_id,
  activity.assigned_user_id,
  lead.business_name AS lead_business_name,
  lead.full_name AS lead_name,
  contact.full_name AS contact_name,
  customer.name AS customer_name,
  activity.deal_id,
  deal.title AS deal_title,
  lead.email AS lead_email,
  contact.email AS contact_email,
  contact.job_title AS contact_job_title,
  customer.city AS customer_city,
  customer.state AS customer_state,
  customer.tin AS customer_tin,
  customer.rc_number AS customer_rc_number,
  customer.status::text AS customer_status,
  customer.buyer_type::text AS customer_buyer_type,
  customer.lga AS customer_lga,
  customer.country_code AS customer_country_code
FROM public.crm_activities AS activity
LEFT JOIN public.crm_leads AS lead
  ON lead.id = activity.lead_id
 AND lead.company_id = activity.company_id
LEFT JOIN public.crm_contacts AS contact
  ON contact.id = activity.contact_id
 AND contact.company_id = activity.company_id
LEFT JOIN public.customers AS customer
  ON customer.id = activity.customer_id
 AND customer.company_id = activity.company_id
LEFT JOIN public.crm_deals AS deal
  ON deal.id = activity.deal_id
 AND deal.company_id = activity.company_id;

-- Equality filters used by the related-record filters can use company-aware
-- indexes instead of repeatedly scanning every customer in a tenant.
CREATE INDEX IF NOT EXISTS customers_company_city_idx
  ON public.customers (company_id, city)
  WHERE city IS NOT NULL;
CREATE INDEX IF NOT EXISTS customers_company_state_idx
  ON public.customers (company_id, state)
  WHERE state IS NOT NULL;

COMMIT;