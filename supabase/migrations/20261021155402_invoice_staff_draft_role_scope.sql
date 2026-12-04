
-- Restrict draft-only invoice permissions specifically to the staff_user role.
-- Also prevent authenticated callers from probing another user's permissions by
-- supplying an arbitrary _user_id to this SECURITY DEFINER helper.

CREATE OR REPLACE FUNCTION public.can_edit_invoice(
  _user_id UUID,
  _company_id UUID,
  _status public.invoice_status
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (
      _user_id = auth.uid()
      OR (
        auth.uid() IS NULL
        AND (auth.jwt() ->> 'role') IS NOT DISTINCT FROM 'service_role'
      )
    )
    AND (
      public.can_manage_invoices(_user_id, _company_id)
      OR (
        public.is_company_member(_user_id, _company_id)
        AND public.has_role(_user_id, 'staff_user', _company_id)
        AND _status = 'Draft'::public.invoice_status
      )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_edit_invoice(UUID, UUID, public.invoice_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_edit_invoice(UUID, UUID, public.invoice_status) TO authenticated, service_role;

DROP POLICY IF EXISTS "Authorized users can insert invoices" ON public.invoices;
CREATE POLICY "Authorized users can insert invoices"
  ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_invoices(auth.uid(), company_id)
    OR (
      public.is_company_member(auth.uid(), company_id)
      AND public.has_role(auth.uid(), 'staff_user', company_id)
      AND status = 'Draft'::public.invoice_status
    )
  );
;
