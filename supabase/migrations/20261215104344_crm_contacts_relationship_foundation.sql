BEGIN;

-- TS-Flow CRM Phase 1: canonical account-to-contact relationships.
-- Existing public.customers remains the canonical business/account record.
-- This migration adds individual CRM contacts, links converted leads to their
-- contact, and allows activities to be recorded against an account/contact.

DO $$
BEGIN
  IF to_regclass('public.crm_leads') IS NULL
     OR to_regclass('public.crm_activities') IS NULL
     OR to_regclass('public.customers') IS NULL
     OR to_regclass('public.company_members') IS NULL THEN
    RAISE EXCEPTION 'CRM foundation prerequisites are missing; refusing to install contacts.';
  END IF;

  -- Existing single-column foreign keys do not prove tenant equality. Refuse
  -- to add tenant-aware constraints until every existing activity is clean.
  IF EXISTS (
    SELECT 1
    FROM public.crm_activities AS activity
    LEFT JOIN public.crm_leads AS lead
      ON lead.id = activity.lead_id
    WHERE activity.lead_id IS NOT NULL
      AND (lead.id IS NULL OR lead.company_id <> activity.company_id)
  ) THEN
    RAISE EXCEPTION 'Existing CRM activities contain a lead/company mismatch; reconcile those rows before installing contacts.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.crm_activities AS activity
    LEFT JOIN public.customers AS customer
      ON customer.id = activity.customer_id
    WHERE activity.customer_id IS NOT NULL
      AND (customer.id IS NULL OR customer.company_id <> activity.company_id)
  ) THEN
    RAISE EXCEPTION 'Existing CRM activities contain a customer/company mismatch; reconcile those rows before installing contacts.';
  END IF;

  IF to_regprocedure('private.current_authenticated_session_is_active(uuid)') IS NULL
     OR to_regprocedure('private.user_mfa_needs_aal2(uuid)') IS NULL THEN
    RAISE EXCEPTION 'MFA session enforcement helpers are missing; refusing to create an un-gated CRM table.';
  END IF;
END;
$$;

-- Composite keys make tenant ownership part of every new CRM relationship.
-- customers_company_id_id_uq already exists in the live schema; keep this
-- migration safe for a clean replay by ensuring the required key exists.
CREATE UNIQUE INDEX IF NOT EXISTS customers_company_id_id_uq
  ON public.customers (company_id, id);

CREATE UNIQUE INDEX IF NOT EXISTS crm_leads_company_id_id_uq
  ON public.crm_leads (company_id, id);

CREATE TABLE public.crm_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  full_name TEXT NOT NULL
    CHECK (char_length(btrim(full_name)) BETWEEN 1 AND 160),
  job_title TEXT
    CHECK (job_title IS NULL OR char_length(btrim(job_title)) <= 160),
  department TEXT
    CHECK (department IS NULL OR char_length(btrim(department)) <= 120),
  email TEXT
    CHECK (email IS NULL OR char_length(btrim(email)) <= 320),
  phone TEXT
    CHECK (phone IS NULL OR char_length(btrim(phone)) <= 40),
  assigned_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  source_lead_id UUID,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_by UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT crm_contacts_customer_company_fkey
    FOREIGN KEY (company_id, customer_id)
    REFERENCES public.customers(company_id, id) ON DELETE CASCADE,
  CONSTRAINT crm_contacts_source_lead_company_fkey
    FOREIGN KEY (company_id, source_lead_id)
    REFERENCES public.crm_leads(company_id, id)
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);

CREATE UNIQUE INDEX crm_contacts_company_id_id_uq
  ON public.crm_contacts (company_id, id);

CREATE UNIQUE INDEX crm_contacts_company_customer_id_id_uq
  ON public.crm_contacts (company_id, customer_id, id);

CREATE UNIQUE INDEX crm_contacts_company_source_lead_uq
  ON public.crm_contacts (company_id, source_lead_id)
  WHERE source_lead_id IS NOT NULL;

