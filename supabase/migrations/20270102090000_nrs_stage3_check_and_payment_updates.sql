-- NRS stage 3: ask NRS about an invoice, settle sends whose result was never
-- confirmed, tell NRS about payments, and refresh the NRS lists on a schedule.
--
-- No existing row is changed by this migration. invoices.nrs_payment_status stays what
-- was signed; later changes are the confirmed rows in nrs_payment_updates.

CREATE TABLE public.nrs_invoice_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  irn text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('found', 'not_found', 'unclear')),
  http_status integer,
  nrs_payment_status text CHECK (nrs_payment_status IN ('PENDING', 'PARTIAL', 'PAID', 'REJECTED')),
  transmitted boolean,
  delivered boolean,
  message text CHECK (length(message) <= 1000),
  checked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX nrs_invoice_checks_invoice_idx ON public.nrs_invoice_checks (invoice_id, checked_at DESC);
CREATE INDEX nrs_invoice_checks_company_idx ON public.nrs_invoice_checks (company_id);

CREATE TABLE public.nrs_payment_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  irn text NOT NULL,
  payment_status text NOT NULL CHECK (payment_status IN ('PARTIAL', 'PAID')),
  -- The new installment. NRS takes no amount when the invoice is fully paid.
  amount numeric(20, 2),
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'confirmed', 'refused', 'unknown')),
  http_status integer,
  message text CHECK (length(message) <= 1000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((payment_status = 'PARTIAL') = (amount IS NOT NULL)),
  CHECK (amount IS NULL OR amount > 0)
);
CREATE INDEX nrs_payment_updates_invoice_idx ON public.nrs_payment_updates (invoice_id, created_at DESC);
CREATE INDEX nrs_payment_updates_company_idx ON public.nrs_payment_updates (company_id);
CREATE UNIQUE INDEX nrs_payment_updates_one_processing ON public.nrs_payment_updates (invoice_id) WHERE status = 'processing';

