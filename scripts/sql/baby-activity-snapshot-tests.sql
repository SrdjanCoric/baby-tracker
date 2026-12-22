\set ON_ERROR_STOP on
BEGIN;

\ir baby-activity-snapshot-oracle.sql

DO $$
DECLARE
  v_function_oid oid;
  v_security_definer boolean;
  v_config text[];
  v_public_execute boolean;
  v_relation text;
BEGIN
  v_function_oid := pg_catalog.to_regprocedure(
    'public.get_baby_activity_snapshot(uuid,text)'
  );

  IF v_function_oid IS NULL THEN
    RAISE EXCEPTION 'get_baby_activity_snapshot(uuid,text) is missing';
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.widget_snapshot_statement_timestamp()'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'test clock helper must not expose a second production RPC';
  END IF;

  SELECT
    p.prosecdef,
    p.proconfig,
    EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) AS privilege
      WHERE privilege.grantee = 0
        AND privilege.privilege_type = 'EXECUTE'
    )
  INTO v_security_definer, v_config, v_public_execute
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = v_function_oid;

  IF v_security_definer THEN
    RAISE EXCEPTION 'baby activity snapshot must be SECURITY INVOKER';
  END IF;

  IF NOT ('search_path=""' = ANY(COALESCE(v_config, ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'baby activity snapshot must use an empty search_path';
  END IF;

  IF pg_catalog.has_function_privilege(
    'anon',
    'public.get_baby_activity_snapshot(uuid,text)',
    'EXECUTE'
  ) OR v_public_execute THEN
    RAISE EXCEPTION 'anonymous callers must not execute the baby activity snapshot';
  END IF;

  IF NOT pg_catalog.has_function_privilege(
    'authenticated',
    'public.get_baby_activity_snapshot(uuid,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'authenticated callers must execute the baby activity snapshot';
  END IF;

  FOREACH v_relation IN ARRAY ARRAY[
    'users',
    'babies',
    'activity_goals',
    'wake_window_preferences',
    'feedings',
    'sleep_sessions',
    'diapers',
    'pumping_sessions',
    'growth_measurements',
    'tummy_time_sessions'
  ] LOOP
    IF pg_catalog.has_table_privilege(
      'authenticated',
      'public.' || v_relation,
      'SELECT'
    ) THEN
      RAISE EXCEPTION 'snapshot relation % must not expose every column', v_relation;
    END IF;
  END LOOP;

  IF NOT pg_catalog.has_column_privilege(
    'authenticated', 'public.diapers', 'changed_at', 'SELECT'
  ) OR NOT pg_catalog.has_column_privilege(
    'authenticated', 'public.users', 'household_id', 'SELECT'
  ) OR NOT pg_catalog.has_column_privilege(
    'authenticated', 'public.users', 'display_name', 'SELECT'
  ) OR NOT pg_catalog.has_column_privilege(
    'authenticated', 'public.babies', 'household_id', 'SELECT'
  ) OR pg_catalog.has_column_privilege(
    'authenticated', 'public.diapers', 'notes', 'SELECT'
  ) THEN
    RAISE EXCEPTION 'snapshot invoker grants must expose summary columns without notes';
  END IF;
END
$$;

\echo 'PASS: baby activity snapshot uses the approved authenticated invoker contract'

-- Exact contract: the oracle above compares against a re-run of 061, which cannot see a grant
-- that 061 itself would leave in place, such as SELECT on a column 061 never listed.
DO $$
DECLARE
  v_function regprocedure := 'public.get_baby_activity_snapshot(uuid,text)'::regprocedure;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
    WHERE p.oid = v_function
      AND l.lanname = 'sql'
      AND pg_catalog.pg_get_function_result(p.oid) = 'jsonb'
      AND pg_catalog.pg_get_function_arguments(p.oid) = 'p_baby_id uuid, p_timezone text'
      AND p.provolatile = 's'
      AND NOT p.prosecdef
      AND p.proconfig = ARRAY['search_path=""']
  ) THEN
    RAISE EXCEPTION 'baby activity snapshot signature, language, volatility or settings changed';
  END IF;

  IF ARRAY(
    SELECT CASE WHEN privilege.grantee = p.proowner THEN 'owner'
      WHEN privilege.grantee = 0 THEN 'PUBLIC'
      ELSE privilege.grantee::regrole::text END || ':' || privilege.privilege_type
    FROM pg_catalog.pg_proc AS p
    CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) AS privilege
    WHERE p.oid = v_function
    ORDER BY 1
  ) IS DISTINCT FROM ARRAY['authenticated:EXECUTE', 'owner:EXECUTE'] THEN
    RAISE EXCEPTION 'baby activity snapshot execute grants changed';
  END IF;

  IF EXISTS (
    WITH expected AS (
      SELECT granted.relation, pg_catalog.unnest(granted.columns) AS column_name,
        'authenticated' AS grantee, 'SELECT' AS privilege
      FROM (VALUES
        ('users', ARRAY['id', 'household_id', 'display_name']),
        ('babies', ARRAY['id', 'household_id', 'name', 'birth_date', 'deleted']),
        ('wake_window_preferences', ARRAY['baby_id', 'enabled', 'source', 'wake_window_slots',
          'day_start_hour', 'day_end_hour', 'nap_continuation_minutes']),
        ('activity_goals', ARRAY['baby_id', 'goal_type', 'target_value']),
        ('feedings', ARRAY['id', 'baby_id', 'logged_by', 'type', 'side', 'started_at',
          'ended_at', 'deleted']),
        ('sleep_sessions', ARRAY['id', 'baby_id', 'logged_by', 'type', 'started_at', 'ended_at',
          'duration_seconds', 'morning_classification', 'morning_classification_version',
          'deleted']),
        ('diapers', ARRAY['id', 'baby_id', 'type', 'changed_at', 'deleted']),
        ('pumping_sessions', ARRAY['id', 'baby_id', 'logged_by', 'started_at', 'amount_ml',
          'side', 'deleted']),
        ('growth_measurements', ARRAY['id', 'baby_id', 'measured_at', 'weight_kg', 'height_cm',
          'head_cm', 'deleted']),
        ('tummy_time_sessions', ARRAY['id', 'baby_id', 'logged_by', 'started_at',
          'duration_seconds', 'deleted'])
      ) AS granted(relation, columns)
    ),
    actual AS (
      SELECT c.relname::text, a.attname::text, privilege.grantee::regrole::text,
        privilege.privilege_type
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0
      CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS privilege
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN (SELECT DISTINCT expected.relation FROM expected)
    )
    (SELECT * FROM actual EXCEPT SELECT * FROM expected)
    UNION ALL
    (SELECT * FROM expected EXCEPT SELECT * FROM actual)
  ) THEN
    RAISE EXCEPTION 'snapshot column grants differ from the 061 column lists';
  END IF;
END
$$;

\echo 'PASS: baby activity snapshot keeps its exact signature, execute grants and 061 column grants'

INSERT INTO auth.users (id, email)
VALUES
  ('81111111-1111-1111-1111-111111111111', 'snapshot-owner@test.dev'),
  ('82222222-2222-2222-2222-222222222222', 'snapshot-member@test.dev'),
  ('83333333-3333-3333-3333-333333333333', 'snapshot-outsider@test.dev');

UPDATE public.users AS member
SET household_id = owner.household_id
FROM public.users AS owner
WHERE member.id = '82222222-2222-2222-2222-222222222222'
  AND owner.id = '81111111-1111-1111-1111-111111111111';

UPDATE public.users
SET display_name = CASE id
  WHEN '81111111-1111-1111-1111-111111111111' THEN 'Snapshot Owner'
  WHEN '82222222-2222-2222-2222-222222222222' THEN 'Snapshot Member'
  ELSE 'Snapshot Outsider'
END
WHERE id IN (
  '81111111-1111-1111-1111-111111111111',
  '82222222-2222-2222-2222-222222222222',
  '83333333-3333-3333-3333-333333333333'
);

INSERT INTO public.babies (id, household_id, name, deleted)
SELECT
  fixture.id,
  fixture.household_id,
  fixture.name,
  fixture.deleted
FROM (
  SELECT
    '8a000000-0000-0000-0000-000000000001'::uuid AS id,
    owner.household_id,
    'Snapshot Baby'::text AS name,
    false AS deleted
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000002'::uuid,
    owner.household_id,
    'Deleted Snapshot Baby'::text,
    true
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000003'::uuid,
    outsider.household_id,
    'Other Household Baby'::text,
    false
  FROM public.users AS outsider
  WHERE outsider.id = '83333333-3333-3333-3333-333333333333'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000004'::uuid,
    owner.household_id,
    'Sibling Snapshot Baby'::text,
    false
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000005'::uuid,
    owner.household_id,
    'Legacy Morning Snapshot Baby'::text,
    false
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000006'::uuid,
    owner.household_id,
    'Nap Rule Snapshot Baby'::text,
    false
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000007'::uuid,
    owner.household_id,
    'No Overnight Automatic Snapshot Baby'::text,
    false
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000008'::uuid,
    owner.household_id,
    'No Overnight Null Snapshot Baby'::text,
    false
  FROM public.users AS owner
  WHERE owner.id = '81111111-1111-1111-1111-111111111111'
) AS fixture;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '81111111-1111-1111-1111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    'Europe/Belgrade'
  );

  IF v_snapshot IS NULL
    OR v_snapshot->>'schemaVersion' <> '1'
    OR v_snapshot->>'babyId' <> '8a000000-0000-0000-0000-000000000001'
    OR v_snapshot->>'babyName' <> 'Snapshot Baby'
    OR v_snapshot->>'timezone' <> 'Europe/Belgrade'
    OR v_snapshot->'activeTimers' <> '[]'::jsonb
    OR v_snapshot->'activeTimer' <> 'null'::jsonb
    OR v_snapshot->'activities' IS NULL
    OR v_snapshot->'localDay'->>'startedAt' IS NULL
    OR v_snapshot->'localDay'->>'endsAt' IS NULL
    OR v_snapshot->>'serverAsOf' IS NULL
    OR v_snapshot->>'updatedAt' <> v_snapshot->>'serverAsOf'
  THEN
    RAISE EXCEPTION 'authorized owner received an invalid base snapshot: %', v_snapshot;
  END IF;

  IF pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000002',
    'Europe/Belgrade'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'deleted baby leaked to its own household owner';
  END IF;
END
$$;
RESET ROLE;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '82222222-2222-2222-2222-222222222222',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    'Europe/Belgrade'
  );
  IF v_snapshot->>'babyId' <> '8a000000-0000-0000-0000-000000000001' THEN
    RAISE EXCEPTION 'same-household caregiver could not read the selected baby snapshot';
  END IF;
