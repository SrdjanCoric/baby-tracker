-- Feeding reminders: remember which feed was notified instead of comparing times.
--
-- A reminder was sent only when last_notified_at < last_fed_at. A feed that began before the last
-- reminder but was logged after it failed that test, so its own reminder never came.
--
-- last_notified_fed_at stores the babies.last_fed_at value the person was last notified about.
-- last_fed_at only moves forward, and only when a newer feed is added, so "last_fed_at is past
-- last_notified_fed_at" means "there is a newer feed this person has not been told about".
-- NULL means the latest feed has not been notified.
--
-- Deploy this BEFORE the check-feeding-reminders function that claims reminders. The function
-- live before it keeps working: it only writes last_notified_at, and the trigger below fills in
-- the feed. App versions never write either column.
--
-- The statements are in this order so that a server run between any two of them is harmless.
--
-- Undo: first redeploy the previous check-feeding-reminders function, then run
-- get_due_feeding_reminders from migration 036 (only that function, with CREATE OR REPLACE and
-- without its DROP, so the access rules set here stay), then:
--   DROP TRIGGER IF EXISTS on_feeding_reminder_notified ON public.feeding_reminder_preferences;
--   DROP FUNCTION IF EXISTS public.remember_notified_feed();
--   ALTER TABLE public.feeding_reminder_preferences DROP COLUMN IF EXISTS last_notified_fed_at;
-- last_notified_at is still written on every send, so undoing repeats no reminder.

-- Fail rather than queue in front of the app if another session holds the table.
SET lock_timeout = '5s';

ALTER TABLE public.feeding_reminder_preferences
  ADD COLUMN IF NOT EXISTS last_notified_fed_at TIMESTAMPTZ;

-- For the server function that only writes last_notified_at. A feed whose interval has not passed
-- cannot be the one just notified: it was logged while the run was sending, and stays unmarked.
CREATE OR REPLACE FUNCTION public.remember_notified_feed()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  latest_feed TIMESTAMPTZ;
BEGIN
  IF NEW.last_notified_at IS NOT NULL
     AND NEW.last_notified_fed_at IS NOT DISTINCT FROM OLD.last_notified_fed_at THEN
    SELECT b.last_fed_at INTO latest_feed FROM babies b WHERE b.id = NEW.baby_id;
    IF latest_feed + (interval '1 hour' * NEW.interval_hours) <= NOW() THEN
      NEW.last_notified_fed_at := latest_feed;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER on_feeding_reminder_notified
  BEFORE UPDATE OF last_notified_at ON public.feeding_reminder_preferences
  FOR EACH ROW EXECUTE FUNCTION public.remember_notified_feed();

-- Starting value. The old rule treats a feed as handled when last_notified_at >= last_fed_at.
-- Keep that for every feed whose interval has already passed, so no old reminder goes out now.
-- A feed whose interval has not passed yet is left unmarked and gets its reminder on time.
UPDATE public.feeding_reminder_preferences frp
SET last_notified_fed_at = b.last_fed_at
FROM public.babies b
WHERE b.id = frp.baby_id
  AND frp.last_notified_fed_at IS NULL
  AND frp.last_notified_at >= b.last_fed_at
  AND b.last_fed_at + (interval '1 hour' * frp.interval_hours) <= NOW();

CREATE OR REPLACE FUNCTION public.get_due_feeding_reminders()
RETURNS TABLE (
  user_id UUID,
  baby_id UUID,
  interval_hours NUMERIC,
  baby_name TEXT,
  last_fed_at TIMESTAMPTZ,
  device_token TEXT,
  is_sandbox BOOLEAN
) LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT
    frp.user_id,
    frp.baby_id,
    frp.interval_hours,
    b.name AS baby_name,
    b.last_fed_at,
    upt.device_token,
    upt.is_sandbox
  FROM feeding_reminder_preferences frp
  JOIN babies b ON b.id = frp.baby_id
  JOIN user_push_tokens upt ON upt.user_id = frp.user_id
  WHERE frp.enabled = true
    AND b.last_fed_at IS NOT NULL
    AND b.last_fed_at + (interval '1 hour' * frp.interval_hours) <= NOW()
    AND (frp.last_notified_fed_at IS NULL OR frp.last_notified_fed_at < b.last_fed_at)
    AND upt.device_token IS NOT NULL;
$$;

-- This function returned baby names and device tokens to anyone who called it, even without a
-- login. Only the server needs it.
REVOKE ALL ON FUNCTION public.get_due_feeding_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_feeding_reminders() TO service_role;
REVOKE ALL ON FUNCTION public.remember_notified_feed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remember_notified_feed() TO service_role;

RESET lock_timeout;