-- Members read them like the invoice itself. Only the server writes them.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['nrs_invoice_checks', 'nrs_payment_updates'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY "Members view" ON public.%I FOR SELECT TO authenticated USING (public.is_company_member((SELECT auth.uid()), company_id))', t);
    EXECUTE format('CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (private.current_authenticated_session_is_active((SELECT auth.uid())) AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> ''aal'') = ''aal2''))', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Save what NRS answered and, in the same step, settle what that answer proves.
--   found     + result unknown -> the invoice was signed.
--   not_found + result unknown -> it was not signed; it becomes Rejected, so it goes
--                                 back through "Fix and resend" with all its checks.
--   unclear                    -> nothing changes.
-- A signed invoice is never changed here, whatever NRS answers.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.nrs_record_invoice_check(
  _invoice_id uuid, _company_id uuid, _environment text, _irn text, _outcome text,
  _http_status integer, _payment_status text, _transmitted boolean, _delivered boolean,
  _message text, _checked_by uuid, _qr_code text, _qr_code_data text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_attempt public.nrs_submission_attempts%ROWTYPE;
  v_partials integer;
  v_result text := 'recorded';
BEGIN
  SELECT * INTO v_invoice FROM public.invoices i
  WHERE i.id = _invoice_id AND i.company_id = _company_id
  FOR UPDATE;
  IF NOT FOUND OR v_invoice.irn IS DISTINCT FROM _irn THEN
    RAISE EXCEPTION 'The invoice changed while NRS was being asked' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.nrs_invoice_checks (invoice_id, company_id, environment, irn, outcome, http_status,
    nrs_payment_status, transmitted, delivered, message, checked_by)
  VALUES (_invoice_id, _company_id, _environment, _irn, _outcome, _http_status,
    _payment_status, _transmitted, _delivered, left(_message, 1000), _checked_by);

  -- Settle a send whose result was never confirmed.
  SELECT * INTO v_attempt FROM public.nrs_submission_attempts a
  WHERE a.invoice_id = _invoice_id
    AND (a.status = 'unknown' OR (a.status = 'processing' AND a.started_at < now() - interval '10 minutes'))
  ORDER BY a.started_at DESC LIMIT 1;

  IF FOUND AND v_attempt.environment = _environment
     AND v_invoice.status::text IN ('Ready', 'Validated')
     AND v_invoice.nrs_signed_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.nrs_submission_attempts a WHERE a.invoice_id = _invoice_id
       AND (a.status = 'succeeded' OR (a.status = 'processing' AND a.id <> v_attempt.id))) THEN

    IF _outcome = 'found' THEN
      IF _qr_code IS NULL OR _qr_code_data IS NULL THEN
        RAISE EXCEPTION 'A signed invoice needs its QR code' USING ERRCODE = '23514';
      END IF;
      UPDATE public.nrs_submission_attempts a
      SET status = 'succeeded', irn = _irn, finished_at = coalesce(a.finished_at, now())
      WHERE a.invoice_id = _invoice_id AND a.status IN ('unknown', 'processing');
      UPDATE public.invoices i
      SET status = 'Signed', submission_status = 'signed',
          nrs_signed_at = coalesce(v_attempt.finished_at, v_attempt.started_at),
          submitted_at = coalesce(v_attempt.finished_at, v_attempt.started_at),
          qr_code = _qr_code, qr_code_data = _qr_code_data,
          submission_response = pg_catalog.jsonb_build_object('stage', 'nrs_check', 'outcome', 'signed',
            'message', 'NRS confirmed that it has this invoice')
      WHERE i.id = _invoice_id;
      v_result := 'signed';

    -- NRS may need a moment to list an invoice it has just signed.
    ELSIF _outcome = 'not_found' AND v_attempt.started_at < now() - interval '10 minutes' THEN
      UPDATE public.nrs_submission_attempts a
      SET status = 'failed', irn = _irn, finished_at = coalesce(a.finished_at, now())
      WHERE a.invoice_id = _invoice_id AND a.status IN ('unknown', 'processing');
      UPDATE public.invoices i
      SET status = 'Rejected', submission_status = 'rejected',
          submission_response = pg_catalog.jsonb_build_object('stage', 'nrs_check', 'outcome', 'not_signed',
            'message', 'NRS has no record of this invoice, so it was not signed. You can send it again.')
      WHERE i.id = _invoice_id;
      v_result := 'not_signed';
    END IF;

    IF v_result <> 'recorded' THEN
      INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
      VALUES (_company_id, _checked_by,
        coalesce((SELECT p.display_name FROM public.profiles p WHERE p.id = _checked_by), 'Company user'),
        CASE v_result WHEN 'signed' THEN 'NRS confirmed invoice was signed' ELSE 'NRS confirmed invoice was not signed' END,
        v_invoice.number, 'Invoice');
    END IF;
  END IF;

  -- Settle payment updates whose result was never confirmed. NRS does not say how much
  -- was paid, so a second or later part payment stays unknown until the invoice is paid.
  IF _outcome = 'found' AND _payment_status IS NOT NULL THEN
    UPDATE public.nrs_payment_updates u SET status = 'unknown', finished_at = now()
    WHERE u.invoice_id = _invoice_id AND u.status = 'processing' AND u.created_at < now() - interval '2 minutes';
    SELECT count(*) INTO v_partials FROM public.nrs_payment_updates u
    WHERE u.invoice_id = _invoice_id AND u.payment_status = 'PARTIAL' AND u.status IN ('confirmed', 'unknown');
    UPDATE public.nrs_payment_updates u
    SET status = CASE
          WHEN _payment_status = 'PAID' THEN 'confirmed'
          WHEN u.payment_status = 'PAID' THEN 'refused'
          WHEN _payment_status = 'PENDING' THEN 'refused'
          WHEN _payment_status = 'PARTIAL' AND v_partials = 1 THEN 'confirmed'
          ELSE u.status END
    WHERE u.invoice_id = _invoice_id AND u.status = 'unknown';
  END IF;

  RETURN v_result;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Work out the next payment message for NRS from the payments in the accounts, and
-- reserve it so that two people cannot send the same one.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.nrs_claim_payment_update(
  _invoice_id uuid, _company_id uuid, _environment text, _created_by uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_nrs text;
  v_told numeric;
  v_paid numeric;
  v_status text;
  v_amount numeric;
  v_id uuid;
BEGIN
  SELECT * INTO v_invoice FROM public.invoices i
  WHERE i.id = _invoice_id AND i.company_id = _company_id
  FOR UPDATE;
  IF NOT FOUND OR v_invoice.status::text NOT IN ('Signed', 'Confirmed') OR v_invoice.nrs_signed_at IS NULL OR v_invoice.irn IS NULL THEN
    RAISE EXCEPTION 'Only an invoice signed by NRS can have its payment updated' USING ERRCODE = '23514';
  END IF;

  UPDATE public.nrs_payment_updates u SET status = 'unknown', finished_at = now()
  WHERE u.invoice_id = _invoice_id AND u.status = 'processing' AND u.created_at < now() - interval '2 minutes';
  IF EXISTS (SELECT 1 FROM public.nrs_payment_updates u WHERE u.invoice_id = _invoice_id AND u.status = 'processing') THEN
    RAISE EXCEPTION 'A payment update is already being sent' USING ERRCODE = '23514';
  END IF;

  SELECT c.nrs_payment_status INTO v_nrs FROM public.nrs_invoice_checks c
  WHERE c.invoice_id = _invoice_id AND c.outcome = 'found' AND c.nrs_payment_status IS NOT NULL
  ORDER BY c.checked_at DESC LIMIT 1;
  IF v_invoice.nrs_payment_status IN ('PAID', 'REJECTED') OR v_nrs IN ('PAID', 'REJECTED')
     OR EXISTS (SELECT 1 FROM public.nrs_payment_updates u WHERE u.invoice_id = _invoice_id
       AND u.payment_status = 'PAID' AND u.status = 'confirmed') THEN
    RAISE EXCEPTION 'NRS already has a final payment status for this invoice' USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(sum(u.amount), 0) INTO v_told FROM public.nrs_payment_updates u
  WHERE u.invoice_id = _invoice_id AND u.payment_status = 'PARTIAL' AND u.status = 'confirmed';
  v_paid := round(coalesce(v_invoice.amount_paid, 0), 2);

  IF v_invoice.total > 0 AND v_paid >= round(v_invoice.total, 2) THEN
    v_status := 'PAID';
  ELSIF v_paid > v_told THEN
    v_status := 'PARTIAL';
    v_amount := v_paid - v_told;
  ELSE
    RAISE EXCEPTION 'There is no new payment to tell NRS about' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.nrs_payment_updates u WHERE u.invoice_id = _invoice_id AND u.status = 'unknown'
      AND (v_status = 'PARTIAL' OR u.payment_status = 'PAID')) THEN
    RAISE EXCEPTION 'The result of the last payment update is not known. Check with NRS first' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.nrs_payment_updates (invoice_id, company_id, environment, irn, payment_status, amount, created_by)
  VALUES (_invoice_id, _company_id, _environment, v_invoice.irn, v_status, v_amount, _created_by)
  RETURNING id INTO v_id;
  RETURN pg_catalog.jsonb_build_object('id', v_id, 'irn', v_invoice.irn, 'payment_status', v_status, 'amount', v_amount);
END;
$function$;

CREATE FUNCTION public.nrs_finish_payment_update(_id uuid, _status text, _http_status integer, _message text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF _status NOT IN ('confirmed', 'refused', 'unknown') THEN
    RAISE EXCEPTION 'Invalid payment update result';
  END IF;
  -- 'unknown' can become certain if a slow reply arrives after it was given up on.
  UPDATE public.nrs_payment_updates u
  SET status = _status, http_status = _http_status, message = left(_message, 1000), finished_at = now()
  WHERE u.id = _id AND u.status IN ('processing', 'unknown');
  IF NOT FOUND THEN RAISE EXCEPTION 'Active payment update not found'; END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Weekly refresh of the NRS lists. The address, keys and the company whose NRS keys are
-- used belong to the deployment, so they are read from Vault: nrs_lists_url,
-- nrs_lists_gateway_key, nrs_lists_secret, nrs_lists_company_id. Until all four exist
-- nothing is called.
-- ---------------------------------------------------------------------------
CREATE FUNCTION private.nrs_refresh_lists()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v jsonb;
BEGIN
  SELECT pg_catalog.jsonb_object_agg(s.name, s.decrypted_secret) INTO v
  FROM vault.decrypted_secrets s
  WHERE s.name IN ('nrs_lists_url', 'nrs_lists_gateway_key', 'nrs_lists_secret', 'nrs_lists_company_id');
  IF v IS NULL OR NOT (v ?& ARRAY['nrs_lists_url', 'nrs_lists_gateway_key', 'nrs_lists_secret', 'nrs_lists_company_id']) THEN
    RETURN false;
  END IF;
  PERFORM net.http_post(
    url := v ->> 'nrs_lists_url',
    body := '{}'::jsonb,
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (v ->> 'nrs_lists_gateway_key'),
      'x-nrs-lists-secret', v ->> 'nrs_lists_secret'),
    timeout_milliseconds := 150000);
  RETURN true;
END;
$function$;

-- The function called above proves itself with the shared secret and gets the company back.
CREATE FUNCTION public.nrs_lists_company_for_secret(_secret text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT c.decrypted_secret::uuid
  FROM vault.decrypted_secrets s
  JOIN vault.decrypted_secrets c ON c.name = 'nrs_lists_company_id'
  WHERE s.name = 'nrs_lists_secret'
    AND length(s.decrypted_secret) >= 32
    AND pg_catalog.sha256(pg_catalog.convert_to(s.decrypted_secret, 'UTF8')) = pg_catalog.sha256(pg_catalog.convert_to(_secret, 'UTF8'));
$function$;

REVOKE ALL ON FUNCTION public.nrs_record_invoice_check(uuid, uuid, text, text, text, integer, text, boolean, boolean, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_claim_payment_update(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_finish_payment_update(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_lists_company_for_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.nrs_refresh_lists() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nrs_record_invoice_check(uuid, uuid, text, text, text, integer, text, boolean, boolean, text, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_claim_payment_update(uuid, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_finish_payment_update(uuid, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_lists_company_for_secret(text) TO service_role;

SELECT cron.schedule('nrs-lists-refresh', '43 2 * * 0', 'select private.nrs_refresh_lists();');
