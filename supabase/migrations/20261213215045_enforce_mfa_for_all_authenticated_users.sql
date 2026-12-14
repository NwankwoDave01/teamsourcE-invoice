BEGIN;

-- TS-Flow: make TOTP MFA mandatory for every authenticated account.
-- This supersedes the earlier pilot/cutoff behavior so pre-existing Auth
-- accounts, newly registered businesses, and invited users are all covered.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.mfa_rollout_config
    WHERE singleton = true
  ) THEN
    RAISE EXCEPTION 'MFA rollout configuration row is missing';
  END IF;

  UPDATE public.mfa_rollout_config
  SET phase = 'all', updated_by = NULL
  WHERE singleton = true;

  IF NOT EXISTS (
    SELECT 1
    FROM public.mfa_rollout_config
    WHERE singleton = true AND phase = 'all'
  ) THEN
    RAISE EXCEPTION 'Could not enable mandatory MFA for all authenticated accounts';
  END IF;
END;
$$;

COMMIT;