END
$$;
RESET ROLE;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '83333333-3333-3333-3333-333333333333',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    'Europe/Belgrade'
  ) IS NOT NULL OR pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000002',
    'Europe/Belgrade'
  ) IS NOT NULL OR pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000099',
    'Europe/Belgrade'
  ) IS NOT NULL OR pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000003',
    'Invalid/Timezone'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'snapshot denial or timezone validation leaked a baby response';
  END IF;
END
$$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
DECLARE
  v_denied boolean := false;
BEGIN
  BEGIN
    PERFORM public.get_baby_activity_snapshot(
      '8a000000-0000-0000-0000-000000000001',
      'Europe/Belgrade'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;

  IF NOT v_denied THEN
    RAISE EXCEPTION 'anonymous caller executed the baby activity snapshot';
  END IF;
END
$$;
RESET ROLE;

\echo 'PASS: baby activity snapshot scopes one active baby to authenticated household members'

SELECT pg_catalog.set_config(
  'widget.snapshot_now',
  '2025-03-09T16:00:00Z',
  true
);

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '81111111-1111-1111-1111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    'America/New_York'
  );
  IF v_snapshot->'localDay'->>'startedAt' IS DISTINCT FROM '2025-03-09T05:00:00.000Z'
    OR v_snapshot->'localDay'->>'endsAt' IS DISTINCT FROM '2025-03-10T04:00:00.000Z'
  THEN
    RAISE EXCEPTION 'spring-forward RPC local day was not 23 hours: %', v_snapshot->'localDay';
  END IF;
