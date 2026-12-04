REVOKE EXECUTE ON FUNCTION public.can_manage_invoices(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_invoices(uuid, uuid) TO authenticated, service_role;;
