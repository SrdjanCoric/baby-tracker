-- Nap and bedtime reminders follow the prediction the app saved from its prediction card.
-- Households whose app saves none keep the calculation the server has always made.
--
-- Same style as the other reminder tests: build a household, RAISE EXCEPTION on a wrong result,
-- roll back. now() stands still inside a transaction, so events are placed around it.

CREATE FUNCTION pg_temp.ago(minutes numeric) RETURNS timestamptz LANGUAGE sql AS
  $$ SELECT now() - minutes * interval '1 minute' $$;

CREATE FUNCTION pg_temp.act_as(who uuid) RETURNS void LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true) $$;

-- A baby of six months awake for two hours, with reminders on and one fake phone.
CREATE FUNCTION pg_temp.new_baby(OUT uid uuid, OUT bid uuid, OUT sid uuid) LANGUAGE plpgsql AS $$
BEGIN
  uid := gen_random_uuid();
  INSERT INTO auth.users(id) VALUES (uid);
  INSERT INTO babies(household_id, name, birth_date)
    SELECT household_id, 'Test Baby', CURRENT_DATE - 180 FROM users WHERE id = uid RETURNING id INTO bid;
  INSERT INTO user_push_tokens(user_id, push_token, device_type, device_token) VALUES (uid, 'x', 'ios', 'fake-' || uid);
  INSERT INTO wake_window_preferences(baby_id, enabled) VALUES (bid, true);
  sid := pg_temp.sleep(bid, uid, 180, 120);
END $$;

CREATE FUNCTION pg_temp.sleep(bid uuid, by_user uuid, start_ago numeric, end_ago numeric) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO sleep_sessions(baby_id, type, started_at, ended_at, logged_by)
    VALUES (bid, 'nap', pg_temp.ago(start_ago), pg_temp.ago(end_ago), by_user) RETURNING id;
$$;

-- What the app sends: its prediction, and the newest sleep it knows about.
CREATE FUNCTION pg_temp.save(uid uuid, bid uuid, what text, due_ago numeric, sid uuid, wake_ago numeric, sleeps int DEFAULT 1)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE saved boolean;
BEGIN
  PERFORM pg_temp.act_as(uid);
  SET LOCAL ROLE authenticated;
  saved := public.save_sleep_prediction(bid, what, pg_temp.ago(due_ago), sid, pg_temp.ago(wake_ago), sleeps);
  RESET ROLE;
  RETURN saved;
END $$;

CREATE FUNCTION pg_temp.expect(bid uuid, wanted text, what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
  SELECT string_agg(d.kind, ',') INTO got FROM get_due_sleep_prediction_reminders() d WHERE d.baby_id = bid;
  IF got IS DISTINCT FROM wanted THEN RAISE EXCEPTION '%: expected %, got %', what, wanted, got; END IF;
END $$;

CREATE FUNCTION pg_temp.expect_old_method(bid uuid, wanted bigint, what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got bigint;
BEGIN
  SELECT count(*) INTO got FROM get_due_wake_window_reminders() d WHERE d.baby_id = bid;
  IF got <> wanted THEN RAISE EXCEPTION '%: expected % old-method row(s), got %', what, wanted, got; END IF;
END $$;

-- 1. The saved time and type decide, also after night start, and only around that time.
BEGIN;
DO $$
DECLARE t record;
BEGIN
  t := pg_temp.new_baby();
  UPDATE wake_window_preferences SET day_start_hour = 0, day_end_hour = 0, timezone = 'UTC' WHERE baby_id = t.bid;
  PERFORM pg_temp.save(t.uid, t.bid, 'bedtime', 1, t.sid, 120);
  PERFORM pg_temp.expect(t.bid, 'bedtime', 'bedtime after night start');
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, t.sid, 120);
  PERFORM pg_temp.expect(t.bid, 'nap', 'newer prediction replaces the older one');
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', -5, t.sid, 120);
  PERFORM pg_temp.expect(t.bid, NULL, 'time not reached');
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 16, t.sid, 120);
  PERFORM pg_temp.expect(t.bid, NULL, 'time passed too long ago');
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, t.sid, 120);
  PERFORM pg_temp.save(t.uid, t.bid, NULL, NULL, t.sid, 120);
  PERFORM pg_temp.expect(t.bid, NULL, 'card shows no prediction');