END
$$;
RESET ROLE;

SELECT pg_catalog.set_config(
  'widget.snapshot_now',
  '2025-11-02T17:00:00Z',
  true
);

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    'America/New_York'
  );
  IF v_snapshot->'localDay'->>'startedAt' IS DISTINCT FROM '2025-11-02T04:00:00.000Z'
    OR v_snapshot->'localDay'->>'endsAt' IS DISTINCT FROM '2025-11-03T05:00:00.000Z'
  THEN
    RAISE EXCEPTION 'fall-back RPC local day was not 25 hours: %', v_snapshot->'localDay';
  END IF;
END
$$;
RESET ROLE;

SELECT pg_catalog.set_config('widget.snapshot_now', '', true);

\echo 'PASS: baby activity snapshot local day preserves DST transitions'

SELECT pg_catalog.set_config(
  'test.snapshot_timezone',
  zone.name,
  true
)
FROM pg_catalog.pg_timezone_names AS zone
WHERE EXTRACT(HOUR FROM pg_catalog.now() AT TIME ZONE zone.name) = 12
  AND zone.name NOT LIKE 'posix/%'
  AND zone.name NOT LIKE 'right/%'
ORDER BY zone.name
LIMIT 1;

UPDATE public.babies
SET birth_date = CASE id
  WHEN '8a000000-0000-0000-0000-000000000001' THEN CURRENT_DATE - 300
  WHEN '8a000000-0000-0000-0000-000000000005' THEN CURRENT_DATE - 300
  WHEN '8a000000-0000-0000-0000-000000000006' THEN CURRENT_DATE - 300
  WHEN '8a000000-0000-0000-0000-000000000007' THEN CURRENT_DATE - 300
  WHEN '8a000000-0000-0000-0000-000000000008' THEN CURRENT_DATE - 300
  ELSE CURRENT_DATE - 21
END
WHERE id IN (
  '8a000000-0000-0000-0000-000000000001',
  '8a000000-0000-0000-0000-000000000004',
  '8a000000-0000-0000-0000-000000000005',
  '8a000000-0000-0000-0000-000000000006',
  '8a000000-0000-0000-0000-000000000007',
  '8a000000-0000-0000-0000-000000000008'
);

INSERT INTO public.activity_goals (baby_id, goal_type, target_value, source)
VALUES
  ('8a000000-0000-0000-0000-000000000001', 'sleep', 780, 'custom'),
  ('8a000000-0000-0000-0000-000000000001', 'tummy_time', 3600, 'custom'),
  ('8a000000-0000-0000-0000-000000000004', 'sleep', 123, 'custom'),
  ('8a000000-0000-0000-0000-000000000004', 'tummy_time', 456, 'custom');

