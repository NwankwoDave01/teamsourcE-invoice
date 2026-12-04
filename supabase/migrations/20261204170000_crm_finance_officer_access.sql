BEGIN;

CREATE OR REPLACE FUNCTION public.crm_is_finance_officer(_company_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.company_members AS membership
      JOIN public.user_roles AS assigned_role
        ON assigned_role.user_id = membership.user_id
       AND assigned_role.company_id = membership.company_id
      WHERE membership.user_id = auth.uid()
        AND membership.company_id = _company_id
        AND membership.status = 'Active'
        AND assigned_role.role = 'finance_officer'::public.app_role
    )
$$;

CREATE OR REPLACE FUNCTION public.crm_is_staff_user(_company_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.company_members AS membership
      JOIN public.user_roles AS assigned_role
        ON assigned_role.user_id = membership.user_id
       AND assigned_role.company_id = membership.company_id
      WHERE membership.user_id = auth.uid()
        AND membership.company_id = _company_id
        AND membership.status = 'Active'
        AND assigned_role.role = 'staff_user'::public.app_role
    )
$$;

CREATE OR REPLACE FUNCTION public.crm_can_read_lead(
  _company_id UUID,
  _assigned_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND (
      public.crm_is_company_admin(_company_id)
      OR public.crm_is_finance_officer(_company_id)
      OR (
        _assigned_user_id = auth.uid()
        AND public.crm_is_staff_user(_company_id)
      )
    )
$$;

CREATE OR REPLACE FUNCTION public.crm_can_manage_lead(
  _company_id UUID,
  _assigned_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND (
      public.crm_is_company_admin(_company_id)
      OR (
        _assigned_user_id = auth.uid()
        AND public.crm_is_staff_user(_company_id)
      )
    )
$$;

CREATE OR REPLACE FUNCTION public.crm_can_convert_lead(
  _company_id UUID,
  _assigned_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.crm_can_manage_lead(_company_id, _assigned_user_id)
$$;

CREATE OR REPLACE FUNCTION public.crm_can_access_lead(
  _company_id UUID,
  _assigned_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.crm_can_read_lead(_company_id, _assigned_user_id)
$$;

REVOKE ALL ON FUNCTION public.crm_is_finance_officer(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_is_staff_user(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_can_read_lead(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_can_manage_lead(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_can_convert_lead(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_can_access_lead(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_is_finance_officer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_is_staff_user(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_can_read_lead(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_can_manage_lead(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_can_convert_lead(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_can_access_lead(UUID, UUID) TO authenticated;

DROP POLICY IF EXISTS crm_leads_select_role_scoped ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_insert_role_scoped ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_update_role_scoped ON public.crm_leads;
DROP POLICY IF EXISTS crm_activities_select_role_scoped ON public.crm_activities;
DROP POLICY IF EXISTS crm_activities_insert_role_scoped ON public.crm_activities;
DROP POLICY IF EXISTS crm_activities_update_role_scoped ON public.crm_activities;

CREATE POLICY crm_leads_select_role_scoped
  ON public.crm_leads FOR SELECT TO authenticated
  USING (public.crm_can_read_lead(company_id, assigned_user_id));

CREATE POLICY crm_leads_insert_role_scoped
  ON public.crm_leads FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND status <> 'Converted'
    AND (
      public.crm_is_company_admin(company_id)
      OR (
        public.crm_is_staff_user(company_id)
        AND assigned_user_id = auth.uid()
      )
    )
    AND (assigned_user_id IS NULL OR EXISTS (
      SELECT 1
      FROM public.company_members AS assignee
      WHERE assignee.user_id = assigned_user_id
        AND assignee.company_id = crm_leads.company_id
        AND assignee.status = 'Active'
    ))
  );

CREATE POLICY crm_leads_update_role_scoped
  ON public.crm_leads FOR UPDATE TO authenticated
  USING (public.crm_can_manage_lead(company_id, assigned_user_id))
  WITH CHECK (
    public.crm_can_manage_lead(company_id, assigned_user_id)
    AND (
      public.crm_is_company_admin(company_id)
      OR assigned_user_id = auth.uid()
    )
    AND (assigned_user_id IS NULL OR EXISTS (
      SELECT 1
      FROM public.company_members AS assignee
      WHERE assignee.user_id = assigned_user_id
        AND assignee.company_id = crm_leads.company_id
        AND assignee.status = 'Active'
    ))
  );

CREATE POLICY crm_activities_select_role_scoped
  ON public.crm_activities FOR SELECT TO authenticated
  USING (
    (
      public.crm_is_company_admin(company_id)
      OR public.crm_is_finance_officer(company_id)
    )
    AND (
      (
        lead_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.crm_leads AS lead
          WHERE lead.id = crm_activities.lead_id
            AND lead.company_id = crm_activities.company_id
        )
      )
      OR (
        customer_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.customers AS customer
          WHERE customer.id = crm_activities.customer_id
            AND customer.company_id = crm_activities.company_id
        )
      )
    )
    OR (
      lead_id IS NOT NULL
      AND public.crm_is_staff_user(company_id)
      AND EXISTS (
        SELECT 1
        FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      )
    )
  );

CREATE POLICY crm_activities_insert_role_scoped
  ON public.crm_activities FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (
      (
        lead_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.crm_leads AS lead
          WHERE lead.id = crm_activities.lead_id
            AND lead.company_id = crm_activities.company_id
            AND (
              public.crm_is_company_admin(crm_activities.company_id)
              OR public.crm_is_finance_officer(crm_activities.company_id)
              OR (
                public.crm_is_staff_user(crm_activities.company_id)
                AND lead.assigned_user_id = auth.uid()
              )
            )
        )
      )
      OR (
        customer_id IS NOT NULL
        AND (
          public.crm_is_company_admin(company_id)
          OR public.crm_is_finance_officer(company_id)
        )
        AND EXISTS (
          SELECT 1
          FROM public.customers AS customer
          WHERE customer.id = crm_activities.customer_id
            AND customer.company_id = crm_activities.company_id
        )
      )
    )
  );

CREATE POLICY crm_activities_update_role_scoped
  ON public.crm_activities FOR UPDATE TO authenticated
  USING (
    public.crm_is_company_admin(company_id)
    OR (
      public.crm_is_finance_officer(company_id)
      AND created_by = auth.uid()
    )
    OR (
      lead_id IS NOT NULL
      AND public.crm_is_staff_user(company_id)
      AND EXISTS (
        SELECT 1
        FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      )
    )
  )
  WITH CHECK (
    public.crm_is_company_admin(company_id)
    OR (
      public.crm_is_finance_officer(company_id)
      AND created_by = auth.uid()
    )
    OR (
      lead_id IS NOT NULL
      AND public.crm_is_staff_user(company_id)
      AND EXISTS (
        SELECT 1
        FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      )
    )
  );

CREATE OR REPLACE FUNCTION public.crm_convert_lead(
  p_lead_id UUID,
  p_existing_customer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lead public.crm_leads%ROWTYPE;
  v_customer_id UUID;
  v_actor_id UUID := auth.uid();
  v_actor_name TEXT;
  v_match UUID;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_lead
  FROM public.crm_leads
  WHERE id = p_lead_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found';
  END IF;

  IF NOT public.crm_can_convert_lead(v_lead.company_id, v_lead.assigned_user_id) THEN
    RAISE EXCEPTION 'Only an authorized company manager or assigned staff member can convert leads';
  END IF;

  IF v_lead.status = 'Converted' THEN
    RAISE EXCEPTION 'Lead has already been converted';
  END IF;

  IF v_lead.status = 'Unqualified' THEN
    RAISE EXCEPTION 'Unqualified leads cannot be converted';
  END IF;

  IF p_existing_customer_id IS NOT NULL THEN
    SELECT id INTO v_customer_id
    FROM public.customers
    WHERE id = p_existing_customer_id
      AND company_id = v_lead.company_id;

    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'Selected customer does not belong to the lead company';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(v_lead.company_id::text, 0));

    SELECT id INTO v_match
    FROM public.customers
    WHERE company_id = v_lead.company_id
      AND (
        (NULLIF(btrim(v_lead.email), '') IS NOT NULL AND lower(btrim(email)) = lower(btrim(v_lead.email)))
        OR (NULLIF(btrim(v_lead.tin), '') IS NOT NULL AND
          regexp_replace(upper(tin), '[^A-Z0-9]', '', 'g') =
          regexp_replace(upper(v_lead.tin), '[^A-Z0-9]', '', 'g'))
        OR (NULLIF(btrim(v_lead.business_name), '') IS NOT NULL AND
          lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) =
          lower(btrim(regexp_replace(v_lead.business_name, '[[:space:]]+', ' ', 'g'))))
      )
    ORDER BY id
    LIMIT 1;

    IF v_match IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '23505',
        MESSAGE = 'A matching customer already exists; select that customer before conversion';
    END IF;

    INSERT INTO public.customers (company_id, name, email, phone, tin, status)
    VALUES (
      v_lead.company_id,
      COALESCE(NULLIF(btrim(v_lead.business_name), ''), btrim(v_lead.full_name)),
      NULLIF(btrim(v_lead.email), ''),
      NULLIF(btrim(v_lead.phone), ''),
      NULLIF(btrim(v_lead.tin), ''),
      'Active'
    )
    RETURNING id INTO v_customer_id;
  END IF;

  UPDATE public.crm_leads
  SET status = 'Converted', converted_customer_id = v_customer_id, converted_at = now()
  WHERE id = v_lead.id;

  SELECT display_name INTO v_actor_name
  FROM public.profiles
  WHERE id = v_actor_id;

  INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
  VALUES (
    v_lead.company_id,
    v_actor_id,
    v_actor_name,
    'CRM lead converted to customer',
    'Lead ' || v_lead.id::text || ' → customer ' || v_customer_id::text,
    'Customer'::public.audit_category
  );

  RETURN jsonb_build_object('lead_id', v_lead.id, 'customer_id', v_customer_id);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_convert_lead(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_convert_lead(UUID, UUID) TO authenticated;

COMMIT;