END $$;
ROLLBACK;
SELECT 'PASS: the saved time and type decide, also after night start';

-- 2. Nothing goes out while a sleep runs, after an unknown sleep, when switched off, when the baby
--    is deleted, or when the prediction is old.
BEGIN;
DO $$
DECLARE t record; extra uuid;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, t.sid, 120);
  INSERT INTO active_timers(baby_id, activity_type, started_by, started_at, timer_data) VALUES (t.bid, 'sleep', t.uid, now(), '{}');
  PERFORM pg_temp.expect(t.bid, NULL, 'sleep running');
  DELETE FROM active_timers WHERE baby_id = t.bid;
  PERFORM pg_temp.expect(t.bid, 'nap', 'sleep no longer running');
  extra := pg_temp.sleep(t.bid, t.uid, 40, 10);
  PERFORM pg_temp.expect(t.bid, NULL, 'newer sleep logged after the prediction');
  UPDATE sleep_sessions SET deleted = true WHERE id = extra;
  PERFORM pg_temp.expect(t.bid, 'nap', 'that sleep deleted again');
  extra := pg_temp.sleep(t.bid, t.uid, 300, 240);
  PERFORM pg_temp.expect(t.bid, NULL, 'forgotten earlier nap logged after the prediction');
  DELETE FROM sleep_sessions WHERE id = extra;
  UPDATE wake_window_preferences SET enabled = false WHERE baby_id = t.bid;
  PERFORM pg_temp.expect(t.bid, NULL, 'switched off');
  UPDATE wake_window_preferences SET enabled = true WHERE baby_id = t.bid;
  UPDATE babies SET deleted = true WHERE id = t.bid;
  PERFORM pg_temp.expect(t.bid, NULL, 'baby deleted in the app');
  UPDATE babies SET deleted = false WHERE id = t.bid;
  UPDATE sleep_prediction_reminders SET saved_at = now() - interval '25 hours' WHERE baby_id = t.bid;
  PERFORM pg_temp.expect(t.bid, NULL, 'old prediction');
  DELETE FROM sleep_sessions WHERE baby_id = t.bid;
  DELETE FROM babies WHERE id = t.bid;
  IF EXISTS (SELECT 1 FROM sleep_prediction_reminders WHERE baby_id = t.bid) THEN RAISE EXCEPTION 'row outlived its baby'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: running, unknown, switched off, deleted and old cases send nothing';

-- 3. A phone that missed a sleep cannot replace the prediction of a phone that knows it.
BEGIN;
DO $$
DECLARE t record; newer uuid;
BEGIN
  t := pg_temp.new_baby();
  newer := pg_temp.sleep(t.bid, t.uid, 100, 60);
  IF NOT pg_temp.save(t.uid, t.bid, 'nap', 1, newer, 60, 2) THEN RAISE EXCEPTION 'up-to-date phone refused'; END IF;
  IF pg_temp.save(t.uid, t.bid, 'bedtime', 1, t.sid, 120, 1) THEN RAISE EXCEPTION 'outdated phone accepted'; END IF;
  IF pg_temp.save(t.uid, t.bid, NULL, NULL, NULL, NULL, 0) THEN RAISE EXCEPTION 'phone without data accepted'; END IF;
  PERFORM pg_temp.expect(t.bid, 'nap', 'prediction kept');
  -- The app saves before its own newest sleep reaches the server.
  IF NOT pg_temp.save(t.uid, t.bid, 'bedtime', 1, gen_random_uuid(), 5, 3) THEN RAISE EXCEPTION 'phone ahead of the server refused'; END IF;
  PERFORM pg_temp.expect(t.bid, 'bedtime', 'phone ahead of the server');
END $$;
ROLLBACK;
SELECT 'PASS: an outdated phone cannot replace a newer prediction';

