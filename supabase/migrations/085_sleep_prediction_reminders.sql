-- Nap and bedtime reminders follow the app's prediction card.
--
-- The server used to work out the reminder time on its own, so it often differed from the card and
-- never sent a bedtime reminder after night start. Now the app saves the time and type its card
-- shows, and the server sends one reminder at that time. Without a saved prediction the server
-- keeps the old calculation, so older app versions are unchanged.
--
-- A separate table, because phones listen live to wake_window_preferences and would all reload
-- their sleep settings on every saved prediction.
--
-- Which method is used, per baby:
--   * no row: no phone saves predictions, old method;
--   * a row: the saved prediction, or nothing when the card shows none;
--   * old method again when the newest sleep is unknown to the row and was logged by someone whose
--     app never saved a prediction, or when no phone has saved for 24 hours (the app saves at
--     least every 12 hours while it is used). Never for a baby under two months with a row.
--
-- Deploy order: this migration, then the check-wake-window-reminders function, then the app.
-- Until an app saves a prediction nothing changes, so there is no starting value to fill in.
--
-- Undo: redeploy the previous check-wake-window-reminders function, run
-- get_due_wake_window_reminders from migration 063 (CREATE OR REPLACE keeps the access rules set
-- here), then:
--   DROP FUNCTION IF EXISTS public.release_sleep_prediction_reminder(uuid, timestamptz);
--   DROP FUNCTION IF EXISTS public.claim_sleep_prediction_reminder(uuid, timestamptz);
--   DROP FUNCTION IF EXISTS public.get_due_sleep_prediction_reminders();
--   DROP FUNCTION IF EXISTS public.save_sleep_prediction(uuid, text, timestamptz, uuid, timestamptz, integer);
--   DROP FUNCTION IF EXISTS public.knows_latest_sleep(uuid, timestamptz, integer);
--   DROP TABLE IF EXISTS public.sleep_prediction_reminders;
-- Apps that still try to save get an error they ignore, and every household is back on the old
-- method.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.sleep_prediction_reminders (
  baby_id UUID PRIMARY KEY REFERENCES public.babies(id) ON DELETE CASCADE,
  -- Both NULL when the card shows no prediction.
  kind TEXT CHECK (kind IN ('nap', 'bedtime')),
  predicted_at TIMESTAMPTZ,
  -- The newest sleep the phone knew, and how many ended in the 24 hours up to it.
  last_sleep_id UUID,
  last_sleep_ended_at TIMESTAMPTZ,
  recent_sleep_count INTEGER NOT NULL DEFAULT 0,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Everyone whose app has saved a prediction for this baby.
  saved_by UUID[] NOT NULL DEFAULT '{}',
  notified_kind TEXT,
  notified_predicted_at TIMESTAMPTZ,
  notified_sleep_id UUID,
  notified_at TIMESTAMPTZ,
  CHECK ((kind IS NULL) = (predicted_at IS NULL))
);

ALTER TABLE public.sleep_prediction_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sleep_prediction_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sleep_prediction_reminders TO authenticated;
GRANT INSERT (baby_id, kind, predicted_at, last_sleep_id, last_sleep_ended_at, recent_sleep_count, saved_at, saved_by),
      UPDATE (baby_id, kind, predicted_at, last_sleep_id, last_sleep_ended_at, recent_sleep_count, saved_at, saved_by)
  ON public.sleep_prediction_reminders TO authenticated;
GRANT ALL ON public.sleep_prediction_reminders TO service_role;

DROP POLICY IF EXISTS "Household members can manage sleep predictions" ON public.sleep_prediction_reminders;
CREATE POLICY "Household members can manage sleep predictions" ON public.sleep_prediction_reminders
  FOR ALL TO authenticated
  USING (baby_id IN (
    SELECT b.id FROM public.babies b JOIN public.users u ON b.household_id = u.household_id WHERE u.id = auth.uid()
  ))
  WITH CHECK (baby_id IN (
    SELECT b.id FROM public.babies b JOIN public.users u ON b.household_id = u.household_id WHERE u.id = auth.uid()
  ));

