
CREATE OR REPLACE FUNCTION public.tenant_admin_accept_invitation(
  p_user_id uuid,
  p_email text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_invitation public.company_invitations%ROWTYPE;
  v_user_email text;
  v_invited_at timestamptz;
  v_updated_count integer;
BEGIN
  SELECT lower(email), invited_at INTO v_user_email, v_invited_at
  FROM auth.users
  WHERE id = p_user_id;

  IF NOT FOUND OR v_user_email IS DISTINCT FROM lower(trim(p_email)) OR v_invited_at IS NULL THEN
    RAISE EXCEPTION 'This account does not have a valid invitation to accept';
  END IF;

  SELECT * INTO v_invitation
  FROM public.company_invitations
  WHERE lower(email) = v_user_email
    AND status = 'pending'
    AND expires_at > now()
  ORDER BY created_at
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'accepted', false, 'message', 'No pending invitation');
  END IF;

  UPDATE public.company_members
  SET status = 'Active', last_active_at = now()
  WHERE company_id = v_invitation.company_id
    AND user_id = p_user_id
    AND status = 'Invited';
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  IF v_updated_count <> 1 THEN
    RAISE EXCEPTION 'Pending invited membership was not found; access was not granted';
  END IF;

  UPDATE public.company_invitations
  SET status = 'accepted', accepted_at = now(), accepted_user_id = p_user_id
  WHERE id = v_invitation.id AND status = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation state changed; no access was granted';
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'accepted', true,
    'company_id', v_invitation.company_id, 'role', v_invitation.role
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.tenant_admin_accept_invitation(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_admin_accept_invitation(uuid, text) TO service_role;
;