-- 4. One reminder per wake-up: overlapping runs, edits and a changed nap count do not repeat it.
BEGIN;
DO $$
DECLARE t record; newer uuid;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 12, t.sid, 120);
  IF NOT claim_sleep_prediction_reminder(t.bid, pg_temp.ago(12)) THEN RAISE EXCEPTION 'first run could not claim'; END IF;
  IF claim_sleep_prediction_reminder(t.bid, pg_temp.ago(12)) THEN RAISE EXCEPTION 'overlapping run claimed too'; END IF;
  PERFORM pg_temp.expect(t.bid, NULL, 'already notified');
  UPDATE sleep_sessions SET ended_at = pg_temp.ago(115) WHERE id = t.sid;
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 7, t.sid, 115);
  PERFORM pg_temp.expect(t.bid, NULL, 'sleep edited by five minutes');
  UPDATE sleep_prediction_reminders SET notified_predicted_at = pg_temp.ago(90) WHERE baby_id = t.bid;
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, t.sid, 115);
  PERFORM pg_temp.expect(t.bid, NULL, 'nap count changed, much later nap for the same wake-up');
  PERFORM pg_temp.save(t.uid, t.bid, 'bedtime', 1, t.sid, 115);
  PERFORM pg_temp.expect(t.bid, 'bedtime', 'nap skipped, bedtime for the same wake-up');
  newer := pg_temp.sleep(t.bid, t.uid, 95, 85);
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, newer, 85, 2);
  PERFORM pg_temp.expect(t.bid, 'nap', 'next nap, although it ended before the last reminder was sent');
END $$;
ROLLBACK;
SELECT 'PASS: one reminder per wake-up, a late logged nap keeps its own';

-- 5. A reminder that reached nobody is tried again.
BEGIN;
DO $$
DECLARE t record;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 2, t.sid, 120);
  PERFORM claim_sleep_prediction_reminder(t.bid, pg_temp.ago(2));
  PERFORM release_sleep_prediction_reminder(t.bid, pg_temp.ago(2));
  PERFORM pg_temp.expect(t.bid, 'nap', 'released');
END $$;
ROLLBACK;
SELECT 'PASS: a failed reminder is tried again';

-- 6. Which method: the old one only where the app saves no prediction.
BEGIN;
DO $$
DECLARE t record; old_phone uuid := gen_random_uuid(); newer uuid;
BEGIN
  t := pg_temp.new_baby();
  PERFORM pg_temp.expect_old_method(t.bid, 1, 'app that saves nothing');
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', -30, t.sid, 120);
  PERFORM pg_temp.expect_old_method(t.bid, 0, 'updated app');
  PERFORM pg_temp.save(t.uid, t.bid, NULL, NULL, t.sid, 120);
  PERFORM pg_temp.expect_old_method(t.bid, 0, 'updated app that shows no prediction');
  newer := pg_temp.sleep(t.bid, t.uid, 60, 30);
  PERFORM pg_temp.expect_old_method(t.bid, 0, 'newer sleep by a parent with the updated app');
  INSERT INTO auth.users(id) VALUES (old_phone);
  UPDATE users SET household_id = (SELECT household_id FROM babies WHERE id = t.bid) WHERE id = old_phone;
  UPDATE sleep_sessions SET logged_by = old_phone WHERE id = newer;
  PERFORM pg_temp.expect_old_method(t.bid, 1, 'newer sleep by a parent with the old app');
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', -30, newer, 30, 2);
  PERFORM pg_temp.expect_old_method(t.bid, 0, 'updated phone has seen that sleep');
  UPDATE sleep_prediction_reminders SET saved_at = now() - interval '25 hours' WHERE baby_id = t.bid;
  PERFORM pg_temp.expect_old_method(t.bid, 1, 'updated phone not opened for a day');
  UPDATE babies SET birth_date = CURRENT_DATE - 40 WHERE id = t.bid;
  PERFORM pg_temp.expect_old_method(t.bid, 0, 'under two months with the updated app');
  DELETE FROM sleep_prediction_reminders WHERE baby_id = t.bid;
  PERFORM pg_temp.expect_old_method(t.bid, 1, 'under two months, app that saves nothing: unchanged');
END $$;
ROLLBACK;
SELECT 'PASS: the old method runs only where the app saves no prediction';

