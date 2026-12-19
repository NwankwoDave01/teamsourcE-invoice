BEGIN;

-- Evaluate stable session/MFA checks once per statement rather than once per
-- row, while preserving the restrictive authenticated-session gate.
ALTER POLICY crm_pipeline_board_preferences_mfa_gate
ON public.crm_pipeline_board_preferences
USING (
  (SELECT private.current_authenticated_session_is_active((SELECT auth.uid())))
  AND (
    NOT (SELECT private.user_mfa_needs_aal2((SELECT auth.uid())))
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
)
WITH CHECK (
  (SELECT private.current_authenticated_session_is_active((SELECT auth.uid())))
  AND (
    NOT (SELECT private.user_mfa_needs_aal2((SELECT auth.uid())))
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
);

ALTER POLICY crm_pipeline_stage_requirements_mfa_gate
ON public.crm_pipeline_stage_requirements
USING (
  (SELECT private.current_authenticated_session_is_active((SELECT auth.uid())))
  AND (
    NOT (SELECT private.user_mfa_needs_aal2((SELECT auth.uid())))
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
)
WITH CHECK (
  (SELECT private.current_authenticated_session_is_active((SELECT auth.uid())))
  AND (
    NOT (SELECT private.user_mfa_needs_aal2((SELECT auth.uid())))
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
);

-- Composite index covers both tenant/pipeline foreign-key relationships.
CREATE INDEX IF NOT EXISTS crm_pipeline_stage_requirements_scope_idx
ON public.crm_pipeline_stage_requirements (company_id, pipeline_id, stage_id);

COMMIT;