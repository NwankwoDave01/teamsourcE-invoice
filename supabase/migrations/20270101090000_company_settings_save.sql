-- Company admins could not save company settings: the update policy on companies calls
-- can_manage_company, and signed-in users had lost permission to run it. The function only
-- answers about the caller, so running it reveals nothing about anyone else.
-- No existing row is changed.
GRANT EXECUTE ON FUNCTION public.can_manage_company(uuid, uuid) TO authenticated;

-- The same function guards direct writes to members and roles. Those have been blocked by the
-- missing permission and must stay blocked: team changes go through the tenant-admin function.
REVOKE INSERT, UPDATE, DELETE ON public.company_members, public.user_roles FROM anon, authenticated;

-- Admins edit the details on the Settings page. Plan, status and ownership are not theirs to change.
REVOKE UPDATE ON public.companies FROM anon, authenticated;
GRANT UPDATE (
  name, legal_name, tin, rc_number, vat_number, industry, industry_code, email, phone,
  address_line1, address_line2, city, state, lga, postcode, country_code,
  nrs_business_id, nrs_service_id, nrs_environment, nrs_sandbox_base_url, nrs_production_base_url
) ON public.companies TO authenticated;