-- False when the server has a sleep the phone did not know when it made its prediction. Compares
-- the sleeps themselves, not clocks, so it holds for wrong phone clocks and for a phone that saves
-- its prediction before its own sleep has reached the server. One second covers lost microseconds.
CREATE OR REPLACE FUNCTION public.knows_latest_sleep(
  p_baby_id UUID, p_last_sleep_ended_at TIMESTAMPTZ, p_recent_sleep_count INTEGER
) RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM sleep_sessions s
    WHERE s.baby_id = p_baby_id AND s.deleted = false
      AND s.ended_at > COALESCE(p_last_sleep_ended_at, '-infinity') + interval '1 second'
  ) AND (
    SELECT count(*) FROM sleep_sessions s
    WHERE s.baby_id = p_baby_id AND s.deleted = false
      AND date_trunc('milliseconds', s.ended_at) > p_last_sleep_ended_at - interval '24 hours'
      AND s.ended_at > p_last_sleep_ended_at - interval '25 hours'
  ) <= p_recent_sleep_count;
$$;

-- Called by the app. Returns false, and changes nothing, when the phone has missed a sleep, so an
-- outdated phone cannot replace the prediction of an up-to-date one.
CREATE OR REPLACE FUNCTION public.save_sleep_prediction(
  p_baby_id UUID, p_kind TEXT, p_predicted_at TIMESTAMPTZ,
  p_last_sleep_id UUID, p_last_sleep_ended_at TIMESTAMPTZ, p_recent_sleep_count INTEGER
) RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT knows_latest_sleep(p_baby_id, p_last_sleep_ended_at, p_recent_sleep_count) THEN
    RETURN false;
  END IF;

  INSERT INTO sleep_prediction_reminders AS sp
    (baby_id, kind, predicted_at, last_sleep_id, last_sleep_ended_at, recent_sleep_count, saved_at, saved_by)
  VALUES
    (p_baby_id, p_kind, p_predicted_at, p_last_sleep_id, p_last_sleep_ended_at, p_recent_sleep_count, now(), ARRAY[auth.uid()])
  ON CONFLICT (baby_id) DO UPDATE SET
    kind = EXCLUDED.kind,
    predicted_at = EXCLUDED.predicted_at,
    last_sleep_id = EXCLUDED.last_sleep_id,
    last_sleep_ended_at = EXCLUDED.last_sleep_ended_at,
    recent_sleep_count = EXCLUDED.recent_sleep_count,
    saved_at = EXCLUDED.saved_at,
    saved_by = CASE WHEN auth.uid() = ANY (sp.saved_by) THEN sp.saved_by ELSE sp.saved_by || auth.uid() END;
  RETURN true;
END;
$$;

-- Predictions whose time has come. Tried for 15 minutes, like the old method.
CREATE OR REPLACE FUNCTION public.get_due_sleep_prediction_reminders()
RETURNS TABLE (
  baby_id UUID,
  baby_name TEXT,
  kind TEXT,
  predicted_at TIMESTAMPTZ,
  device_token TEXT,
  is_sandbox BOOLEAN
) LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT sp.baby_id, b.name, sp.kind, sp.predicted_at, upt.device_token, upt.is_sandbox
  FROM sleep_prediction_reminders sp
  JOIN wake_window_preferences wwp ON wwp.baby_id = sp.baby_id AND wwp.enabled = true
  JOIN babies b ON b.id = sp.baby_id AND b.deleted = false
  JOIN users u ON u.household_id = b.household_id
  JOIN user_push_tokens upt ON upt.user_id = u.id AND upt.device_token IS NOT NULL
  WHERE sp.predicted_at <= NOW()
    AND sp.predicted_at > NOW() - interval '15 minutes'
    AND sp.saved_at > NOW() - interval '24 hours'
    -- One reminder per wake-up. After a nap reminder the same wake-up can still get its bedtime.
    AND (sp.notified_at IS NULL OR (
      sp.predicted_at > sp.notified_predicted_at + interval '15 minutes'
      AND (sp.notified_sleep_id IS DISTINCT FROM sp.last_sleep_id
           OR (sp.notified_kind = 'nap' AND sp.kind = 'bedtime'))
    ))
    -- Already reminded by the old method, before this phone was updated or while it was unused.
    AND NOT COALESCE(
      wwp.last_notified_at >= sp.last_sleep_ended_at
      AND wwp.last_notified_at > COALESCE(sp.notified_at, '-infinity'), false)
    AND NOT EXISTS (
      SELECT 1 FROM active_timers at
      WHERE at.baby_id = sp.baby_id AND at.activity_type = 'sleep'
    )
    AND knows_latest_sleep(sp.baby_id, sp.last_sleep_ended_at, sp.recent_sleep_count);
