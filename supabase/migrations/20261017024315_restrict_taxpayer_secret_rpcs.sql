REVOKE ALL ON FUNCTION public.nrs_read_taxpayer_secrets(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_store_taxpayer_secret(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_read_taxpayer_secrets(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_store_taxpayer_secret(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid) TO service_role;;