CREATE UNIQUE INDEX crm_contacts_one_active_primary_per_customer_uq
  ON public.crm_contacts (company_id, customer_id)
  WHERE is_primary = true AND is_active = true;

CREATE INDEX crm_contacts_company_customer_name_idx
  ON public.crm_contacts (company_id, customer_id, lower(full_name));

CREATE INDEX crm_contacts_company_assignee_idx
  ON public.crm_contacts (company_id, assigned_user_id)
  WHERE assigned_user_id IS NOT NULL;

CREATE INDEX crm_contacts_company_email_idx
  ON public.crm_contacts (company_id, lower(btrim(email)))
  WHERE email IS NOT NULL AND btrim(email) <> '';

CREATE TRIGGER crm_contacts_touch_updated_at
BEFORE UPDATE ON public.crm_contacts
FOR EACH ROW EXECUTE FUNCTION public.crm_touch_updated_at();

ALTER TABLE public.crm_leads
  ADD COLUMN converted_contact_id UUID;

ALTER TABLE public.crm_leads
  ADD CONSTRAINT crm_leads_converted_contact_account_fkey
  FOREIGN KEY (company_id, converted_customer_id, converted_contact_id)
  REFERENCES public.crm_contacts(company_id, customer_id, id)
  ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;



ALTER TABLE public.crm_leads
  DROP CONSTRAINT crm_leads_conversion_consistent;

-- Legacy converted rows are backfilled below before this check is validated.
ALTER TABLE public.crm_leads
  ADD CONSTRAINT crm_leads_conversion_consistent CHECK (
    (
      status = 'Converted'
      AND converted_at IS NOT NULL
      AND converted_customer_id IS NOT NULL
      AND converted_contact_id IS NOT NULL
    )
    OR (
      status <> 'Converted'
      AND converted_at IS NULL
      AND converted_customer_id IS NULL
      AND converted_contact_id IS NULL
    )
  ) NOT VALID;

-- Activities can now be attached to a lead, an account, or an individual
-- contact within an account. Contact activities retain customer_id so they
-- appear in both the account and contact timelines.
ALTER TABLE public.crm_activities
  ADD COLUMN contact_id UUID,
  ADD COLUMN assigned_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();

ALTER TABLE public.crm_activities
  ADD CONSTRAINT crm_activities_lead_company_fkey
  FOREIGN KEY (company_id, lead_id)
  REFERENCES public.crm_leads(company_id, id) ON DELETE CASCADE;

ALTER TABLE public.crm_activities
  ADD CONSTRAINT crm_activities_customer_company_fkey
  FOREIGN KEY (company_id, customer_id)
  REFERENCES public.customers(company_id, id) ON DELETE RESTRICT;

ALTER TABLE public.crm_activities
  ADD CONSTRAINT crm_activities_contact_account_fkey
  FOREIGN KEY (company_id, customer_id, contact_id)
  REFERENCES public.crm_contacts(company_id, customer_id, id) ON DELETE RESTRICT;

ALTER TABLE public.crm_activities
  DROP CONSTRAINT crm_activities_one_subject;

ALTER TABLE public.crm_activities
  ADD CONSTRAINT crm_activities_one_subject CHECK (
    (lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL)
    OR (lead_id IS NULL AND customer_id IS NOT NULL)
  );

CREATE INDEX crm_activities_company_contact_due_idx
  ON public.crm_activities (company_id, contact_id, due_at)
  WHERE contact_id IS NOT NULL;

CREATE INDEX crm_activities_company_assignee_due_idx
  ON public.crm_activities (company_id, assigned_user_id, due_at)
  WHERE assigned_user_id IS NOT NULL AND completed_at IS NULL;

-- Existing UPDATE privileges are column-scoped; explicitly grant the new
-- activity assignee field so authorized users can reassign scheduled work.
GRANT INSERT (assigned_user_id) ON public.crm_activities TO authenticated;
-- Authenticated users may create contact-linked activities; parent changes remain ungranted.
GRANT INSERT (contact_id) ON public.crm_activities TO authenticated;
GRANT UPDATE (assigned_user_id) ON public.crm_activities TO authenticated;