$$;

-- Marks a due prediction as notified. True for exactly one of several overlapping runs.
CREATE OR REPLACE FUNCTION public.claim_sleep_prediction_reminder(p_baby_id UUID, p_predicted_at TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM sleep_prediction_reminders WHERE baby_id = p_baby_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM get_due_sleep_prediction_reminders() d
    WHERE d.baby_id = p_baby_id AND d.predicted_at = p_predicted_at
  ) THEN
    RETURN false;
  END IF;

  UPDATE sleep_prediction_reminders
  SET notified_kind = kind, notified_predicted_at = predicted_at, notified_sleep_id = last_sleep_id, notified_at = NOW()
  WHERE baby_id = p_baby_id;
  -- Keeps the old method from repeating it if it takes over again.
  UPDATE wake_window_preferences SET last_notified_at = NOW() WHERE baby_id = p_baby_id;
  RETURN true;
END;
$$;

-- Nothing was delivered: let the next run try again.
CREATE OR REPLACE FUNCTION public.release_sleep_prediction_reminder(p_baby_id UUID, p_predicted_at TIMESTAMPTZ)
RETURNS VOID LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE sleep_prediction_reminders
  SET notified_kind = NULL, notified_predicted_at = NULL, notified_sleep_id = NULL, notified_at = NULL
  WHERE baby_id = p_baby_id AND notified_predicted_at = p_predicted_at;
  IF FOUND THEN
    UPDATE wake_window_preferences SET last_notified_at = NULL WHERE baby_id = p_baby_id;
  END IF;
END;
$$;

