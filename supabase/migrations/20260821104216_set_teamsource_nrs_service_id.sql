UPDATE public.companies
SET nrs_business_id = '57d0935f-5328-4476-9fbf-100c616e4358',
    nrs_service_id = 'A66F5328'
WHERE name = 'Teamsource'
RETURNING id, name, nrs_business_id, nrs_service_id, nrs_environment, nrs_sandbox_base_url;;
