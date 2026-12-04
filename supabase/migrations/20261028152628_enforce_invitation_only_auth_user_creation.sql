DO $migration$
DECLARE
  v_definition text;
  v_old text := '  INSERT INTO public.profiles (id, display_name)';
  v_new text := '  IF v_invitation_id IS NULL THEN
    RAISE EXCEPTION ''Account creation requires a valid pending company invitation.''
      USING ERRCODE = ''42501'';
  END IF;

  INSERT INTO public.profiles (id, display_name)';
BEGIN
  SELECT pg_get_functiondef('public.handle_new_user()'::regprocedure)
    INTO v_definition;

  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'Expected public.handle_new_user() trigger function was not found';
  END IF;

  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected profile-insert anchor not found; migration aborted without changes';
  END IF;

  IF position(v_old IN substring(v_definition FROM position(v_old IN v_definition) + length(v_old))) > 0 THEN
    RAISE EXCEPTION 'Profile-insert anchor appears more than once; migration aborted without changes';
  END IF;

  v_definition := replace(v_definition, v_old, v_new);
  EXECUTE v_definition;
END
$migration$;;