-- The old method, unchanged except for the last condition: skip babies whose app saves predictions.
CREATE OR REPLACE FUNCTION public.get_due_wake_window_reminders()
RETURNS TABLE (
  baby_id UUID,
  baby_name TEXT,
  nap_count INTEGER,
  wake_window_slots JSONB,
  last_sleep_ended_at TIMESTAMPTZ,
  device_token TEXT,
  naps_since_night_sleep BIGINT,
  has_recent_night_sleep BOOLEAN,
  is_sandbox BOOLEAN,
  day_start_hour INTEGER,
  day_end_hour INTEGER,
  nap_continuation_minutes INTEGER,
  timezone TEXT
) LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH last_night_sleep AS (
    -- A max older than 24 hours is never consumed: the naps_raw CASE falls
    -- back to CURRENT_DATE and has_recent_night_sleep evaluates false either
    -- way, so restricting the scan window changes nothing observable.
    SELECT ss.baby_id, MAX(ss.ended_at) AS ended_at
    FROM sleep_sessions ss
    WHERE ss.type = 'night'
      AND ss.ended_at IS NOT NULL
      AND ss.deleted = false
      AND ss.ended_at > now() - interval '24 hours'
    GROUP BY ss.baby_id
  ),
  naps_raw AS (
    SELECT
      ss.baby_id,
      ss.started_at,
      ss.ended_at,
      LAG(ss.ended_at) OVER (PARTITION BY ss.baby_id ORDER BY ss.started_at) AS prev_ended_at
    FROM sleep_sessions ss
    LEFT JOIN last_night_sleep lns ON lns.baby_id = ss.baby_id
    WHERE ss.type = 'nap'
      AND ss.ended_at IS NOT NULL
      AND ss.deleted = false
      -- Redundant with the CASE bound below (both branches are within the
      -- last 24 hours), stated explicitly so the planner can range-scan
      -- idx_sleep_sessions_nap_started instead of reading all naps.
      AND ss.started_at >= now() - interval '48 hours'
      AND ss.started_at >= CASE
        WHEN lns.ended_at > now() - interval '24 hours' THEN lns.ended_at
        ELSE CURRENT_DATE
      END
  ),
  naps_grouped AS (
    SELECT
      nr.baby_id,
      nr.started_at,
      CASE
        WHEN nr.prev_ended_at IS NULL THEN 1
        WHEN EXTRACT(EPOCH FROM (nr.started_at - nr.prev_ended_at)) / 60.0
             > COALESCE(wwp.nap_continuation_minutes, 25)
        THEN 1
        ELSE 0
      END AS is_new_group
    FROM naps_raw nr
    JOIN wake_window_preferences wwp ON wwp.baby_id = nr.baby_id
  ),
  nap_counts AS (
    SELECT baby_id, SUM(is_new_group) AS cnt
    FROM naps_grouped
    GROUP BY baby_id
  )
  SELECT
    wwp.baby_id,
    b.name AS baby_name,
    wwp.nap_count,
    wwp.wake_window_slots,
    b.last_sleep_ended_at,
    upt.device_token,
    COALESCE(nc.cnt, 0) AS naps_since_night_sleep,
    (lns.ended_at IS NOT NULL AND lns.ended_at > now() - interval '24 hours') AS has_recent_night_sleep,
    upt.is_sandbox,
    COALESCE(wwp.day_start_hour, 6) AS day_start_hour,
    COALESCE(wwp.day_end_hour, 19) AS day_end_hour,
    COALESCE(wwp.nap_continuation_minutes, 25) AS nap_continuation_minutes,
    wwp.timezone
  FROM wake_window_preferences wwp
  JOIN babies b ON b.id = wwp.baby_id
  JOIN users u ON u.household_id = b.household_id
  JOIN user_push_tokens upt ON upt.user_id = u.id AND upt.device_token IS NOT NULL
  LEFT JOIN nap_counts nc ON nc.baby_id = wwp.baby_id
  LEFT JOIN last_night_sleep lns ON lns.baby_id = wwp.baby_id
  WHERE wwp.enabled = true
    AND b.last_sleep_ended_at IS NOT NULL
    AND (wwp.last_notified_at IS NULL OR wwp.last_notified_at < b.last_sleep_ended_at)
    AND NOT EXISTS (
      SELECT 1 FROM active_timers at
      WHERE at.baby_id = wwp.baby_id AND at.activity_type = 'sleep'
    )
    AND NOT EXISTS (
      SELECT 1 FROM sleep_prediction_reminders sp
      WHERE sp.baby_id = wwp.baby_id
        AND (
          -- Matches isUnderTwoMonths in the app.
          b.birth_date > CURRENT_DATE - 61
          OR (
            sp.saved_at > now() - interval '24 hours'
            AND NOT EXISTS (
              SELECT 1 FROM (
                SELECT s.logged_by, s.ended_at FROM sleep_sessions s
                WHERE s.baby_id = wwp.baby_id AND s.deleted = false AND s.ended_at IS NOT NULL
                ORDER BY s.ended_at DESC
                LIMIT 1
              ) newest
              WHERE newest.ended_at > COALESCE(sp.last_sleep_ended_at, '-infinity') + interval '1 second'
                AND newest.logged_by IS NOT NULL
                AND NOT (newest.logged_by = ANY (sp.saved_by))
            )
          )
        )
    );
$$;

-- New functions are open to everyone by default, and the old one returned baby names and device
-- tokens to anyone who called it. Only the server needs these.
REVOKE ALL ON FUNCTION public.get_due_wake_window_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_wake_window_reminders() TO service_role;
REVOKE ALL ON FUNCTION public.get_due_sleep_prediction_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_sleep_prediction_reminders() TO service_role;
REVOKE ALL ON FUNCTION public.claim_sleep_prediction_reminder(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sleep_prediction_reminder(UUID, TIMESTAMPTZ) TO service_role;
REVOKE ALL ON FUNCTION public.release_sleep_prediction_reminder(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_sleep_prediction_reminder(UUID, TIMESTAMPTZ) TO service_role;

-- The app calls save_sleep_prediction, which runs with the caller's own rights and calls the other.
REVOKE ALL ON FUNCTION public.knows_latest_sleep(UUID, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knows_latest_sleep(UUID, TIMESTAMPTZ, INTEGER) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.save_sleep_prediction(UUID, TEXT, TIMESTAMPTZ, UUID, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_sleep_prediction(UUID, TEXT, TIMESTAMPTZ, UUID, TIMESTAMPTZ, INTEGER) TO authenticated, service_role;

RESET lock_timeout;