INSERT INTO public.wake_window_preferences (
  baby_id,
  enabled,
  nap_count,
  wake_window_slots,
  source,
  day_start_hour,
  day_end_hour,
  nap_continuation_minutes,
  timezone
)
VALUES (
  '8a000000-0000-0000-0000-000000000001',
  true,
  3,
  '[{"slotIndex":0,"label":"First","durationMinutes":90},{"slotIndex":1,"label":"Second","durationMinutes":120},{"slotIndex":2,"label":"Third","durationMinutes":150}]'::jsonb,
  'custom',
  6,
  19,
  25,
  pg_catalog.current_setting('test.snapshot_timezone')
), (
  '8a000000-0000-0000-0000-000000000004',
  true,
  1,
  '[{"slotIndex":0,"label":"Sibling First","durationMinutes":77},{"slotIndex":1,"label":"Sibling Second","durationMinutes":88},{"slotIndex":2,"label":"Sibling Third","durationMinutes":99}]'::jsonb,
  'custom',
  5,
  20,
  10,
  pg_catalog.current_setting('test.snapshot_timezone')
), (
  '8a000000-0000-0000-0000-000000000005',
  true,
  3,
  '[{"slotIndex":0,"label":"Legacy First","durationMinutes":90},{"slotIndex":1,"label":"Legacy Second","durationMinutes":120}]'::jsonb,
  'custom',
  6,
  19,
  25,
  pg_catalog.current_setting('test.snapshot_timezone')
), (
  '8a000000-0000-0000-0000-000000000006',
  true,
  2,
  '[{"slotIndex":0,"label":"Rule First","durationMinutes":90},{"slotIndex":1,"label":"Rule Second","durationMinutes":120}]'::jsonb,
  'custom',
  6,
  19,
  25,
  pg_catalog.current_setting('test.snapshot_timezone')
), (
  '8a000000-0000-0000-0000-000000000007',
  true,
  2,
  '[{"slotIndex":0,"label":"Automatic First","durationMinutes":90},{"slotIndex":1,"label":"Automatic Second","durationMinutes":120}]'::jsonb,
  'custom',
  6,
  19,
  25,
  pg_catalog.current_setting('test.snapshot_timezone')
), (
  '8a000000-0000-0000-0000-000000000008',
  true,
  2,
  '[{"slotIndex":0,"label":"Null First","durationMinutes":90},{"slotIndex":1,"label":"Null Second","durationMinutes":120}]'::jsonb,
  'custom',
  6,
  19,
  25,
  pg_catalog.current_setting('test.snapshot_timezone')
);

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.feedings (
  id, baby_id, logged_by, type, side, started_at, ended_at, duration_seconds, deleted
)
SELECT * FROM (
  SELECT '8f000000-0000-0000-0000-000000000001'::uuid, '8a000000-0000-0000-0000-000000000001'::uuid, '81111111-1111-1111-1111-111111111111'::uuid, 'breast'::varchar, 'left'::varchar, day_start + INTERVAL '7 hours', day_start + INTERVAL '7 hours 10 minutes', 600, false FROM clock
  UNION ALL
  SELECT '8f000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'breast', 'right', day_start + INTERVAL '7 hours 30 minutes', day_start + INTERVAL '7 hours 40 minutes', 600, false FROM clock
  UNION ALL
  SELECT '8f000000-0000-0000-0000-000000000003', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', 'bottle', NULL, day_start + INTERVAL '9 hours', day_start + INTERVAL '9 hours 10 minutes', 600, false FROM clock
  UNION ALL
  SELECT '8f000000-0000-0000-0000-000000000004', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'solid', NULL, day_start + INTERVAL '11 hours', NULL, NULL, true FROM clock
  UNION ALL
  SELECT '8f000000-0000-0000-0000-000000000005', '8a000000-0000-0000-0000-000000000003', '83333333-3333-3333-3333-333333333333', 'solid', NULL, day_start + INTERVAL '11 hours 30 minutes', NULL, NULL, false FROM clock
  UNION ALL
  SELECT '8f000000-0000-0000-0000-000000000006', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', 'solid', NULL, day_start + INTERVAL '11 hours 30 minutes', day_start + INTERVAL '11 hours 40 minutes', 600, false FROM clock
) AS rows;

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.sleep_sessions (
  id, baby_id, logged_by, type, started_at, ended_at, duration_seconds,
  morning_classification, morning_classification_version, deleted
)
SELECT * FROM (
  SELECT '81000000-0000-0000-0000-000000000001'::uuid, '8a000000-0000-0000-0000-000000000001'::uuid, '81111111-1111-1111-1111-111111111111'::uuid, 'night'::varchar, day_start + INTERVAL '30 minutes', day_start + INTERVAL '6 hours', 19800, 'automatic'::text, 1::smallint, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '8 hours', day_start + INTERVAL '8 hours 30 minutes', 1800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000003', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', 'nap', day_start + INTERVAL '8 hours 45 minutes', day_start + INTERVAL '9 hours', 900, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000004', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', 'nap', day_start + INTERVAL '10 hours', day_start + INTERVAL '10 hours 30 minutes', 1800, 'unresolved', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000005', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'night', day_start + INTERVAL '10 hours 45 minutes', day_start + INTERVAL '11 hours', 900, 'automatic', 1, true FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000008', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', 'night', day_start - INTERVAL '2 days' + INTERVAL '30 minutes', day_start - INTERVAL '2 days' + INTERVAL '6 hours', 19800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000010', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', 'nap', day_start - INTERVAL '1 day' + INTERVAL '8 hours', day_start - INTERVAL '1 day' + INTERVAL '8 hours 30 minutes', 1800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000009', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '11 hours 30 minutes', day_start + INTERVAL '11 hours 40 minutes', 600, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000011', '8a000000-0000-0000-0000-000000000005', '81111111-1111-1111-1111-111111111111', 'night', day_start - INTERVAL '4 hours', day_start + INTERVAL '4 hours', 28800, NULL, NULL, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000012', '8a000000-0000-0000-0000-000000000005', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '4 hours 40 minutes', day_start + INTERVAL '5 hours 30 minutes', 3000, NULL, NULL, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000016', '8a000000-0000-0000-0000-000000000005', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '5 hours 50 minutes', day_start + INTERVAL '6 hours 20 minutes', 1800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000013', '8a000000-0000-0000-0000-000000000006', '81111111-1111-1111-1111-111111111111', 'night', day_start - INTERVAL '4 hours', day_start + INTERVAL '4 hours', 28800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000014', '8a000000-0000-0000-0000-000000000006', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '4 hours 10 minutes', day_start + INTERVAL '4 hours 30 minutes', 1200, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000015', '8a000000-0000-0000-0000-000000000006', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '9 hours', day_start + INTERVAL '9 hours 10 minutes', 600, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000017', '8a000000-0000-0000-0000-000000000007', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '3 hours', day_start + INTERVAL '3 hours 30 minutes', 1800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000018', '8a000000-0000-0000-0000-000000000007', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '3 hours 50 minutes', day_start + INTERVAL '4 hours 20 minutes', 1800, 'automatic', 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000019', '8a000000-0000-0000-0000-000000000008', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '3 hours', day_start + INTERVAL '3 hours 30 minutes', 1800, NULL, 1, false FROM clock
  UNION ALL
  SELECT '81000000-0000-0000-0000-000000000020', '8a000000-0000-0000-0000-000000000008', '81111111-1111-1111-1111-111111111111', 'nap', day_start + INTERVAL '3 hours 50 minutes', day_start + INTERVAL '4 hours 20 minutes', 1800, NULL, 1, false FROM clock
) AS rows;

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.diapers (id, baby_id, logged_by, type, changed_at, deleted)
SELECT * FROM (
  SELECT '8d000000-0000-0000-0000-000000000001'::uuid, '8a000000-0000-0000-0000-000000000001'::uuid, '81111111-1111-1111-1111-111111111111'::uuid, 'wet'::varchar, day_start + INTERVAL '7 hours', false FROM clock
  UNION ALL SELECT '8d000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'dirty', day_start + INTERVAL '8 hours', false FROM clock
  UNION ALL SELECT '8d000000-0000-0000-0000-000000000003', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', 'mixed', day_start + INTERVAL '9 hours', false FROM clock
  UNION ALL SELECT '8d000000-0000-0000-0000-000000000004', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', 'dry', day_start + INTERVAL '10 hours', false FROM clock
  UNION ALL SELECT '8d000000-0000-0000-0000-000000000005', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'wet', day_start + INTERVAL '11 hours', true FROM clock
  UNION ALL SELECT '8d000000-0000-0000-0000-000000000006', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', 'dry', day_start + INTERVAL '11 hours 30 minutes', false FROM clock
) AS rows;

