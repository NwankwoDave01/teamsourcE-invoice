-- CRM Phase 1: expose tenant/RLS-respecting deal aggregates without downloading all deals.
-- SECURITY INVOKER ensures the caller's crm_deals and crm_pipeline_stages RLS policies apply.

create or replace view public.crm_deal_pipeline_metrics
with (security_invoker = true)
as
select
  d.company_id,
  d.pipeline_id,
  d.stage_id,
  s.name as stage_name,
  s.probability as stage_probability,
  s.is_won,
  s.is_lost,
  d.owner_id,
  d.currency,
  count(*)::bigint as deal_count,
  coalesce(sum(d.amount), 0)::numeric as total_amount,
  coalesce(
    sum(
      case
        when s.is_won or s.is_lost then 0
        else d.amount * (s.probability::numeric / 100)
      end
    ),
    0
  )::numeric as weighted_amount
from public.crm_deals as d
join public.crm_pipeline_stages as s
  on s.id = d.stage_id
 and s.company_id = d.company_id
 and s.pipeline_id = d.pipeline_id
group by
  d.company_id,
  d.pipeline_id,
  d.stage_id,
  s.name,
  s.probability,
  s.is_won,
  s.is_lost,
  d.owner_id,
  d.currency;

revoke all on public.crm_deal_pipeline_metrics from public, anon;
grant select on public.crm_deal_pipeline_metrics to authenticated;

comment on view public.crm_deal_pipeline_metrics is
  'RLS-preserving CRM deal aggregates by company, pipeline, stage, owner and currency; do not replace security_invoker with a definer view.';

-- Search views expose related labels while retaining the caller's privileges
-- and each underlying table's RLS policy. They are read-only projections.
create or replace view public.crm_contacts_search
with (security_invoker = true)
as
select
  c.*,
  customer.name as account_name
from public.crm_contacts as c
left join public.customers as customer
  on customer.id = c.customer_id
 and customer.company_id = c.company_id;

create or replace view public.crm_activities_search
with (security_invoker = true)
as
select
  a.*,
  lead.business_name as lead_business_name,
  lead.full_name as lead_name,
  contact.full_name as contact_name,
  customer.name as customer_name
from public.crm_activities as a
left join public.crm_leads as lead
  on lead.id = a.lead_id
 and lead.company_id = a.company_id
left join public.crm_contacts as contact
  on contact.id = a.contact_id
 and contact.company_id = a.company_id
left join public.customers as customer
  on customer.id = a.customer_id
 and customer.company_id = a.company_id;

create or replace view public.crm_deals_search
with (security_invoker = true)
as
select
  d.*,
  customer.name as account_name,
  contact.full_name as contact_name
from public.crm_deals as d
left join public.customers as customer
  on customer.id = d.account_id
 and customer.company_id = d.company_id
left join public.crm_contacts as contact
  on contact.id = d.contact_id
 and contact.company_id = d.company_id;

revoke all on public.crm_contacts_search from public, anon;
revoke all on public.crm_activities_search from public, anon;
revoke all on public.crm_deals_search from public, anon;
grant select on public.crm_contacts_search to authenticated;
grant select on public.crm_activities_search to authenticated;
grant select on public.crm_deals_search to authenticated;

comment on view public.crm_contacts_search is
  'Read-only CRM contact search projection; SECURITY INVOKER preserves RLS on contacts and customers.';
comment on view public.crm_activities_search is
  'Read-only CRM activity search projection; SECURITY INVOKER preserves RLS on activities and related records.';
comment on view public.crm_deals_search is
  'Read-only CRM deal search projection; SECURITY INVOKER preserves RLS on deals, contacts and customers.';
