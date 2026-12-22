-- "Today's sleep" in the widget snapshot must be the number the app's Home card shows. The cases
-- mirror src/utils/todays-sleep.test.ts. Every case sets its own clock and starts with no sleeps.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('89100000-0000-0000-0000-000000000001', 'todays-sleep-parent@example.invalid'),
  ('89100000-0000-0000-0000-000000000002', 'todays-sleep-partner@example.invalid');
UPDATE public.users SET household_id = (
  SELECT household_id FROM public.users WHERE id = '89100000-0000-0000-0000-000000000001'
) WHERE id = '89100000-0000-0000-0000-000000000002';
INSERT INTO public.babies (id, household_id, name, birth_date)
SELECT '89100000-0000-0000-0000-000000000003', household_id, 'Todays Sleep Baby', '2026-05-01'
FROM public.users WHERE id = '89100000-0000-0000-0000-000000000001';

SELECT pg_catalog.set_config('request.jwt.claims',
  '{"sub":"89100000-0000-0000-0000-000000000001","role":"authenticated"}', true) IS NOT NULL AS signed_in;

-- The cases use fixed dates, so the check that a timer started in the last 12 hours is off here.
ALTER TABLE public.active_timers DISABLE TRIGGER USER;

CREATE TEMP TABLE todays_sleep_failures (message text NOT NULL);