-- 7. Switching between the methods does not repeat a reminder for the same wake-up.
BEGIN;
DO $$
DECLARE t record;
BEGIN
  t := pg_temp.new_baby();
  UPDATE wake_window_preferences SET last_notified_at = pg_temp.ago(3) WHERE baby_id = t.bid;
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, t.sid, 120);
  PERFORM pg_temp.expect(t.bid, NULL, 'old method already reminded, then the app was updated');
  UPDATE wake_window_preferences SET last_notified_at = NULL WHERE baby_id = t.bid;
  PERFORM claim_sleep_prediction_reminder(t.bid, pg_temp.ago(1));
  DELETE FROM sleep_prediction_reminders WHERE baby_id = t.bid;
  PERFORM pg_temp.expect_old_method(t.bid, 0, 'new method already reminded');
END $$;
ROLLBACK;
SELECT 'PASS: switching methods does not repeat a reminder';

-- 8. Only household members can read or write a prediction, and never its notified marks.
BEGIN;
DO $$
DECLARE t record; stranger uuid := gen_random_uuid(); seen bigint;
BEGIN
  t := pg_temp.new_baby();
  INSERT INTO auth.users(id) VALUES (stranger);
  PERFORM pg_temp.save(t.uid, t.bid, 'nap', 1, t.sid, 120);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO seen FROM sleep_prediction_reminders WHERE baby_id = t.bid;
  IF seen <> 1 THEN RAISE EXCEPTION 'member cannot read the prediction'; END IF;
  BEGIN
    UPDATE sleep_prediction_reminders SET notified_at = NULL WHERE baby_id = t.bid;
    RAISE EXCEPTION 'member changed the notified mark';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM pg_temp.act_as(stranger);
  SELECT count(*) INTO seen FROM sleep_prediction_reminders WHERE baby_id = t.bid;
  IF seen <> 0 THEN RAISE EXCEPTION 'stranger read the prediction'; END IF;
  UPDATE sleep_prediction_reminders SET kind = 'bedtime' WHERE baby_id = t.bid;
  GET DIAGNOSTICS seen = ROW_COUNT;
  IF seen <> 0 THEN RAISE EXCEPTION 'stranger changed the prediction'; END IF;
  BEGIN
    PERFORM save_sleep_prediction(t.bid, 'bedtime', now(), NULL, now(), 5);
    RAISE EXCEPTION 'stranger saved a prediction';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM pg_temp.expect(t.bid, 'nap', 'prediction untouched');
END $$;
ROLLBACK;
SELECT 'PASS: only household members can read or write a prediction';

-- 9. Every reminder function is closed to everyone who does not need it.
DO $$
DECLARE f record; r text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('get_due_feeding_reminders()', false), ('remember_notified_feed()', false),
    ('get_due_wake_window_reminders()', false), ('get_due_sleep_prediction_reminders()', false),
    ('claim_sleep_prediction_reminder(uuid,timestamptz)', false),
    ('release_sleep_prediction_reminder(uuid,timestamptz)', false),
    ('knows_latest_sleep(uuid,timestamptz,integer)', true),
    ('save_sleep_prediction(uuid,text,timestamptz,uuid,timestamptz,integer)', true)
  ) v(signature, app_may_call) LOOP
    IF has_function_privilege('anon', 'public.' || f.signature, 'EXECUTE') THEN
      RAISE EXCEPTION '% can be called without a login', f.signature; END IF;
    IF has_function_privilege('authenticated', 'public.' || f.signature, 'EXECUTE') <> f.app_may_call THEN
      RAISE EXCEPTION '% has the wrong access for signed-in users', f.signature; END IF;
    IF NOT has_function_privilege('service_role', 'public.' || f.signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'the server cannot call %', f.signature; END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
               WHERE p.oid = ('public.' || f.signature)::regprocedure AND a.grantee = 0) THEN
      RAISE EXCEPTION '% is open to PUBLIC', f.signature; END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF has_table_privilege('anon', 'public.sleep_prediction_reminders', r) THEN
      RAISE EXCEPTION 'anon may % predictions', r; END IF;
  END LOOP;
END $$;
SELECT 'PASS: reminder functions are callable only by those who need them';
