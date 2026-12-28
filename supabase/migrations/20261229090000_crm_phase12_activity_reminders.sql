-- Phase 12: reminders for activities and lead follow-ups.
-- Additions only. No existing row, policy, invoice, NRS or accounting object is changed.
BEGIN;

-- How long before the due time to remind the assignee. NULL means no reminder, which is what every existing activity gets.
ALTER TABLE public.crm_activities
  ADD COLUMN remind_before_minutes INTEGER
    CONSTRAINT crm_activities_remind_before_minutes_check CHECK (remind_before_minutes IN (0, 5, 15, 30, 60, 120, 1440));
GRANT INSERT (remind_before_minutes), UPDATE (remind_before_minutes) ON public.crm_activities TO authenticated;

CREATE INDEX crm_activities_reminder_due_idx ON public.crm_activities (due_at)
  WHERE completed_at IS NULL AND remind_before_minutes IS NOT NULL;
CREATE INDEX crm_leads_follow_up_due_idx ON public.crm_leads (follow_up_at)
  WHERE follow_up_at IS NOT NULL;

-- Which due time each record was last reminded about, so moving it to a new time reminds again.
CREATE TABLE private.crm_sent_reminders (
  record_kind TEXT NOT NULL CHECK (record_kind IN ('activity', 'lead')),
  record_id UUID NOT NULL,
  remind_for TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (record_kind, record_id)
);
ALTER TABLE private.crm_sent_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.crm_sent_reminders FROM PUBLIC, anon, authenticated, service_role;

-- Runs every minute. Anything more than an hour late is left to the follow-up list instead of
-- alerting, so switching this on (or an outage) never releases a flood of old reminders.
CREATE FUNCTION private.crm_send_due_reminders()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_sent INTEGER;
BEGIN
  DELETE FROM private.crm_sent_reminders s WHERE s.remind_for < now() - interval '1 day';

  WITH due AS (
    SELECT 'activity'::TEXT AS record_kind, a.id AS record_id, a.due_at AS remind_for, a.company_id,
      COALESCE(a.assigned_user_id, a.created_by) AS recipient, a.subject AS title, a.activity_type AS label,
      CASE WHEN a.deal_id IS NOT NULL THEN '/app/crm/deals/' || a.deal_id
           WHEN a.lead_id IS NOT NULL THEN '/app/crm/leads/' || a.lead_id
           WHEN a.contact_id IS NOT NULL THEN '/app/crm/contacts/' || a.contact_id
           ELSE '/app/crm/accounts/' || a.customer_id END AS route
    FROM public.crm_activities a
    WHERE a.completed_at IS NULL AND a.remind_before_minutes IS NOT NULL
      AND a.due_at > now() - interval '1 hour' AND a.due_at <= now() + interval '1 day'
      AND a.due_at - make_interval(mins => a.remind_before_minutes) <= now()
    UNION ALL
    SELECT 'lead', l.id, l.follow_up_at, l.company_id, l.assigned_user_id,
      'Follow up with ' || COALESCE(NULLIF(btrim(l.business_name), ''), l.full_name), 'Lead', '/app/crm/leads/' || l.id
    FROM public.crm_leads l
    WHERE l.follow_up_at > now() - interval '1 hour' AND l.follow_up_at <= now()
      AND l.status NOT IN ('Converted', 'Unqualified')
  ), claimed AS (
    INSERT INTO private.crm_sent_reminders AS s (record_kind, record_id, remind_for)
    SELECT d.record_kind, d.record_id, d.remind_for FROM due d
    WHERE EXISTS (SELECT 1 FROM public.company_members m
      WHERE m.company_id = d.company_id AND m.user_id = d.recipient AND m.status = 'Active')
    ON CONFLICT (record_kind, record_id) DO UPDATE SET remind_for = EXCLUDED.remind_for
      WHERE s.remind_for IS DISTINCT FROM EXCLUDED.remind_for
    RETURNING s.record_kind, s.record_id
  ), sent AS (
    INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
    SELECT d.company_id, d.recipient, d.title,
      d.label || ' · ' || CASE
        WHEN t.minutes <= 0 THEN 'due now'
        WHEN t.minutes = 1 THEN 'due in 1 minute'
        WHEN t.minutes < 60 THEN 'due in ' || t.minutes || ' minutes'
        WHEN t.minutes < 90 THEN 'due in 1 hour'
        WHEN t.minutes < 1410 THEN 'due in ' || round(t.minutes / 60.0) || ' hours'
        ELSE 'due in 1 day' END,
      d.route, 'reminder'
    FROM due d
    JOIN claimed c USING (record_kind, record_id)
    -- Rounded up, so a "15 minutes before" reminder sent a few seconds late still says 15.
    CROSS JOIN LATERAL (SELECT ceil(extract(epoch FROM d.remind_for - now()) / 60)::INTEGER AS minutes) t
    RETURNING 1
  )
  SELECT count(*) INTO v_sent FROM sent;
  RETURN v_sent;
END $$;
REVOKE ALL ON FUNCTION private.crm_send_due_reminders() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  v_job BIGINT;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'crm-reminders' LOOP
    PERFORM cron.unschedule(v_job);
  END LOOP;
  PERFORM cron.schedule('crm-reminders', '* * * * *', 'select private.crm_send_due_reminders();');
END $$;

COMMIT;
