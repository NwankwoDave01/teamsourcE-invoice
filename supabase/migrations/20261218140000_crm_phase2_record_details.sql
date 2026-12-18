-- TS-Flow CRM Phase 2: record details, deal-linked activities and unified deal timeline.
-- Additive migration. Preserves existing CRM records, role contracts and the MFA gate.

BEGIN;

-- A deal-linked activity must remain tied to the deal's company and customer account.
ALTER TABLE public.crm_deals
  ADD CONSTRAINT crm_deals_company_id_id_account_id_key UNIQUE (company_id, id, account_id);

ALTER TABLE public.crm_activities
  ADD COLUMN deal_id uuid;

ALTER TABLE public.crm_activities
  ADD CONSTRAINT crm_activities_deal_account_fkey
  FOREIGN KEY (company_id, deal_id, customer_id)
  REFERENCES public.crm_deals (company_id, id, account_id)
  ON DELETE CASCADE;

ALTER TABLE public.crm_activities
  DROP CONSTRAINT IF EXISTS crm_activities_one_subject;

ALTER TABLE public.crm_activities
  ADD CONSTRAINT crm_activities_one_subject CHECK (
    (lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND deal_id IS NULL)
    OR (lead_id IS NULL AND customer_id IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS crm_activities_company_deal_created_idx
  ON public.crm_activities (company_id, deal_id, created_at DESC)
  WHERE deal_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_activities_company_lead_open_due_idx
  ON public.crm_activities (company_id, lead_id, due_at)
  WHERE lead_id IS NOT NULL AND completed_at IS NULL AND due_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_activities_company_deal_open_due_idx
  ON public.crm_activities (company_id, deal_id, due_at)
  WHERE deal_id IS NOT NULL AND completed_at IS NULL AND due_at IS NOT NULL;

-- Allow the authenticated application to create, but not re-parent, a deal activity.
GRANT INSERT (deal_id) ON public.crm_activities TO authenticated;

-- Keep all prior role behavior and extend it for deal-owned records.
-- The existing restrictive tsflow_mfa_aal2_gate policy is deliberately untouched.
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
        WHERE lead.id = crm_activities.lead_id AND lead.company_id = crm_activities.company_id
      ))
      OR (customer_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.customers AS customer
        WHERE customer.id = crm_activities.customer_id AND customer.company_id = crm_activities.company_id
      ))
    )
  )
  OR (
    public.crm_is_staff_user(company_id)
    AND (
      (lead_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      ))
      OR (contact_id IS NOT NULL AND deal_id IS NULL AND EXISTS (
        SELECT 1 FROM public.crm_contacts AS contact
        WHERE contact.id = crm_activities.contact_id
          AND contact.company_id = crm_activities.company_id
          AND contact.customer_id = crm_activities.customer_id
          AND contact.assigned_user_id = auth.uid()
      ))
    )
  )
  OR (
    deal_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.crm_deals AS deal
      WHERE deal.id = crm_activities.deal_id
        AND deal.company_id = crm_activities.company_id
        AND deal.account_id = crm_activities.customer_id
        AND public.crm_can_read_deal(deal.company_id, deal.owner_id)
    )
  )
);

CREATE POLICY crm_activities_insert_role_scoped
ON public.crm_activities FOR INSERT TO authenticated
WITH CHECK (
  created_by = auth.uid()
  AND (
    assigned_user_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.company_members AS membership
      WHERE membership.company_id = crm_activities.company_id
        AND membership.user_id = crm_activities.assigned_user_id
        AND membership.status = 'Active'::public.member_status
    )
  )
  AND (public.crm_is_company_admin(company_id) OR assigned_user_id = auth.uid())
  AND (
    (
      lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND deal_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.crm_leads AS lead
        WHERE lead.id = crm_activities.lead_id AND lead.company_id = crm_activities.company_id
          AND (
            public.crm_is_company_admin(lead.company_id)
            OR public.crm_is_finance_officer(lead.company_id)
            OR (public.crm_is_staff_user(lead.company_id) AND lead.assigned_user_id = auth.uid())
          )
      )
    )
    OR (
      lead_id IS NULL AND customer_id IS NOT NULL AND contact_id IS NULL
      AND (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id))
      AND EXISTS (
        SELECT 1 FROM public.customers AS customer
        WHERE customer.id = crm_activities.customer_id AND customer.company_id = crm_activities.company_id
      )
    )
    OR (
      lead_id IS NULL AND customer_id IS NOT NULL AND contact_id IS NOT NULL AND deal_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.crm_contacts AS contact
        WHERE contact.id = crm_activities.contact_id
          AND contact.company_id = crm_activities.company_id
          AND contact.customer_id = crm_activities.customer_id
          AND (
            public.crm_is_company_admin(contact.company_id)
            OR public.crm_is_finance_officer(contact.company_id)
            OR (public.crm_is_staff_user(contact.company_id) AND contact.assigned_user_id = auth.uid())
          )
      )
    )
    OR (
      deal_id IS NOT NULL AND lead_id IS NULL AND customer_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.crm_deals AS deal
        WHERE deal.id = crm_activities.deal_id
          AND deal.company_id = crm_activities.company_id
          AND deal.account_id = crm_activities.customer_id
          AND public.crm_can_read_deal(deal.company_id, deal.owner_id)
      )
    )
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
        WHERE lead.id = crm_activities.lead_id AND lead.company_id = crm_activities.company_id
          AND lead.assigned_user_id = auth.uid()
      ))
      OR (contact_id IS NOT NULL AND deal_id IS NULL AND EXISTS (
        SELECT 1 FROM public.crm_contacts AS contact
        WHERE contact.id = crm_activities.contact_id
          AND contact.company_id = crm_activities.company_id
          AND contact.customer_id = crm_activities.customer_id
          AND contact.assigned_user_id = auth.uid()
      ))
      OR (deal_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.crm_deals AS deal
        WHERE deal.id = crm_activities.deal_id
          AND deal.company_id = crm_activities.company_id
          AND deal.account_id = crm_activities.customer_id
          AND public.crm_can_manage_deal(deal.company_id, deal.owner_id)
      ))
    )
  )
)
WITH CHECK (
  (assigned_user_id IS NULL OR EXISTS (
    SELECT 1 FROM public.company_members AS membership
    WHERE membership.company_id = crm_activities.company_id
      AND membership.user_id = crm_activities.assigned_user_id
      AND membership.status = 'Active'::public.member_status
  ))
  AND (
    public.crm_is_company_admin(company_id)
    OR (public.crm_is_finance_officer(company_id) AND created_by = auth.uid() AND assigned_user_id = auth.uid())
    OR (
      public.crm_is_staff_user(company_id)
      AND assigned_user_id = auth.uid()
      AND (
        (lead_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.crm_leads AS lead
          WHERE lead.id = crm_activities.lead_id AND lead.company_id = crm_activities.company_id
            AND lead.assigned_user_id = auth.uid()
        ))
        OR (contact_id IS NOT NULL AND deal_id IS NULL AND EXISTS (
          SELECT 1 FROM public.crm_contacts AS contact
          WHERE contact.id = crm_activities.contact_id
            AND contact.company_id = crm_activities.company_id
            AND contact.customer_id = crm_activities.customer_id
            AND contact.assigned_user_id = auth.uid()
        ))
        OR (deal_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.crm_deals AS deal
          WHERE deal.id = crm_activities.deal_id
            AND deal.company_id = crm_activities.company_id
            AND deal.account_id = crm_activities.customer_id
            AND public.crm_can_manage_deal(deal.company_id, deal.owner_id)
        ))
      )
    )
  )
);