-- Contact helpers derive access only from the caller's active company role.
CREATE OR REPLACE FUNCTION public.crm_can_read_contact(
  _company_id UUID,
  _assigned_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.crm_is_company_admin(_company_id)
    OR public.crm_is_finance_officer(_company_id)
    OR (_assigned_user_id = auth.uid() AND public.crm_is_staff_user(_company_id))
  )
$$;

CREATE OR REPLACE FUNCTION public.crm_can_manage_contact(
  _company_id UUID,
  _assigned_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.crm_is_company_admin(_company_id)
    OR (_assigned_user_id = auth.uid() AND public.crm_is_staff_user(_company_id))
  )
$$;

REVOKE ALL ON FUNCTION public.crm_can_read_contact(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_can_manage_contact(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_read_contact(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_can_manage_contact(UUID, UUID) TO authenticated;

ALTER TABLE public.crm_contacts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_contacts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_contacts TO authenticated;
GRANT INSERT (
  company_id, customer_id, full_name, job_title, department, email, phone,
  assigned_user_id, is_primary, is_active, notes
) ON public.crm_contacts TO authenticated;
GRANT UPDATE (
  full_name, job_title, department, email, phone, assigned_user_id,
  is_primary, is_active, notes
) ON public.crm_contacts TO authenticated;

CREATE POLICY crm_contacts_select_role_scoped
ON public.crm_contacts FOR SELECT TO authenticated
USING (public.crm_can_read_contact(company_id, assigned_user_id));

CREATE POLICY crm_contacts_insert_role_scoped
ON public.crm_contacts FOR INSERT TO authenticated
WITH CHECK (
  created_by = auth.uid()
  AND (
    public.crm_is_company_admin(company_id)
    OR (
      public.crm_is_staff_user(company_id)
      AND assigned_user_id = auth.uid()
    )
  )
  AND (
    assigned_user_id IS NULL
    OR EXISTS (
      SELECT 1
      FROM public.company_members AS membership
      WHERE membership.company_id = crm_contacts.company_id
        AND membership.user_id = crm_contacts.assigned_user_id
        AND membership.status = 'Active'::public.member_status
    )
  )
);

CREATE POLICY crm_contacts_update_owner_or_admin
ON public.crm_contacts FOR UPDATE TO authenticated
USING (public.crm_can_manage_contact(company_id, assigned_user_id))
WITH CHECK (
  public.crm_can_manage_contact(company_id, assigned_user_id)
  AND (
    public.crm_is_company_admin(company_id)
    OR assigned_user_id = auth.uid()
  )
  AND (
    assigned_user_id IS NULL
    OR EXISTS (
      SELECT 1
      FROM public.company_members AS membership
      WHERE membership.company_id = crm_contacts.company_id
        AND membership.user_id = crm_contacts.assigned_user_id
        AND membership.status = 'Active'::public.member_status
    )
  )
);

-- New CRM tables must receive the same restrictive MFA/session policy as the
-- existing CRM tables. This remains independent of the permissive role policy.
CREATE POLICY tsflow_mfa_aal2_gate
ON public.crm_contacts AS RESTRICTIVE FOR ALL TO authenticated
USING (
  private.current_authenticated_session_is_active((SELECT auth.uid()))
  AND (
    NOT private.user_mfa_needs_aal2((SELECT auth.uid()))
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
)
WITH CHECK (
  private.current_authenticated_session_is_active((SELECT auth.uid()))
  AND (
    NOT private.user_mfa_needs_aal2((SELECT auth.uid()))
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
);

-- Extend existing activity policies to account for contacts and assignees.
DROP POLICY IF EXISTS crm_activities_select_role_scoped ON public.crm_activities;
DROP POLICY IF EXISTS crm_activities_insert_role_scoped ON public.crm_activities;
DROP POLICY IF EXISTS crm_activities_update_role_scoped ON public.crm_activities;

CREATE POLICY crm_activities_select_role_scoped
ON public.crm_activities FOR SELECT TO authenticated
USING (
  (
    (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id))
    AND (
      (lead_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
      ))
      OR (customer_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.customers AS customer
        WHERE customer.id = crm_activities.customer_id
          AND customer.company_id = crm_activities.company_id
      ))
    )
  )
  OR (
    public.crm_is_staff_user(company_id)
    AND (
      (lead_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      ))
      OR (contact_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_contacts AS contact
        WHERE contact.id = crm_activities.contact_id
          AND contact.company_id = crm_activities.company_id
          AND contact.customer_id = crm_activities.customer_id
          AND contact.assigned_user_id = auth.uid()
      ))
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
      AND customer_id IS NULL
      AND contact_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
          AND (
            public.crm_is_company_admin(crm_activities.company_id)
            OR public.crm_is_finance_officer(crm_activities.company_id)
            OR (public.crm_is_staff_user(crm_activities.company_id) AND lead.assigned_user_id = auth.uid())
          )
      )
    )
    OR (
      lead_id IS NULL
      AND customer_id IS NOT NULL
      AND contact_id IS NULL
      AND (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id))
      AND EXISTS (
        SELECT 1 FROM public.customers AS customer
        WHERE customer.id = crm_activities.customer_id
          AND customer.company_id = crm_activities.company_id
      )
    )
    OR (
      lead_id IS NULL
      AND customer_id IS NOT NULL
      AND contact_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.crm_contacts AS contact
        WHERE contact.id = crm_activities.contact_id
          AND contact.company_id = crm_activities.company_id
          AND contact.customer_id = crm_activities.customer_id
          AND (
            public.crm_is_company_admin(crm_activities.company_id)
            OR public.crm_is_finance_officer(crm_activities.company_id)
            OR (public.crm_is_staff_user(crm_activities.company_id) AND contact.assigned_user_id = auth.uid())
          )
      )
    )
  )
  AND (
    assigned_user_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.company_members AS membership
      WHERE membership.company_id = crm_activities.company_id
        AND membership.user_id = crm_activities.assigned_user_id
        AND membership.status = 'Active'::public.member_status
    )
  )
  AND (
    public.crm_is_company_admin(company_id)
    OR assigned_user_id = auth.uid()
  )
);

