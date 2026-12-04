BEGIN;

CREATE TABLE public.crm_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 1 AND 160),
  business_name TEXT CHECK (business_name IS NULL OR char_length(btrim(business_name)) <= 200),
  email TEXT CHECK (email IS NULL OR char_length(btrim(email)) <= 320),
  phone TEXT CHECK (phone IS NULL OR char_length(btrim(phone)) <= 40),
  tin TEXT CHECK (tin IS NULL OR char_length(btrim(tin)) <= 80),
  source TEXT NOT NULL DEFAULT 'Other'
    CHECK (source IN ('Website', 'Referral', 'Direct outreach', 'Partner', 'Event', 'Other')),
  assigned_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'New'
    CHECK (status IN ('New', 'Contacted', 'Qualified', 'Unqualified', 'Converted')),
  notes TEXT,
  follow_up_at TIMESTAMPTZ,
  created_by UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  converted_customer_id UUID REFERENCES public.customers(id) ON DELETE RESTRICT,
  converted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT crm_leads_conversion_consistent CHECK (
    (status = 'Converted' AND converted_at IS NOT NULL AND converted_customer_id IS NOT NULL)
    OR (status <> 'Converted' AND converted_at IS NULL AND converted_customer_id IS NULL)
  )
);

CREATE INDEX crm_leads_company_status_created_idx
  ON public.crm_leads (company_id, status, created_at DESC);
CREATE INDEX crm_leads_company_follow_up_idx
  ON public.crm_leads (company_id, follow_up_at)
  WHERE follow_up_at IS NOT NULL;
CREATE INDEX crm_leads_company_assignee_idx
  ON public.crm_leads (company_id, assigned_user_id)
  WHERE assigned_user_id IS NOT NULL;
CREATE UNIQUE INDEX crm_leads_company_email_unique
  ON public.crm_leads (company_id, lower(btrim(email)))
  WHERE email IS NOT NULL AND btrim(email) <> '' AND status <> 'Converted';

CREATE TABLE public.crm_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.crm_leads(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE RESTRICT,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('Call', 'Email', 'Meeting', 'Note', 'Task')),
  subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200),
  details TEXT,
  due_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_by UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT crm_activities_one_subject CHECK (
    (lead_id IS NOT NULL AND customer_id IS NULL)
    OR (lead_id IS NULL AND customer_id IS NOT NULL)
  )
);

CREATE INDEX crm_activities_company_created_idx
  ON public.crm_activities (company_id, created_at DESC);
CREATE INDEX crm_activities_company_due_idx
  ON public.crm_activities (company_id, due_at)
  WHERE due_at IS NOT NULL AND completed_at IS NULL;
CREATE INDEX crm_activities_lead_idx ON public.crm_activities (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX crm_activities_customer_idx ON public.crm_activities (customer_id) WHERE customer_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.crm_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER crm_leads_touch_updated_at
  BEFORE UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_touch_updated_at();
CREATE TRIGGER crm_activities_touch_updated_at
  BEFORE UPDATE ON public.crm_activities
  FOR EACH ROW EXECUTE FUNCTION public.crm_touch_updated_at();

ALTER TABLE public.crm_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_activities ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_leads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.crm_activities FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_leads, public.crm_activities TO authenticated;
GRANT INSERT (company_id, full_name, business_name, email, phone, tin, source, assigned_user_id, status, notes, follow_up_at)
  ON public.crm_leads TO authenticated;
GRANT UPDATE (full_name, business_name, email, phone, tin, source, assigned_user_id, status, notes, follow_up_at)
  ON public.crm_leads TO authenticated;
GRANT INSERT (company_id, lead_id, customer_id, activity_type, subject, details, due_at, completed_at)
  ON public.crm_activities TO authenticated;
GRANT UPDATE (activity_type, subject, details, due_at, completed_at)
  ON public.crm_activities TO authenticated;

CREATE POLICY crm_leads_select_company_member
  ON public.crm_leads FOR SELECT TO authenticated
  USING (public.is_company_member(auth.uid(), company_id));
CREATE POLICY crm_leads_insert_company_member
  ON public.crm_leads FOR INSERT TO authenticated
  WITH CHECK (
    public.is_company_member(auth.uid(), company_id)
    AND created_by = auth.uid()
    AND (
      public.can_manage_company(auth.uid(), company_id)
      OR assigned_user_id = auth.uid()
    )
    AND (assigned_user_id IS NULL OR public.is_company_member(assigned_user_id, company_id))
    AND status <> 'Converted'
  );
CREATE POLICY crm_leads_update_company_member
  ON public.crm_leads FOR UPDATE TO authenticated
  USING (
    public.is_company_member(auth.uid(), company_id)
    AND (
      public.can_manage_company(auth.uid(), company_id)
      OR assigned_user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_company_member(auth.uid(), company_id)
    AND (
      public.can_manage_company(auth.uid(), company_id)
      OR assigned_user_id = auth.uid()
    )
    AND (assigned_user_id IS NULL OR public.is_company_member(assigned_user_id, company_id))
  );

CREATE POLICY crm_activities_select_company_member
  ON public.crm_activities FOR SELECT TO authenticated
  USING (public.is_company_member(auth.uid(), company_id));
CREATE POLICY crm_activities_insert_company_member
  ON public.crm_activities FOR INSERT TO authenticated
  WITH CHECK (
    public.is_company_member(auth.uid(), company_id)
    AND created_by = auth.uid()
    AND (
      (lead_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_leads l
        WHERE l.id = lead_id AND l.company_id = crm_activities.company_id
      ))
      OR (customer_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE c.id = customer_id AND c.company_id = crm_activities.company_id
      ))
    )
  );
CREATE POLICY crm_activities_update_creator_or_manager
  ON public.crm_activities FOR UPDATE TO authenticated
  USING (
    public.is_company_member(auth.uid(), company_id)
    AND (created_by = auth.uid() OR public.can_manage_company(auth.uid(), company_id))
  )
  WITH CHECK (
    public.is_company_member(auth.uid(), company_id)
    AND (created_by = auth.uid() OR public.can_manage_company(auth.uid(), company_id))
    AND (
      (lead_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_leads l
        WHERE l.id = lead_id AND l.company_id = crm_activities.company_id
      ))
      OR (customer_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE c.id = customer_id AND c.company_id = crm_activities.company_id
      ))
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

  IF NOT public.can_manage_invoices(v_actor_id, v_lead.company_id) THEN
    RAISE EXCEPTION 'Only an authorized company manager can convert leads';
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
        OR         (NULLIF(btrim(v_lead.tin), '') IS NOT NULL AND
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