WITH clock AS (
  SELECT pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.pumping_sessions (id, baby_id, logged_by, started_at, ended_at, duration_seconds, amount_ml, side, deleted)
SELECT * FROM (
  SELECT '82000000-0000-0000-0000-000000000001'::uuid, '8a000000-0000-0000-0000-000000000001'::uuid, '81111111-1111-1111-1111-111111111111'::uuid, day_start + INTERVAL '7 hours', day_start + INTERVAL '7 hours 20 minutes', 1200, 50.50::numeric, 'left'::varchar, false FROM clock
  UNION ALL SELECT '82000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', day_start + INTERVAL '9 hours', day_start + INTERVAL '9 hours 20 minutes', 1200, 70.25, 'both', false FROM clock
  UNION ALL SELECT '82000000-0000-0000-0000-000000000003', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '11 hours', day_start + INTERVAL '11 hours 5 minutes', 300, 999, 'right', true FROM clock
  UNION ALL SELECT '82000000-0000-0000-0000-000000000004', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '11 hours 30 minutes', day_start + INTERVAL '11 hours 40 minutes', 600, 321, 'right', false FROM clock
) AS rows;

WITH clock AS (
  SELECT pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.growth_measurements (id, baby_id, logged_by, measured_at, weight_kg, height_cm, head_cm, deleted)
SELECT * FROM (
  SELECT '8e000000-0000-0000-0000-000000000001'::uuid, '8a000000-0000-0000-0000-000000000001'::uuid, '81111111-1111-1111-1111-111111111111'::uuid, day_start + INTERVAL '7 hours', 7.125::numeric, 68.5::numeric, 42.25::numeric, false FROM clock
  UNION ALL SELECT '8e000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '11 hours', 99, 99, 99, true FROM clock
  UNION ALL SELECT '8e000000-0000-0000-0000-000000000004', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '8 hours', 7.5, NULL, NULL, false FROM clock
  UNION ALL SELECT '8e000000-0000-0000-0000-000000000003', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '11 hours 30 minutes', 9.999, 99, 99, false FROM clock
) AS rows;

WITH clock AS (
  SELECT pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.tummy_time_sessions (id, baby_id, logged_by, started_at, ended_at, duration_seconds, deleted)
SELECT * FROM (
  SELECT '8c000000-0000-0000-0000-000000000001'::uuid, '8a000000-0000-0000-0000-000000000001'::uuid, '81111111-1111-1111-1111-111111111111'::uuid, day_start + INTERVAL '7 hours', day_start + INTERVAL '7 hours 10 minutes', 600, false FROM clock
  UNION ALL SELECT '8c000000-0000-0000-0000-000000000002', '8a000000-0000-0000-0000-000000000001', '82222222-2222-2222-2222-222222222222', day_start + INTERVAL '9 hours', day_start + INTERVAL '9 hours 15 minutes', 900, false FROM clock
  UNION ALL SELECT '8c000000-0000-0000-0000-000000000003', '8a000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '11 hours', day_start + INTERVAL '11 hours 30 minutes', 1800, true FROM clock
  UNION ALL SELECT '8c000000-0000-0000-0000-000000000004', '8a000000-0000-0000-0000-000000000004', '81111111-1111-1111-1111-111111111111', day_start + INTERVAL '11 hours 30 minutes', day_start + INTERVAL '11 hours 40 minutes', 600, false FROM clock
) AS rows;

WITH clock AS (
  SELECT pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.active_timers (baby_id, activity_type, started_by, started_at, timer_data)
SELECT * FROM (
  SELECT
    '8a000000-0000-0000-0000-000000000004'::uuid,
    'feeding'::varchar,
    '82222222-2222-2222-2222-222222222222'::uuid,
    day_start + INTERVAL '11 hours 45 minutes',
    '{"timerInstanceId":"sibling-timer","side":"right"}'::jsonb
  FROM clock
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000004',
    'sleep',
    '82222222-2222-2222-2222-222222222222',
    day_start + INTERVAL '5 hours',
    '{"timerInstanceId":"sibling-sleep-timer","type":"nap","morningClassification":"unresolved"}'::jsonb
  FROM clock
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000004',
    'pumping',
    '82222222-2222-2222-2222-222222222222',
    day_start + INTERVAL '11 hours 50 minutes',
    '{"timerInstanceId":"sibling-pumping-timer","side":"left"}'::jsonb
  FROM clock
  UNION ALL
  SELECT
    '8a000000-0000-0000-0000-000000000004',
    'tummy_time',
    '82222222-2222-2222-2222-222222222222',
    day_start + INTERVAL '11 hours 55 minutes',
    '{"timerInstanceId":"sibling-tummy-timer"}'::jsonb
  FROM clock
) AS rows;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '81111111-1111-1111-1111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
  v_sibling_snapshot jsonb;
  v_legacy_morning_snapshot jsonb;
  v_nap_rule_snapshot jsonb;
  v_no_overnight_automatic_snapshot jsonb;
  v_no_overnight_null_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );

  IF v_snapshot->'activities'->'feeding'->>'todayCount' <> '2'
    OR v_snapshot->'activeTimers' <> '[]'::jsonb
    OR v_snapshot->'activities'->'feeding'->>'lastType' <> 'bottle'
    OR v_snapshot->'activities'->'feeding'->'lastSide' <> 'null'::jsonb
    OR v_snapshot->'activities'->'feeding'->>'lastTime' IS NULL
    -- Today's sleep counts from the 06:00 day start, so the night that ended then adds nothing.
    OR v_snapshot->'activities'->'sleep'->>'todayMinutes' <> '75'
    OR v_snapshot->'activities'->'sleep'->>'goalMinutes' <> '780'
    OR v_snapshot->'activities'->'sleep'->>'lastDurationMinutes' <> '30'
    OR v_snapshot->'activities'->'sleep'->>'sleepType' <> 'nap'
    OR v_snapshot->'activities'->'sleep'->>'napCountToday' <> '2'
    OR v_snapshot->'activities'->'sleep'->>'wakeWindowMinutes' <> '150'
    OR v_snapshot->'activities'->'sleep'->>'wakeWindowSlotLabel' <> 'Third'
    OR v_snapshot->'activities'->'sleep'->>'wakeWindowRequiresNewbornOptIn' <> 'false'
    OR v_snapshot->'activities'->'sleep'->>'morningConfirmationPending' <> 'false'
    OR v_snapshot->'activities'->'sleep'->>'lastSleepEndedAt' IS NULL
    OR v_snapshot->'activities'->'diaper'->'todayCounts' <> '{"wet":1,"dirty":1,"mixed":1,"dry":1}'::jsonb
    OR v_snapshot->'activities'->'diaper'->>'lastType' <> 'dry'
    OR v_snapshot->'activities'->'pumping'->>'todayVolumeMl' <> '120.75'
    OR v_snapshot->'activities'->'pumping'->>'sessionCount' <> '2'
    OR v_snapshot->'activities'->'pumping'->>'lastSide' <> 'both'
    OR (v_snapshot->'activities'->'growth'->'lastMeasurement'->>'weightKg')::numeric <> 7.5
    OR v_snapshot->'activities'->'growth'->'lastMeasurement' ? 'heightCm'
    OR v_snapshot->'activities'->'growth'->'lastMeasurement' ? 'headCircumferenceCm'
    OR v_snapshot->'activities'->'tummyTime'->>'todayMinutes' <> '25'
    OR v_snapshot->'activities'->'tummyTime'->>'goalMinutes' <> '60'
    OR v_snapshot->'activities'->'tummyTime'->>'lastDurationMinutes' <> '15'
  THEN
    RAISE EXCEPTION 'snapshot fields diverged from shipped meanings or included tombstones: %', v_snapshot;
  END IF;

  v_sibling_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000004',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_sibling_snapshot->'activities'->'sleep'->>'napCountToday' IS DISTINCT FROM '0'
    OR v_sibling_snapshot->'activities'->'sleep'->>'wakeWindowMinutes' IS DISTINCT FROM '77'
    OR v_sibling_snapshot->'activities'->'sleep'->>'wakeWindowSlotLabel' IS DISTINCT FROM 'Sibling First'
    OR v_sibling_snapshot->'activities'->'sleep'->>'wakeWindowRequiresNewbornOptIn' IS DISTINCT FROM 'true'
    OR v_sibling_snapshot->'activities'->'sleep'->>'morningConfirmationPending' IS DISTINCT FROM 'true'
    OR pg_catalog.jsonb_array_length(v_sibling_snapshot->'activeTimers') <> 4
    OR v_sibling_snapshot->'activeTimers'->0->>'context' IS DISTINCT FROM 'Snapshot Member'
    OR v_sibling_snapshot->'activeTimers'->1->>'context' IS DISTINCT FROM 'Snapshot Member'
    OR v_sibling_snapshot->'activeTimers'->2->>'context' IS DISTINCT FROM 'Snapshot Member'
    OR v_sibling_snapshot->'activeTimers'->3->>'context' IS DISTINCT FROM 'Snapshot Member'
  THEN
    RAISE EXCEPTION 'historical night anchor changed the current nap count or wake slot: %', v_sibling_snapshot;
  END IF;

  v_legacy_morning_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000005',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_legacy_morning_snapshot->'activities'->'sleep'->>'napCountToday' IS DISTINCT FROM '0'
    OR v_legacy_morning_snapshot->'activities'->'sleep'->>'wakeWindowMinutes' IS DISTINCT FROM '90'
    OR v_legacy_morning_snapshot->'activities'->'sleep'->>'wakeWindowSlotLabel' IS DISTINCT FROM 'Legacy First'
  THEN
    RAISE EXCEPTION 'mixed legacy and current early-morning sleeps stopped acting as night continuations: %', v_legacy_morning_snapshot;
  END IF;

  v_nap_rule_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000006',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_nap_rule_snapshot->'activities'->'sleep'->>'napCountToday' IS DISTINCT FROM '0'
    OR v_nap_rule_snapshot->'activities'->'sleep'->>'wakeWindowMinutes' IS DISTINCT FROM '90'
    OR v_nap_rule_snapshot->'activities'->'sleep'->>'wakeWindowSlotLabel' IS DISTINCT FROM 'Rule First'
  THEN
    RAISE EXCEPTION 'morning continuation or 15-minute nap minimum diverged from shipped rules: %', v_nap_rule_snapshot;
  END IF;

  v_no_overnight_automatic_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000007',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_no_overnight_automatic_snapshot->'activities'->'sleep'->>'napCountToday' IS DISTINCT FROM '1'
    OR v_no_overnight_automatic_snapshot->'activities'->'sleep'->>'wakeWindowMinutes' IS DISTINCT FROM '120'
    OR v_no_overnight_automatic_snapshot->'activities'->'sleep'->>'wakeWindowSlotLabel' IS DISTINCT FROM 'Automatic Second'
    OR v_no_overnight_automatic_snapshot->'activities'->'sleep'->>'morningConfirmationPending' IS DISTINCT FROM 'true'
  THEN
    RAISE EXCEPTION 'no-overnight automatic morning diverged from shipped resolution: %', v_no_overnight_automatic_snapshot;
  END IF;

  v_no_overnight_null_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000008',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_no_overnight_null_snapshot->'activities'->'sleep'->>'napCountToday' IS DISTINCT FROM '1'
    OR v_no_overnight_null_snapshot->'activities'->'sleep'->>'wakeWindowMinutes' IS DISTINCT FROM '120'
    OR v_no_overnight_null_snapshot->'activities'->'sleep'->>'wakeWindowSlotLabel' IS DISTINCT FROM 'Null Second'
    OR v_no_overnight_null_snapshot->'activities'->'sleep'->>'morningConfirmationPending' IS DISTINCT FROM 'true'
  THEN
    RAISE EXCEPTION 'no-overnight versioned-null morning diverged from shipped resolution: %', v_no_overnight_null_snapshot;
  END IF;
END
$$;
RESET ROLE;

\echo 'PASS: baby activity snapshot returns every Widget summary field with shipped meanings'

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.active_timers (
  baby_id, activity_type, started_by, started_at, timer_data
)
SELECT
  '8a000000-0000-0000-0000-000000000001',
  'sleep',
  '82222222-2222-2222-2222-222222222222',
  day_start + INTERVAL '11 hours',
  '{"timerInstanceId":"modern-sleep-timer","activityId":"81000000-0000-0000-0000-000000000006","type":"nap","isPaused":false}'::jsonb
FROM clock;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '81111111-1111-1111-1111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF pg_catalog.jsonb_array_length(v_snapshot->'activeTimers') <> 1
    OR v_snapshot->'activeTimer' <> v_snapshot->'activeTimers'->0
    OR v_snapshot->'activeTimer'->>'timerInstanceId' <> 'modern-sleep-timer'
    OR v_snapshot->'activeTimer'->>'context' IS DISTINCT FROM 'Snapshot Member'
    OR v_snapshot->'activeTimer'->>'isRemote' <> 'true'
    OR v_snapshot->'activities'->'sleep'->>'isActive' <> 'true'
    OR v_snapshot->'activities'->'sleep'->>'lastDurationMinutes' <> '30'
    OR v_snapshot->'activities'->'sleep'->>'napCountToday' <> '2'
  THEN
    RAISE EXCEPTION 'lock-only state was not a coherent pre-stop snapshot: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '82222222-2222-2222-2222-222222222222',
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_snapshot->'activeTimer'->>'context' IS DISTINCT FROM 'nap'
    OR v_snapshot->'activeTimer'->>'isRemote' <> 'false'
  THEN
    RAISE EXCEPTION 'own timer context no longer carries sleep type: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.json_build_object(
    'sub', '81111111-1111-1111-1111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.sleep_sessions (
  id, baby_id, logged_by, type, started_at, ended_at, duration_seconds,
  morning_classification, morning_classification_version
)
SELECT
  '81000000-0000-0000-0000-000000000006',
  '8a000000-0000-0000-0000-000000000001',
  '82222222-2222-2222-2222-222222222222',
  'nap',
  day_start + INTERVAL '11 hours',
  day_start + INTERVAL '11 hours 20 minutes',
  1200,
  'automatic',
  1
FROM clock;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF pg_catalog.jsonb_array_length(v_snapshot->'activeTimers') <> 1
    OR v_snapshot->'activities'->'sleep'->>'lastDurationMinutes' <> '30'
    -- Home adds a saved sleep as soon as it arrives, so today's sleep does too.
    OR v_snapshot->'activities'->'sleep'->>'todayMinutes' <> '95'
    OR v_snapshot->'activities'->'sleep'->>'napCountToday' <> '2'
  THEN
    RAISE EXCEPTION 'matching completion plus lock leaked a partial post-stop summary: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

DELETE FROM public.active_timers
WHERE baby_id = '8a000000-0000-0000-0000-000000000001'
  AND activity_type = 'sleep';

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_snapshot->'activeTimers' <> '[]'::jsonb
    OR v_snapshot->'activeTimer' <> 'null'::jsonb
    OR v_snapshot->'activities'->'sleep'->>'isActive' <> 'false'
    OR v_snapshot->'activities'->'sleep'->>'lastDurationMinutes' <> '20'
    OR v_snapshot->'activities'->'sleep'->>'todayMinutes' <> '95'
    OR v_snapshot->'activities'->'sleep'->>'napCountToday' <> '3'
  THEN
    RAISE EXCEPTION 'released modern completion did not appear as one coherent post-stop snapshot: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.active_timers (
  baby_id, activity_type, started_by, started_at, timer_data
)
SELECT
  '8a000000-0000-0000-0000-000000000001',
  'sleep',
  '82222222-2222-2222-2222-222222222222',
  day_start + INTERVAL '11 hours 30 minutes',
  '{"sleepType":"nap"}'::jsonb
FROM clock;

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.sleep_sessions (
  id, baby_id, logged_by, type, started_at, ended_at, duration_seconds,
  morning_classification, morning_classification_version
)
SELECT
  '81000000-0000-0000-0000-000000000007',
  '8a000000-0000-0000-0000-000000000001',
  '82222222-2222-2222-2222-222222222222',
  'nap',
  day_start + INTERVAL '11 hours 30 minutes',
  day_start + INTERVAL '11 hours 40 minutes',
  600,
  'automatic',
  1
FROM clock;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF pg_catalog.jsonb_array_length(v_snapshot->'activeTimers') <> 1
    OR v_snapshot->'activities'->'sleep'->>'lastDurationMinutes' <> '20'
    OR v_snapshot->'activities'->'sleep'->>'napCountToday' <> '3'
  THEN
    RAISE EXCEPTION 'legacy completion identity leaked through its matching lock: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

DELETE FROM public.active_timers
WHERE baby_id = '8a000000-0000-0000-0000-000000000001'
  AND activity_type = 'sleep';

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF v_snapshot->'activeTimers' <> '[]'::jsonb
    OR v_snapshot->'activities'->'sleep'->>'lastDurationMinutes' <> '10'
    OR v_snapshot->'activities'->'sleep'->>'napCountToday' <> '3'
  THEN
    RAISE EXCEPTION 'released legacy completion did not enter the coherent summary: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

WITH clock AS (
  SELECT pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone')
  ) AT TIME ZONE pg_catalog.current_setting('test.snapshot_timezone') AS day_start
)
INSERT INTO public.active_timers (
  baby_id, activity_type, started_by, started_at, timer_data
)
SELECT
  '8a000000-0000-0000-0000-000000000001',
  'feeding',
  '81111111-1111-1111-1111-111111111111',
  day_start + INTERVAL '11 hours 50 minutes',
  '{"timerInstanceId":"own-feeding-without-side","type":"breast"}'::jsonb
