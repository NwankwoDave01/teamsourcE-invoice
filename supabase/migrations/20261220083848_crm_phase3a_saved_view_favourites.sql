BEGIN;

-- Phase 3A correction: the filter engine emits version 2 when a saved filter
-- contains nested ALL/ANY groups. The original Phase 3 saved-view constraint
-- accepted version 1 only, which made those otherwise-valid views impossible
-- to persist. Preserve legacy v1 filters and permit v2 nested groups.
ALTER TABLE public.crm_saved_views
  DROP CONSTRAINT IF EXISTS crm_saved_views_filters_check;

ALTER TABLE public.crm_saved_views
  ADD CONSTRAINT crm_saved_views_filters_version_check
  CHECK (
    jsonb_typeof(filters) = 'object'
    AND (filters ->> 'version') IN ('1', '2')
  );

-- A composite candidate key is required so a saved-view preference cannot
-- reference a view belonging to a different company.
CREATE UNIQUE INDEX IF NOT EXISTS crm_saved_views_company_id_id_uq
  ON public.crm_saved_views (company_id, id);

-- A row represents one user's personal favourite of one saved view. This is
-- deliberately separate from crm_saved_views: favouriting a shared view must
-- never favourite it for every member of the company.
CREATE TABLE public.crm_saved_view_preferences (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  saved_view_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_saved_view_preferences_pkey
    PRIMARY KEY (company_id, user_id, saved_view_id),
  CONSTRAINT crm_saved_view_preferences_saved_view_company_fkey
    FOREIGN KEY (company_id, saved_view_id)
    REFERENCES public.crm_saved_views(company_id, id)
    ON DELETE CASCADE
);

CREATE INDEX crm_saved_view_preferences_view_fk_idx
  ON public.crm_saved_view_preferences (company_id, saved_view_id);

ALTER TABLE public.crm_saved_view_preferences ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.crm_saved_view_preferences FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.crm_saved_view_preferences TO authenticated, service_role;

-- Apply the same active-session and MFA gate required by the other CRM tables.
CREATE POLICY tsflow_mfa_aal2_gate
ON public.crm_saved_view_preferences AS RESTRICTIVE FOR ALL TO authenticated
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

-- A user can only inspect their own preference rows, and only while the
-- corresponding saved view is still visible to them under crm_saved_views RLS.
CREATE POLICY crm_saved_view_preferences_select_own
ON public.crm_saved_view_preferences FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND public.crm_is_member(company_id)
  AND EXISTS (
    SELECT 1
    FROM public.crm_saved_views AS saved_view
    WHERE saved_view.id = crm_saved_view_preferences.saved_view_id
      AND saved_view.company_id = crm_saved_view_preferences.company_id
  )
);

CREATE POLICY crm_saved_view_preferences_insert_own
ON public.crm_saved_view_preferences FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND public.crm_is_member(company_id)
  AND EXISTS (
    SELECT 1
    FROM public.crm_saved_views AS saved_view
    WHERE saved_view.id = crm_saved_view_preferences.saved_view_id
      AND saved_view.company_id = crm_saved_view_preferences.company_id
  )
);

CREATE POLICY crm_saved_view_preferences_delete_own
ON public.crm_saved_view_preferences FOR DELETE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND public.crm_is_member(company_id)
  AND EXISTS (
    SELECT 1
    FROM public.crm_saved_views AS saved_view
    WHERE saved_view.id = crm_saved_view_preferences.saved_view_id
      AND saved_view.company_id = crm_saved_view_preferences.company_id
  )
);

-- Assert the effective ACL, including inherited/default grants, is narrow.
DO $$
DECLARE
  _role text;
BEGIN
  FOREACH _role IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    IF NOT (
      has_table_privilege(_role, 'public.crm_saved_view_preferences', 'SELECT')
      AND has_table_privilege(_role, 'public.crm_saved_view_preferences', 'INSERT')
      AND has_table_privilege(_role, 'public.crm_saved_view_preferences', 'DELETE')
    ) THEN
      RAISE EXCEPTION 'Expected favourite preference privileges are missing for %.', _role;
    END IF;

    IF has_table_privilege(_role, 'public.crm_saved_view_preferences', 'UPDATE')
      OR has_table_privilege(_role, 'public.crm_saved_view_preferences', 'TRUNCATE')
      OR has_table_privilege(_role, 'public.crm_saved_view_preferences', 'REFERENCES')
      OR has_table_privilege(_role, 'public.crm_saved_view_preferences', 'TRIGGER')
      OR has_table_privilege(_role, 'public.crm_saved_view_preferences', 'MAINTAIN') THEN
      RAISE EXCEPTION 'Excess privileges remain for % on saved-view preferences.', _role;
    END IF;
  END LOOP;

  IF has_table_privilege('anon', 'public.crm_saved_view_preferences', 'SELECT')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'INSERT')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'UPDATE')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'DELETE')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'TRUNCATE')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'REFERENCES')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'TRIGGER')
    OR has_table_privilege('anon', 'public.crm_saved_view_preferences', 'MAINTAIN') THEN
    RAISE EXCEPTION 'Anonymous privileges remain on saved-view preferences.';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