CREATE POLICY crm_activities_update_role_scoped
ON public.crm_activities FOR UPDATE TO authenticated
USING (
  public.crm_is_company_admin(company_id)
  OR (public.crm_is_finance_officer(company_id) AND created_by = auth.uid())
  OR (
    public.crm_is_staff_user(company_id)
    AND assigned_user_id = auth.uid()
    AND (
      (lead_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id
          AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      ))
      OR (contact_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_contacts AS contact
        WHERE contact.id = crm_activities.contact_id
          AND contact.company_id = crm_activities.company_id
          AND contact.customer_id = crm_activities.customer_id
          AND contact.assigned_user_id = auth.uid()
      ))
    )
  )
)
WITH CHECK (
  (
    public.crm_is_company_admin(company_id)
    OR (
      public.crm_is_finance_officer(company_id)
      AND created_by = auth.uid()
      AND assigned_user_id = auth.uid()
    )
    OR (
      public.crm_is_staff_user(company_id)
      AND assigned_user_id = auth.uid()
      AND (
        (lead_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.crm_leads AS lead
          WHERE lead.id = crm_activities.lead_id
            AND lead.company_id = crm_activities.company_id
            AND lead.assigned_user_id = auth.uid()
        ))
        OR (contact_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.crm_contacts AS contact
          WHERE contact.id = crm_activities.contact_id
            AND contact.company_id = crm_activities.company_id
            AND contact.customer_id = crm_activities.customer_id
            AND contact.assigned_user_id = auth.uid()
        ))
      )
    )
  )
  AND (
    assigned_user_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.company_members AS membership
      WHERE membership.company_id = crm_activities.company_id
        AND membership.user_id = crm_activities.assigned_user_id
        AND membership.status = 'Active'::public.member_status
    )
  )
);