FROM clock;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_snapshot jsonb;
BEGIN
  v_snapshot := pg_temp.checked_snapshot(
    '8a000000-0000-0000-0000-000000000001',
    pg_catalog.current_setting('test.snapshot_timezone')
  );
  IF pg_catalog.jsonb_array_length(v_snapshot->'activeTimers') <> 1
    OR v_snapshot->'activeTimer'->>'type' IS DISTINCT FROM 'feeding'
    OR v_snapshot->'activeTimer'->>'isRemote' IS DISTINCT FROM 'false'
    OR v_snapshot->'activeTimer' ? 'context'
  THEN
    RAISE EXCEPTION 'own feeding timer without a side invented a context label: %', v_snapshot;
  END IF;
END
$$;
RESET ROLE;

DELETE FROM public.active_timers
WHERE baby_id = '8a000000-0000-0000-0000-000000000001'
  AND activity_type = 'feeding';

\echo 'PASS: baby activity snapshot keeps lock-only, persisted-plus-lock, and released states coherent'
SET LOCAL ROLE authenticated;
SELECT pg_catalog.format(
  'MEASURE: baby activity snapshot payload_bytes=%s',
  pg_catalog.octet_length(
    pg_temp.checked_snapshot(
      '8a000000-0000-0000-0000-000000000001',
      pg_catalog.current_setting('test.snapshot_timezone')
    )::text
  )
);
EXPLAIN (ANALYZE, BUFFERS)
SELECT public.get_baby_activity_snapshot(
  '8a000000-0000-0000-0000-000000000001',
  pg_catalog.current_setting('test.snapshot_timezone')
);
RESET ROLE;
-- The history fixture uses the real schema and the same oracle as the smaller behavior cases.
\ir baby-activity-snapshot-history-fixture.sql
SELECT pg_temp.add_history(0,6);
SET LOCAL ROLE authenticated;
SELECT pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','UTC') IS NOT NULL AS week_equivalent;
RESET ROLE;
SELECT pg_temp.add_history(7,729);
SET LOCAL ROLE authenticated;
DO $$
DECLARE zone text;
BEGIN
  FOREACH zone IN ARRAY ARRAY['UTC','Europe/Belgrade','America/New_York'] LOOP
    PERFORM pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002', zone);
  END LOOP;
