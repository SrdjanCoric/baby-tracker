-- Feeding reminders: every feed gets one reminder when its interval has passed, and only one.
--
-- Each test builds its own household, checks with RAISE EXCEPTION (ON_ERROR_STOP makes psql exit
-- non-zero) and rolls back. now() stands still inside a transaction, so events are placed in the
-- past instead of moving the clock.

CREATE FUNCTION pg_temp.new_baby(OUT uid uuid, OUT bid uuid) LANGUAGE plpgsql AS $$
BEGIN
  uid := gen_random_uuid();
  INSERT INTO auth.users(id) VALUES (uid);
  INSERT INTO babies(household_id, name)
    SELECT household_id, 'Test Baby' FROM users WHERE id = uid RETURNING id INTO bid;
  PERFORM pg_temp.add_caregiver(bid, uid, 3);
END $$;

CREATE FUNCTION pg_temp.add_caregiver(bid uuid, uid uuid, hours numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO user_push_tokens(user_id, push_token, device_type, device_token)
    VALUES (uid, 'x', 'ios', 'fake-' || uid);
  INSERT INTO feeding_reminder_preferences(user_id, baby_id, enabled, interval_hours)
    VALUES (uid, bid, true, hours);
$$;

CREATE FUNCTION pg_temp.feed(bid uuid, hours_ago numeric) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO feedings(baby_id, type, started_at)
    VALUES (bid, 'bottle', now() - hours_ago * interval '1 hour') RETURNING id;
$$;

CREATE FUNCTION pg_temp.due(uid uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM get_due_feeding_reminders() d WHERE d.user_id = uid;
$$;

-- The write made by the server function that was live before this change.
CREATE FUNCTION pg_temp.old_server_marks(uid uuid, hours_ago numeric) RETURNS void LANGUAGE sql AS $$
  UPDATE feeding_reminder_preferences
    SET last_notified_at = now() - hours_ago * interval '1 hour' WHERE user_id = uid;
$$;

CREATE FUNCTION pg_temp.expect(uid uuid, wanted bigint, what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got bigint := pg_temp.due(uid);
BEGIN
  IF got <> wanted THEN RAISE EXCEPTION '%: expected % due reminder(s), got %', what, wanted, got; END IF;
END $$;

-- 1. A feed that began before the last reminder but was logged after it still gets its own reminder.
BEGIN;
DO $$
DECLARE t record;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.feed(t.bid, 6.2);
  PERFORM pg_temp.expect(t.uid, 1, 'first feed');
  PERFORM pg_temp.old_server_marks(t.uid, 3.1);
  PERFORM pg_temp.expect(t.uid, 0, 'first feed, already notified');
  PERFORM pg_temp.feed(t.bid, 3.15);
  PERFORM pg_temp.expect(t.uid, 1, 'feed begun just before the last reminder, logged after it');
  PERFORM pg_temp.old_server_marks(t.uid, 0);
  PERFORM pg_temp.expect(t.uid, 0, 'second feed, already notified');
END $$;
ROLLBACK;
SELECT 'PASS: a feed logged after the reminder with an earlier start gets its own reminder';

-- The write made by the current server function before it sends. Returns the rows it won.
CREATE FUNCTION pg_temp.claim(uid uuid, fed timestamptz) RETURNS bigint LANGUAGE sql AS $$
  WITH won AS (
    UPDATE feeding_reminder_preferences
      SET last_notified_fed_at = fed, last_notified_at = now()
      WHERE user_id = uid AND enabled = true
        AND (last_notified_fed_at IS NULL OR last_notified_fed_at < fed)
      RETURNING 1)
  SELECT count(*) FROM won;
$$;

-- 2. Overlapping runs: both read the same due feed, only the first may send it.
BEGIN;
DO $$
DECLARE t record; fed timestamptz;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.feed(t.bid, 3.5);
  SELECT last_fed_at INTO fed FROM get_due_feeding_reminders() d WHERE d.user_id = t.uid;
  IF pg_temp.claim(t.uid, fed) <> 1 THEN RAISE EXCEPTION 'first run could not claim the feed'; END IF;
  IF pg_temp.claim(t.uid, fed) <> 0 THEN RAISE EXCEPTION 'second run claimed the same feed'; END IF;
  PERFORM pg_temp.expect(t.uid, 0, 'claimed feed');
END $$;
ROLLBACK;
SELECT 'PASS: only one of two overlapping runs can claim a feed';

-- 3. Changes to feeds after the reminder never repeat it.
BEGIN;
DO $$
DECLARE t record; latest uuid;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.feed(t.bid, 8);
  latest := pg_temp.feed(t.bid, 4);
  PERFORM pg_temp.claim(t.uid, now() - interval '4 hours');
  UPDATE feedings SET started_at = now() - interval '3.5 hours' WHERE id = latest;
  PERFORM pg_temp.expect(t.uid, 0, 'notified feed moved later');
  UPDATE feedings SET started_at = now() - interval '5 hours' WHERE id = latest;
  PERFORM pg_temp.expect(t.uid, 0, 'notified feed moved earlier');
  PERFORM pg_temp.feed(t.bid, 6);
  PERFORM pg_temp.expect(t.uid, 0, 'older feed added');
  UPDATE feedings SET deleted = true WHERE id = latest;
  PERFORM pg_temp.expect(t.uid, 0, 'latest feed deleted in the app');
  DELETE FROM feedings WHERE id = latest;
  PERFORM pg_temp.expect(t.uid, 0, 'latest feed row removed');
  PERFORM pg_temp.feed(t.bid, 3.2);
  PERFORM pg_temp.expect(t.uid, 1, 'next feed');
END $$;
ROLLBACK;
SELECT 'PASS: editing, deleting or adding older feeds never repeats a reminder';

-- 4. Two caregivers of one baby are tracked separately.
BEGIN;
DO $$
DECLARE t record; other uuid := gen_random_uuid();
BEGIN
  t := pg_temp.new_baby();
  INSERT INTO auth.users(id) VALUES (other);
  PERFORM pg_temp.add_caregiver(t.bid, other, 4);
  PERFORM pg_temp.feed(t.bid, 3.5);
  PERFORM pg_temp.expect(t.uid, 1, '3 hour caregiver');
  PERFORM pg_temp.expect(other, 0, '4 hour caregiver, too early');
  PERFORM pg_temp.old_server_marks(t.uid, 0);
  UPDATE feeding_reminder_preferences SET interval_hours = 3 WHERE user_id = other;
  PERFORM pg_temp.expect(t.uid, 0, 'notified caregiver');
  PERFORM pg_temp.expect(other, 1, 'other caregiver still waiting');
END $$;
ROLLBACK;
SELECT 'PASS: caregivers with different intervals each get their own reminder';

-- 5. Settings saved by the app (the same upsert every app version sends) never repeat a reminder.
BEGIN;
DO $$
DECLARE t record; setting record;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.feed(t.bid, 4.5);
  PERFORM pg_temp.old_server_marks(t.uid, 1.5);
  FOR setting IN SELECT * FROM (VALUES (false, 3), (true, 3), (true, 4), (true, 5), (true, 2)) v(is_on, hours) LOOP
    INSERT INTO feeding_reminder_preferences(user_id, baby_id, enabled, interval_hours, updated_at)
      VALUES (t.uid, t.bid, setting.is_on, setting.hours, now())
      ON CONFLICT (user_id, baby_id) DO UPDATE SET enabled = EXCLUDED.enabled,
        interval_hours = EXCLUDED.interval_hours, updated_at = EXCLUDED.updated_at;
    PERFORM pg_temp.expect(t.uid, 0, format('on=%s every %sh', setting.is_on, setting.hours));
  END LOOP;
  PERFORM pg_temp.feed(t.bid, 2.5);
  PERFORM pg_temp.expect(t.uid, 1, 'next feed at the new interval');
  UPDATE feeding_reminder_preferences SET enabled = false WHERE user_id = t.uid;
  PERFORM pg_temp.expect(t.uid, 0, 'switched off');
END $$;
ROLLBACK;
SELECT 'PASS: switching reminders off and on or changing the interval never repeats a reminder';

-- 6. A feed logged while the previous server function was sending keeps its own reminder.
BEGIN;
DO $$
DECLARE t record; marked timestamptz;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.feed(t.bid, 3.5);
  PERFORM pg_temp.feed(t.bid, 0.1);
  PERFORM pg_temp.old_server_marks(t.uid, 0);
  SELECT last_notified_fed_at INTO marked FROM feeding_reminder_preferences WHERE user_id = t.uid;
  IF marked IS NOT NULL THEN RAISE EXCEPTION 'feed not yet due was marked as notified'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: a feed logged while a reminder is being sent is not marked as notified';

-- 7. Unchanged behaviour: a running feeding timer does not hold a reminder back, and a feed
--    logged long after its interval passed is reminded once, at the next run.
BEGIN;
DO $$
DECLARE t record;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.feed(t.bid, 9);
  PERFORM pg_temp.old_server_marks(t.uid, 6);
  INSERT INTO active_timers(baby_id, activity_type, started_by, started_at, timer_data)
    VALUES (t.bid, 'feeding', t.uid, now(), '{}');
  PERFORM pg_temp.feed(t.bid, 8);
  PERFORM pg_temp.expect(t.uid, 1, 'overdue feed logged late, timer running');
  PERFORM pg_temp.old_server_marks(t.uid, 0);
  PERFORM pg_temp.expect(t.uid, 0, 'overdue feed, already notified');
END $$;
ROLLBACK;
SELECT 'PASS: running timers and long overdue feeds behave as before';

-- 8. Starting value: rerunning the migration on rows from before it repeats no reminder, and keeps
--    the reminder of a feed that is not due yet.
BEGIN;
CREATE TEMP TABLE cases(uid uuid, what text, wanted timestamptz);
DO $$
DECLARE t record; c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('notified', 5.0, 2.0, true), ('lost to the old rule, long overdue', 5.0, 4.9, true),
    ('begun before the last reminder, not due yet', 1.0, 0.9, false),
    ('waiting for its reminder', 3.5, 6.0, false), ('never notified', 1.0, NULL, false)
  ) v(what, fed_ago, notified_ago, handled) LOOP
    t := pg_temp.new_baby();
    PERFORM pg_temp.feed(t.bid, c.fed_ago);
    UPDATE feeding_reminder_preferences
      SET last_notified_at = now() - c.notified_ago * interval '1 hour' WHERE user_id = t.uid;
    UPDATE feeding_reminder_preferences SET last_notified_fed_at = NULL WHERE user_id = t.uid;
    INSERT INTO cases SELECT t.uid, c.what, CASE WHEN c.handled THEN b.last_fed_at END
      FROM babies b WHERE b.id = t.bid;
  END LOOP;
END $$;
\ir ../../supabase/migrations/083_feeding_reminder_remember_notified_feed.sql
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM cases JOIN feeding_reminder_preferences p ON p.user_id = uid LOOP
    IF c.last_notified_fed_at IS DISTINCT FROM c.wanted THEN
      RAISE EXCEPTION 'starting value for "%": expected %, got %', c.what, c.wanted, c.last_notified_fed_at;
    END IF;
  END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS: starting values repeat no old reminder and keep the upcoming one';

-- 9. The function keeps its owner and search path, and only the server can call it.
DO $$
DECLARE f pg_proc;
BEGIN
  SELECT * INTO f FROM pg_proc WHERE oid = 'public.get_due_feeding_reminders()'::regprocedure;
  IF NOT f.prosecdef OR f.proconfig <> ARRAY['search_path=public'] OR pg_get_userbyid(f.proowner) <> 'postgres' THEN
    RAISE EXCEPTION 'get_due_feeding_reminders security settings changed';
  END IF;
  IF has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', f.oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'get_due_feeding_reminders must be callable by the server only';
  END IF;
END $$;
SELECT 'PASS: only the server can call get_due_feeding_reminders';