-- Conversion creates a distinct person/contact as well as the canonical
-- account. Customer duplicate detection remains exactly company-scoped.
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
  v_contact_id UUID;
  v_actor_id UUID := auth.uid();
  v_actor_name TEXT;
  v_match UUID;
  v_contact_assignee UUID;
  v_make_primary BOOLEAN;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT private.current_authenticated_session_is_active(v_actor_id)
     OR (
       private.user_mfa_needs_aal2(v_actor_id)
       AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2'
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'An active MFA-verified session is required';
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
    SELECT customer.id INTO v_customer_id
    FROM public.customers AS customer
    WHERE customer.id = p_existing_customer_id
      AND customer.company_id = v_lead.company_id;

    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'Selected customer does not belong to the lead company';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(v_lead.company_id::text, 0));

    SELECT customer.id INTO v_match
    FROM public.customers AS customer
    WHERE customer.company_id = v_lead.company_id
      AND (
        (
          NULLIF(btrim(v_lead.email), '') IS NOT NULL
          AND lower(btrim(customer.email)) = lower(btrim(v_lead.email))
        )
        OR (
          NULLIF(btrim(v_lead.tin), '') IS NOT NULL
          AND regexp_replace(upper(customer.tin), '[^A-Z0-9]', '', 'g')
            = regexp_replace(upper(v_lead.tin), '[^A-Z0-9]', '', 'g')
        )
        OR (
          NULLIF(btrim(v_lead.business_name), '') IS NOT NULL
          AND lower(btrim(regexp_replace(customer.name, '[[:space:]]+', ' ', 'g')))
            = lower(btrim(regexp_replace(v_lead.business_name, '[[:space:]]+', ' ', 'g')))
        )
      )
    ORDER BY customer.id
    LIMIT 1;

    IF v_match IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '23505',
        MESSAGE = 'A matching customer already exists; select that customer before conversion';
    END IF;

    INSERT INTO public.customers (
      company_id, name, email, phone, tin, status
    )
    VALUES (
      v_lead.company_id,
      COALESCE(NULLIF(btrim(v_lead.business_name), ''), btrim(v_lead.full_name)),
      NULLIF(btrim(v_lead.email), ''),
      NULLIF(btrim(v_lead.phone), ''),
      NULLIF(btrim(v_lead.tin), ''),
      'Active'::public.member_status
    )
    RETURNING id INTO v_customer_id;
  END IF;

  -- Serialize contact matching/creation for this account. If the lead's
  -- person already exists under the selected account (same normalized email),
  -- link to that contact instead of creating a duplicate.
  PERFORM 1
  FROM public.customers AS customer
  WHERE customer.id = v_customer_id
    AND customer.company_id = v_lead.company_id
  FOR UPDATE;

  SELECT contact.id INTO v_contact_id
  FROM public.crm_contacts AS contact
  WHERE contact.company_id = v_lead.company_id
    AND contact.customer_id = v_customer_id
    AND contact.is_active = true
    AND NULLIF(btrim(v_lead.email), '') IS NOT NULL
    AND lower(btrim(contact.email)) = lower(btrim(v_lead.email))
  ORDER BY contact.is_primary DESC, contact.id
  LIMIT 1
  FOR UPDATE;

  IF v_contact_id IS NULL THEN
    -- Keep ownership only when the lead's assignee still has an active
    -- membership in this same company.
    SELECT membership.user_id INTO v_contact_assignee
    FROM public.company_members AS membership
    WHERE membership.company_id = v_lead.company_id
      AND membership.user_id = v_lead.assigned_user_id
      AND membership.status = 'Active'::public.member_status;

    SELECT NOT EXISTS (
      SELECT 1
      FROM public.crm_contacts AS contact
      WHERE contact.company_id = v_lead.company_id
        AND contact.customer_id = v_customer_id
        AND contact.is_primary = true
        AND contact.is_active = true
    ) INTO v_make_primary;

    INSERT INTO public.crm_contacts (
      company_id,
      customer_id,
      full_name,
      email,
      phone,
      assigned_user_id,
      source_lead_id,
      is_primary,
      is_active,
      created_by
    )
    VALUES (
      v_lead.company_id,
      v_customer_id,
      btrim(v_lead.full_name),
      NULLIF(btrim(v_lead.email), ''),
      NULLIF(btrim(v_lead.phone), ''),
      v_contact_assignee,
      v_lead.id,
      v_make_primary,
      true,
      v_actor_id
    )
    RETURNING id INTO v_contact_id;
  ELSE
    -- A matched contact becomes primary only when the account has no active
    -- primary contact. Existing contact ownership and profile data are kept.
    SELECT NOT EXISTS (
      SELECT 1
      FROM public.crm_contacts AS contact
      WHERE contact.company_id = v_lead.company_id
        AND contact.customer_id = v_customer_id
        AND contact.is_primary = true
        AND contact.is_active = true
    ) INTO v_make_primary;

    IF v_make_primary THEN
      UPDATE public.crm_contacts
      SET is_primary = true
      WHERE id = v_contact_id
        AND company_id = v_lead.company_id;
    END IF;
  END IF;

  UPDATE public.crm_leads
  SET status = 'Converted',
      converted_customer_id = v_customer_id,
      converted_contact_id = v_contact_id,
      converted_at = now()
  WHERE id = v_lead.id;

  SELECT profile.display_name INTO v_actor_name
  FROM public.profiles AS profile
  WHERE profile.id = v_actor_id;

  INSERT INTO public.audit_logs (
    company_id, actor_id, actor_name, action, target, category
  )
  VALUES (
    v_lead.company_id,
    v_actor_id,
    v_actor_name,
    'CRM lead converted to customer',
    'Lead ' || v_lead.id::text
      || ' -> customer ' || v_customer_id::text
      || ' -> contact ' || v_contact_id::text,
    'Customer'::public.audit_category
  );

  RETURN jsonb_build_object(
    'lead_id', v_lead.id,
    'customer_id', v_customer_id,
    'contact_id', v_contact_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_convert_lead(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_convert_lead(UUID, UUID) TO authenticated;



-- Preserve existing converted leads by creating the individual contact from
-- the lead's own full_name/email/phone. Do not infer a person's identity from
-- the customer's business name or overwrite the canonical customer record.
WITH converted_leads AS (
  SELECT
    lead.*,
    row_number() OVER (
      PARTITION BY lead.company_id, lead.converted_customer_id
      ORDER BY lead.converted_at NULLS LAST, lead.created_at, lead.id
    ) AS customer_contact_rank
  FROM public.crm_leads AS lead
  WHERE lead.status = 'Converted'
    AND lead.converted_customer_id IS NOT NULL
    AND lead.converted_contact_id IS NULL
)
INSERT INTO public.crm_contacts (
  company_id,
  customer_id,
  full_name,
  email,
  phone,
  assigned_user_id,
  source_lead_id,
  is_primary,
  is_active,
  created_by
)
SELECT
  lead.company_id,
  lead.converted_customer_id,
  btrim(lead.full_name),
  NULLIF(btrim(lead.email), ''),
  NULLIF(btrim(lead.phone), ''),
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.company_members AS membership
      WHERE membership.company_id = lead.company_id
        AND membership.user_id = lead.assigned_user_id
        AND membership.status = 'Active'::public.member_status
    ) THEN lead.assigned_user_id
    ELSE NULL
  END,
  lead.id,
  lead.customer_contact_rank = 1,
  true,
  lead.created_by
FROM converted_leads AS lead;

UPDATE public.crm_leads AS lead
SET converted_contact_id = contact.id
FROM public.crm_contacts AS contact
WHERE contact.company_id = lead.company_id
  AND contact.source_lead_id = lead.id
  AND lead.status = 'Converted'
  AND lead.converted_contact_id IS NULL;

-- Retain existing activity ownership where a creator is known.
UPDATE public.crm_activities
SET assigned_user_id = created_by
WHERE assigned_user_id IS NULL
  AND created_by IS NOT NULL;

COMMIT;