END $$;
RESET ROLE;
-- Latest records remain visible long after every day/morning window has passed.
SELECT set_config('widget.snapshot_now','2031-10-07T12:00:00Z',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE snapshot jsonb; kind text;
BEGIN
  snapshot := pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','UTC');
  FOREACH kind IN ARRAY ARRAY['feeding','sleep','diaper','pumping','tummyTime'] LOOP
    IF snapshot->'activities'->kind->>'lastTime' IS NULL THEN
      RAISE EXCEPTION 'old latest % disappeared',kind;
    END IF;
  END LOOP;
  IF snapshot->'activities'->'growth'->'lastMeasurement' = 'null'::jsonb THEN
    RAISE EXCEPTION 'old latest growth disappeared';
  END IF;
END $$;
RESET ROLE;

-- The same populated history is compared across midnight and both DST transitions.
DO $$
DECLARE instant text;
BEGIN
  FOREACH instant IN ARRAY ARRAY['2025-03-09T07:30:00Z','2025-11-02T06:30:00Z','2026-10-07T00:30:00Z'] LOOP
    PERFORM set_config('widget.snapshot_now',instant,true);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','America/New_York');
    RESET ROLE;
  END LOOP;
END $$;
SELECT set_config('widget.snapshot_now','2026-10-07T12:00:00Z',true);

-- A valid overnight anchor need not have a recent start time.
INSERT INTO public.sleep_sessions (baby_id,type,started_at,ended_at,duration_seconds)
VALUES ('87000000-0000-0000-0000-000000000002','night','2024-01-01','2026-10-07T05:30:00Z',3600);
SET LOCAL ROLE authenticated;
SELECT pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','UTC') IS NOT NULL AS old_overnight_equivalent;
RESET ROLE;

-- The start guard compares against the real clock, so running timers start relative to now().
SELECT set_config('widget.snapshot_now',
  to_char(pg_catalog.now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),true);
INSERT INTO public.active_timers (baby_id,activity_type,started_by,started_at,timer_data)
SELECT '87000000-0000-0000-0000-000000000002', kind,
  '87000000-0000-0000-0000-000000000001', pg_catalog.now() - INTERVAL '3 hours',
  jsonb_build_object('timerInstanceId','cost-' || kind, 'isPaused',false,'accumulatedSeconds',120)
FROM unnest(ARRAY['feeding','sleep','pumping','tummy_time']) kind;
SET LOCAL ROLE authenticated;
SELECT pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','UTC') IS NOT NULL AS running_timers_equivalent;
RESET ROLE;
UPDATE public.active_timers SET timer_data = timer_data || '{"isPaused":true}'::jsonb
WHERE baby_id='87000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','UTC') IS NOT NULL AS paused_timers_equivalent;
RESET ROLE;
UPDATE public.active_timers SET timer_data = timer_data || '{"totalPausedMs":600999.6}'::jsonb
WHERE baby_id='87000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
DO $$
DECLARE actual jsonb; timer jsonb; without_pause_totals jsonb;
BEGIN
  actual := public.get_baby_activity_snapshot('87000000-0000-0000-0000-000000000002','UTC');
  FOR timer IN SELECT value FROM pg_catalog.jsonb_array_elements(actual->'activeTimers') LOOP
    IF timer->>'type' = 'sleep' AND timer ? 'excludedPauseSeconds' THEN
      RAISE EXCEPTION 'sleep must keep counting its resumed pauses: %', timer;
    ELSIF timer->>'type' <> 'sleep' AND timer->>'excludedPauseSeconds' IS DISTINCT FROM '600' THEN
      RAISE EXCEPTION '% did not expose its resumed-pause total: %', timer->>'type', timer;
    END IF;
  END LOOP;
  SELECT pg_catalog.jsonb_agg(value - 'excludedPauseSeconds' ORDER BY ordinality)
  INTO without_pause_totals
  FROM pg_catalog.jsonb_array_elements(actual->'activeTimers') WITH ORDINALITY;
  actual := actual || pg_catalog.jsonb_build_object(
    'activeTimers', without_pause_totals, 'activeTimer', without_pause_totals->0);
  -- 061 left the running sleep out of today's total; snapshot-todays-sleep-tests.sql checks it.
  IF actual #- '{activities,sleep,todayMinutes}' IS DISTINCT FROM
    pg_temp.snapshot_061('87000000-0000-0000-0000-000000000002','UTC')
      #- '{activities,sleep,todayMinutes}' THEN
    RAISE EXCEPTION 'the resumed-pause total changed another snapshot field: %', actual;
  END IF;
END $$;
RESET ROLE;
UPDATE public.active_timers SET timer_data = timer_data - 'totalPausedMs'
WHERE baby_id='87000000-0000-0000-0000-000000000002';
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['feedings','sleep_sessions','diapers','pumping_sessions','growth_measurements','tummy_time_sessions'] LOOP
    EXECUTE format('UPDATE public.%I SET deleted = true WHERE baby_id = $1',relation)
      USING '87000000-0000-0000-0000-000000000002'::uuid;
  END LOOP;
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.checked_snapshot('87000000-0000-0000-0000-000000000002','UTC') IS NOT NULL AS deleted_history_equivalent;
RESET ROLE;
\echo 'PASS: snapshot 061 equivalence includes two years, old latest/overnight, DST, all timers and deleted history'
ROLLBACK;