-- Times are local to the zone. A range is 'start/end'; an open one is 'start/'.
CREATE FUNCTION pg_temp.check_today(
  label text, now_local text, ranges text[], expected integer,
  zone text DEFAULT 'Europe/Belgrade', day_start integer DEFAULT 6,
  timer_start text DEFAULT NULL, timer_owner text DEFAULT 'own', timer_data jsonb DEFAULT '{}'
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  baby constant uuid := '89100000-0000-0000-0000-000000000003';
  range text;
  actual integer;
BEGIN
  DELETE FROM public.active_timers WHERE baby_id = baby;
  DELETE FROM public.sleep_sessions WHERE baby_id = baby;
  DELETE FROM public.wake_window_preferences WHERE baby_id = baby;
  IF day_start IS NOT NULL THEN
    INSERT INTO public.wake_window_preferences (baby_id, day_start_hour, day_end_hour)
    VALUES (baby, day_start, 23);
  END IF;
  FOREACH range IN ARRAY ranges LOOP
    INSERT INTO public.sleep_sessions
      (baby_id, logged_by, type, started_at, ended_at, duration_seconds)
    SELECT baby, '89100000-0000-0000-0000-000000000001', 'nap', span.starts, span.ends,
      EXTRACT(EPOCH FROM span.ends - span.starts)::integer
    FROM (SELECT
      pg_catalog.split_part(range, '/', 1)::timestamp AT TIME ZONE zone AS starts,
      NULLIF(pg_catalog.split_part(range, '/', 2), '')::timestamp AT TIME ZONE zone AS ends
    ) AS span;
  END LOOP;
  IF timer_start IS NOT NULL THEN
    INSERT INTO public.active_timers (baby_id, activity_type, started_by, started_at, timer_data)
    VALUES (baby, 'sleep', CASE timer_owner
      WHEN 'own' THEN '89100000-0000-0000-0000-000000000001'::uuid
      ELSE '89100000-0000-0000-0000-000000000002'::uuid END,
      timer_start::timestamp AT TIME ZONE zone,
      '{"timerInstanceId":"todays-sleep","isPaused":false}'::jsonb || timer_data);
  END IF;
  PERFORM pg_catalog.set_config('widget.snapshot_now',
    (now_local::timestamp AT TIME ZONE zone)::text, true);
  SET LOCAL ROLE authenticated;
  actual := (public.get_baby_activity_snapshot(baby, zone)
    #>> '{activities,sleep,todayMinutes}')::integer;
  RESET ROLE;
  IF actual IS DISTINCT FROM expected THEN
    INSERT INTO todays_sleep_failures VALUES (
      pg_catalog.format('%s: expected %s, got %s', label, expected, COALESCE(actual::text, 'null')));
  END IF;
END $$;

SELECT pg_temp.check_today(label, now_local, ranges, expected) FROM (VALUES
  ('no sleep yet', '2026-11-10 12:00', ARRAY[]::text[], 0),
  ('the night counts from the day-start hour', '2026-11-10 12:00',
    ARRAY['2026-11-09 20:00/2026-11-10 07:00'], 60),
  ('a sleep after midnight but before the day start belongs to yesterday', '2026-11-10 12:00',
    ARRAY['2026-11-10 01:00/2026-11-10 05:00'], 0),
  ('before the day start, yesterday''s sleep day is still today', '2026-11-10 03:00',
    ARRAY['2026-11-09 13:00/2026-11-09 14:30', '2026-11-09 20:00/2026-11-10 02:00'], 450),
  ('overlapping sleeps count once', '2026-11-10 18:00',
    ARRAY['2026-11-10 10:00/2026-11-10 11:00', '2026-11-10 10:30/2026-11-10 11:30'], 90),
  ('a sleep inside another counts once, also when a third one follows it', '2026-11-10 18:00',
    ARRAY['2026-11-10 08:00/2026-11-10 12:00', '2026-11-10 09:00/2026-11-10 09:30',
      '2026-11-10 11:00/2026-11-10 12:30'], 270),
  ('sleeps that only touch are both counted', '2026-11-10 18:00',
    ARRAY['2026-11-10 10:00/2026-11-10 11:00', '2026-11-10 11:00/2026-11-10 11:30'], 90),
  ('seconds add up across sleeps before rounding down to a minute', '2026-11-10 18:00',
    ARRAY['2026-11-10 10:00:00/2026-11-10 10:10:40', '2026-11-10 12:00:00/2026-11-10 12:10:40'], 21),
  ('a sleep row without an end runs up to now', '2026-11-10 12:00',
    ARRAY['2026-11-10 11:15/'], 45)
) AS cases(label, now_local, ranges, expected);

SELECT pg_temp.check_today('no saved day-start hour means 06:00', '2026-11-10 12:00',
  ARRAY['2026-11-09 20:00/2026-11-10 07:00'], 60, day_start => NULL);
SELECT pg_temp.check_today('a day-start hour of 0 counts from midnight', '2026-11-10 12:00',
  ARRAY['2026-11-09 20:00/2026-11-10 07:00'], 420, day_start => 0);
SELECT pg_temp.check_today('a day-start hour of 8 counts from 08:00', '2026-11-10 12:00',
  ARRAY['2026-11-09 20:00/2026-11-10 09:00'], 60, day_start => 8);

SELECT pg_temp.check_today('own running timer counts up to now', '2026-11-10 12:00',
  ARRAY['2026-11-10 08:00/2026-11-10 09:00'], 90, timer_start => '2026-11-10 11:30');
SELECT pg_temp.check_today('own timer over a saved sleep counts once', '2026-11-10 12:00',
  ARRAY['2026-11-10 11:00/2026-11-10 11:45'], 60, timer_start => '2026-11-10 11:00');
SELECT pg_temp.check_today('own paused timer counts up to its pause', '2026-11-10 12:00',
  ARRAY[]::text[], 20, timer_start => '2026-11-10 11:00',
  timer_data => '{"isPaused":true,"pausedAt":"2026-11-10T10:20:00.000Z"}');
SELECT pg_temp.check_today('an old pause time on a resumed timer is ignored', '2026-11-10 12:00',
  ARRAY[]::text[], 60, timer_start => '2026-11-10 11:00',
  timer_data => '{"isPaused":false,"pausedAt":"2026-11-10T10:20:00.000Z"}');
SELECT pg_temp.check_today('a pause without a time counts up to now', '2026-11-10 12:00',
  ARRAY[]::text[], 60, timer_start => '2026-11-10 11:00', timer_data => '{"isPaused":true}');
SELECT pg_temp.check_today('a broken pause time never breaks the snapshot', '2026-11-10 12:00',
  ARRAY[]::text[], 60, timer_start => '2026-11-10 11:00',
  timer_data => '{"isPaused":true,"pausedAt":"not a time"}');
SELECT pg_temp.check_today('another caregiver''s running timer is not counted, as on Home',
  '2026-11-10 12:00', ARRAY['2026-11-10 08:00/2026-11-10 09:00'], 60,
  timer_start => '2026-11-10 11:30', timer_owner => 'partner');

SELECT pg_temp.check_today('the spring clock change shortens the day', '2026-03-30 05:00',
  ARRAY['2026-03-28 23:00/2026-03-29 07:00', '2026-03-29 22:00/2026-03-30 04:00'], 420);
SELECT pg_temp.check_today('the night of the spring clock change is an hour shorter',
  '2026-03-29 05:00', ARRAY['2026-03-28 22:00/2026-03-29 04:00'], 300);
SELECT pg_temp.check_today('the night of the autumn clock change is an hour longer',
  '2026-10-25 05:00', ARRAY['2026-10-24 22:00/2026-10-25 04:00'], 420);
SELECT pg_temp.check_today('the day follows the phone''s time zone', '2026-11-10 12:00',
  ARRAY['2026-11-09 20:00/2026-11-10 07:00'], 60, zone => 'Pacific/Kiritimati');

SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF public.get_baby_activity_snapshot('89100000-0000-0000-0000-000000000003', 'Invalid/Zone')
    IS NOT NULL THEN
    RAISE EXCEPTION 'an unknown time zone must still return no snapshot';
  END IF;
END $$;
RESET ROLE;

DO $$
DECLARE failures text := (
  SELECT pg_catalog.string_agg(message, E'\n  ' ORDER BY message) FROM todays_sleep_failures);
BEGIN
  IF failures IS NOT NULL THEN
    RAISE EXCEPTION E'today''s sleep in the snapshot is wrong:\n  %', failures;
  END IF;
END $$;
\echo 'PASS: today''s sleep in the snapshot follows the Home card'

ROLLBACK;