-- Expand the existing search view with deal context; preserve its prior columns and order.
CREATE OR REPLACE VIEW public.crm_activities_search
WITH (security_invoker = true)
AS
SELECT
  activity.id,
  activity.company_id,
  activity.lead_id,
  activity.customer_id,
  activity.activity_type,
  activity.subject,
  activity.details,
  activity.due_at,
  activity.completed_at,
  activity.created_by,
  activity.created_at,
  activity.updated_at,
  activity.contact_id,
  activity.assigned_user_id,
  lead.business_name AS lead_business_name,
  lead.full_name AS lead_name,
  contact.full_name AS contact_name,
  customer.name AS customer_name,
  activity.deal_id,
  deal.title AS deal_title
FROM public.crm_activities AS activity
LEFT JOIN public.crm_leads AS lead
  ON lead.id = activity.lead_id AND lead.company_id = activity.company_id
LEFT JOIN public.crm_contacts AS contact
  ON contact.id = activity.contact_id AND contact.company_id = activity.company_id
LEFT JOIN public.customers AS customer
  ON customer.id = activity.customer_id AND customer.company_id = activity.company_id
LEFT JOIN public.crm_deals AS deal
  ON deal.id = activity.deal_id AND deal.company_id = activity.company_id;

-- One read-only chronological source for deal activities and stage transition history.
CREATE OR REPLACE VIEW public.crm_deal_timeline
WITH (security_invoker = true)
AS
SELECT
  activity.id AS event_id,
  'activity'::text AS event_type,
  activity.company_id,
  activity.deal_id,
  activity.created_at AS occurred_at,
  activity.created_by AS actor_id,
  activity.activity_type,
  activity.subject,
  activity.details,
  activity.due_at,
  activity.completed_at,
  NULL::uuid AS from_stage_id,
  NULL::uuid AS to_stage_id,
  NULL::text AS change_reason
FROM public.crm_activities AS activity
WHERE activity.deal_id IS NOT NULL
UNION ALL
SELECT
  history.id AS event_id,
  'stage_change'::text AS event_type,
  history.company_id,
  history.deal_id,
  history.changed_at AS occurred_at,
  history.changed_by AS actor_id,
  NULL::text AS activity_type,
  NULL::text AS subject,
  NULL::text AS details,
  NULL::timestamptz AS due_at,
  NULL::timestamptz AS completed_at,
  history.from_stage_id,
  history.to_stage_id,
  history.change_reason
FROM public.crm_deal_stage_history AS history;

REVOKE ALL ON public.crm_deal_timeline FROM PUBLIC, anon;
GRANT SELECT ON public.crm_deal_timeline TO authenticated;


-- deal_id is write-on-insert only. This trigger makes that rule explicit even if
-- a future grant accidentally adds table-level UPDATE privilege.
CREATE OR REPLACE FUNCTION public.crm_prevent_activity_deal_reparent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  IF NEW.deal_id IS DISTINCT FROM OLD.deal_id THEN
    RAISE EXCEPTION 'An activity cannot be moved to or from a deal after it has been created.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_prevent_activity_deal_reparent() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_activities_prevent_deal_reparent ON public.crm_activities;
CREATE TRIGGER crm_activities_prevent_deal_reparent
BEFORE UPDATE OF deal_id
ON public.crm_activities
FOR EACH ROW
EXECUTE FUNCTION public.crm_prevent_activity_deal_reparent();

COMMIT;