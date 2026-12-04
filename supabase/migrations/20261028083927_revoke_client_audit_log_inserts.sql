REVOKE INSERT ON TABLE public.audit_logs FROM authenticated; DROP POLICY IF EXISTS "Members can append audit logs" ON public.audit_logs;;
