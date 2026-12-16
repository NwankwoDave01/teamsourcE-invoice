BEGIN;

-- =============================================================================
-- CRM Advanced Filters & Saved Views
-- Additive migration for company-scoped personal and shared saved views.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.crm_saved_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('leads', 'contacts', 'deals', 'activities')),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  visibility TEXT NOT NULL DEFAULT 'personal' CHECK (visibility IN ('personal', 'shared')),
  filters JSONB NOT NULL DEFAULT '{"version":1,"match":"all","conditions":[]}'::jsonb
    CHECK (jsonb_typeof(filters) = 'object' AND (filters ->> 'version') = '1'),
  columns JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(columns) = 'array'),
  sort JSONB NOT NULL DEFAULT '{"field":"created_at","direction":"desc"}'::jsonb
    CHECK (jsonb_typeof(sort) = 'object'),
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lookup index for loading personal + shared views per company & module
CREATE INDEX IF NOT EXISTS crm_saved_views_company_module_idx
  ON public.crm_saved_views (company_id, module_key, visibility, created_by);

-- Prevent duplicate view names within the same scope
CREATE UNIQUE INDEX IF NOT EXISTS crm_saved_views_personal_unique_name_idx
  ON public.crm_saved_views (company_id, module_key, created_by, lower(btrim(name)))
  WHERE visibility = 'personal';

CREATE UNIQUE INDEX IF NOT EXISTS crm_saved_views_shared_unique_name_idx
  ON public.crm_saved_views (company_id, module_key, lower(btrim(name)))
  WHERE visibility = 'shared';

DROP TRIGGER IF EXISTS trg_crm_saved_views_updated_at ON public.crm_saved_views;
CREATE TRIGGER trg_crm_saved_views_updated_at
  BEFORE UPDATE ON public.crm_saved_views
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Helper: any active CRM member in the company
CREATE OR REPLACE FUNCTION public.crm_is_member(_company_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.crm_is_company_admin(_company_id)
    OR public.crm_is_finance_officer(_company_id)
    OR public.crm_is_staff_user(_company_id)
  )
$$;

REVOKE ALL ON FUNCTION public.crm_is_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_is_member(UUID) TO authenticated;

-- Grants & RLS
REVOKE ALL ON public.crm_saved_views FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_saved_views TO authenticated;

ALTER TABLE public.crm_saved_views ENABLE ROW LEVEL SECURITY;

-- Enforce active session + MFA AAL2 gate matching all CRM tables
DROP POLICY IF EXISTS tsflow_mfa_aal2_gate ON public.crm_saved_views;
CREATE POLICY tsflow_mfa_aal2_gate ON public.crm_saved_views
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    private.current_authenticated_session_is_active(auth.uid())
    AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR (auth.jwt() ->> 'aal') = 'aal2')
  )
  WITH CHECK (
    private.current_authenticated_session_is_active(auth.uid())
    AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR (auth.jwt() ->> 'aal') = 'aal2')
  );

-- SELECT: personal views visible only to owner; shared views visible to active CRM members of same company
DROP POLICY IF EXISTS crm_saved_views_select_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_select_scoped ON public.crm_saved_views
  FOR SELECT
  TO authenticated
  USING (
    public.crm_is_member(company_id)
    AND (
      (visibility = 'personal' AND created_by = auth.uid())
      OR visibility = 'shared'
    )
  );

-- INSERT: personal views by any active CRM member for themselves; shared views by company_admin only
DROP POLICY IF EXISTS crm_saved_views_insert_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_insert_scoped ON public.crm_saved_views
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (updated_by IS NULL OR updated_by = auth.uid())
    AND public.crm_is_member(company_id)
    AND (
      visibility = 'personal'
      OR (visibility = 'shared' AND public.crm_is_company_admin(company_id))
    )
  );

-- UPDATE: personal views by owner only; shared views by company_admin only; immutable company_id & created_by
DROP POLICY IF EXISTS crm_saved_views_update_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_update_scoped ON public.crm_saved_views
  FOR UPDATE
  TO authenticated
  USING (
    public.crm_is_member(company_id)
    AND (
      (visibility = 'personal' AND created_by = auth.uid())
      OR (visibility = 'shared' AND public.crm_is_company_admin(company_id))
    )
  )
  WITH CHECK (
    public.crm_is_member(company_id)
    AND (updated_by IS NULL OR updated_by = auth.uid())
    AND (
      (visibility = 'personal' AND created_by = auth.uid())
      OR (visibility = 'shared' AND public.crm_is_company_admin(company_id))
    )
  );

-- Prevent changing ownership or company_id on update
CREATE OR REPLACE FUNCTION public.crm_saved_views_immutable_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'company_id cannot be changed on crm_saved_views' USING ERRCODE = '42501';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'created_by cannot be changed on crm_saved_views' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_saved_views_immutable_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_crm_saved_views_immutable ON public.crm_saved_views;
CREATE TRIGGER trg_crm_saved_views_immutable
  BEFORE UPDATE ON public.crm_saved_views
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_saved_views_immutable_guard();

-- DELETE: personal views by owner only; shared views by company_admin only
DROP POLICY IF EXISTS crm_saved_views_delete_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_delete_scoped ON public.crm_saved_views
  FOR DELETE
  TO authenticated
  USING (
    public.crm_is_member(company_id)
    AND (
      (visibility = 'personal' AND created_by = auth.uid())
      OR (visibility = 'shared' AND public.crm_is_company_admin(company_id))
    )
  );

COMMIT;
