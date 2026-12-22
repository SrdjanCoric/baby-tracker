-- Proves migration 079: the time zone lookup table, its access rules, and that the snapshot
-- answers exactly as migration 077 does. psql can only resolve \ir paths relative to this file,
-- not read a file's text, so run it with the migrations folder:
--   psql -v migrations_dir="$PWD/supabase/migrations" -f scripts/sql/snapshot-timezone-lookup-tests.sql
\set ON_ERROR_STOP on
\set snapshot_077_source `cat :'migrations_dir'/077_snapshot_resumed_pause_total.sql`
\set snapshot_079_source `cat :'migrations_dir'/079_snapshot_timezone_lookup.sql`

-- A failed cat does not stop psql, so refuse to go on before anything below is committed.
CREATE TEMP TABLE migration_source (version text PRIMARY KEY, source text NOT NULL);
INSERT INTO migration_source VALUES ('077', :'snapshot_077_source'), ('079', :'snapshot_079_source');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM migration_source WHERE source = '') THEN
    RAISE EXCEPTION 'migration text not loaded; run with -v migrations_dir=<path of supabase/migrations>';
  END IF;
END $$;

CREATE FUNCTION pg_temp.lookup_migration_state() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT pg_catalog.jsonb_build_object(
    'rows', (SELECT pg_catalog.jsonb_agg(name ORDER BY name) FROM public.snapshot_timezone_names),
    'table', (
      SELECT pg_catalog.jsonb_build_object('acl', c.relacl, 'rls', c.relrowsecurity,
        'force_rls', c.relforcerowsecurity, 'owner', c.relowner::regrole::text)
      FROM pg_catalog.pg_class AS c WHERE c.oid = 'public.snapshot_timezone_names'::regclass),
    'policies', (
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name', p.polname,
        'cmd', p.polcmd, 'permissive', p.polpermissive, 'roles', p.polroles::regrole[]::text[],
        'qual', pg_catalog.pg_get_expr(p.polqual, p.polrelid),
        'check', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname)
      FROM pg_catalog.pg_policy AS p WHERE p.polrelid = 'public.snapshot_timezone_names'::regclass),
    'function', (
      SELECT pg_catalog.jsonb_build_object('definition', pg_catalog.pg_get_functiondef(p.oid),
        'acl', p.proacl, 'owner', p.proowner::regrole::text, 'comment',
        pg_catalog.obj_description(p.oid, 'pg_proc'))
      FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'public.get_baby_activity_snapshot(uuid,text)'::regprocedure)
  )
$$;
CREATE TEMP TABLE lookup_state_before AS SELECT pg_temp.lookup_migration_state() AS state;

-- Committed on purpose: the second run must re-add a lost name and drop a stale one. Both
-- statements can be repeated, so a run that stopped before 079 repaired the table does not block
-- the next one.
DELETE FROM public.snapshot_timezone_names WHERE name = 'Europe/Belgrade';
INSERT INTO public.snapshot_timezone_names (name) VALUES ('Snapshot/Stale_Zone') ON CONFLICT DO NOTHING;
\i :migrations_dir/079_snapshot_timezone_lookup.sql
-- 084 later replaced the function, so running 079 again must be followed by 084, as in production.
\i :migrations_dir/084_snapshot_todays_sleep.sql

DO $$
DECLARE
  before jsonb := (SELECT state FROM lookup_state_before) - 'rows';
  after jsonb := pg_temp.lookup_migration_state();
  accepted_rows jsonb := (
    SELECT pg_catalog.jsonb_agg(zone.name ORDER BY zone.name)
    FROM pg_catalog.pg_timezone_names AS zone
    WHERE zone.name NOT LIKE 'posix/%' AND zone.name NOT LIKE 'right/%');
BEGIN
  IF after->'rows' IS DISTINCT FROM accepted_rows THEN
    RAISE EXCEPTION 'running 079 again left the lookup rows different from the accepted names';
  END IF;
  IF (after - 'rows') IS DISTINCT FROM before THEN
    RAISE EXCEPTION 'running 079 again changed: %', (
      SELECT pg_catalog.string_agg(item.key, ', ')
      FROM pg_catalog.jsonb_each(before) AS item
      WHERE item.value IS DISTINCT FROM after->item.key);
  END IF;
END $$;
\echo 'PASS: running 079 again restores the accepted names and keeps the access rules and function'

BEGIN;

CREATE FUNCTION pg_temp.header_check_query() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  source text := (SELECT m.source FROM migration_source AS m WHERE m.version = '079');
  header text := pg_catalog.split_part(source, E'\nBEGIN;\n', 1);
  statements text := pg_catalog.regexp_replace(source, '^--.*$', '', 'gn');
  query text;
BEGIN
  IF header NOT LIKE '%HOW TO RUN THIS IN THE PRODUCTION SQL EDITOR%'
    OR header NOT LIKE '%Select PART 1%' OR header NOT LIKE '%Select PART 2%'
    OR header NOT LIKE '%Rollback: run the function definition from migration 077%' THEN
    RAISE EXCEPTION '079 header must give the two production runs and the rollback';
  END IF;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.regexp_matches(statements, '^BEGIN;$', 'gn')) <> 2
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.regexp_matches(statements, '^COMMIT;$', 'gn')) <> 2
    OR statements !~ '^\s*BEGIN;\s+SET LOCAL lock_timeout = ''[0-9]+m?s'';\s+CREATE TABLE IF NOT EXISTS public\.snapshot_timezone_names.*\nCOMMIT;\s+BEGIN;\s+CREATE OR REPLACE FUNCTION public\.get_baby_activity_snapshot\(.*\$\$;\s+COMMIT;\s*$' THEN
    RAISE EXCEPTION '079 must be part 1 (the table) and part 2 (the function), each in its own transaction';
  END IF;
  query := pg_catalog.substring(header, E'\n-- Check query:\n--\n((?:--   [^\n]*\n)+)');
  IF query IS NULL THEN
    RAISE EXCEPTION '079 header has no check query';
  END IF;
  RETURN pg_catalog.regexp_replace(query, '^--   ', '', 'gn');
END $$;

DO $$
DECLARE
  statements text := pg_catalog.regexp_replace(
    (SELECT m.source FROM migration_source AS m WHERE m.version = '079'), '^--.*$', '', 'gn');
BEGIN
  IF statements !~ '^\s*BEGIN;\s+SET LOCAL lock_timeout = ''[0-9]+m?s'';\s+CREATE TABLE IF NOT EXISTS' THEN
    RAISE EXCEPTION '079 part 1 must set a lock timeout as its first statement inside its transaction';
  END IF;
END $$;
\echo 'PASS: 079 part 1 sets a lock timeout inside its transaction'

DO $$
DECLARE matches boolean;
BEGIN
  EXECUTE pg_temp.header_check_query() INTO matches;
  IF matches IS NOT TRUE THEN
    RAISE EXCEPTION 'the 079 header check query must read true after 079 runs';
  END IF;
END $$;

CREATE TEMP TABLE accepted_timezone_names AS
SELECT zone.name
FROM pg_catalog.pg_timezone_names AS zone
WHERE zone.name NOT LIKE 'posix/%'
  AND zone.name NOT LIKE 'right/%';

DO $$
DECLARE
  lookup regclass := pg_catalog.to_regclass('public.snapshot_timezone_names');
  role_name text;
  privilege text;
BEGIN
  IF lookup IS NULL THEN
    RAISE EXCEPTION 'public.snapshot_timezone_names is missing';
  END IF;
  IF (SELECT pg_catalog.count(*) FROM accepted_timezone_names) = 0 THEN
    RAISE EXCEPTION 'this database lists no accepted time zone names';
  END IF;
  IF ARRAY(
    SELECT a.attname::text || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod)
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = lookup AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attnum
  ) IS DISTINCT FROM ARRAY['name text'] THEN
    RAISE EXCEPTION 'the lookup table must have exactly one column, name text';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index AS i
    WHERE i.indrelid = lookup AND i.indisprimary AND i.indnatts = 1 AND i.indkey[0] = 1
  ) THEN
    RAISE EXCEPTION 'name must be the lookup table''s primary key';
  END IF;
  IF EXISTS (
    SELECT name FROM public.snapshot_timezone_names
    EXCEPT SELECT name FROM accepted_timezone_names
  ) OR EXISTS (
    SELECT name FROM accepted_timezone_names
    EXCEPT SELECT name FROM public.snapshot_timezone_names
  ) THEN
    RAISE EXCEPTION 'the lookup table does not hold exactly the accepted names';
  END IF;

  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = lookup) THEN
    RAISE EXCEPTION 'row level security must be on for the lookup table';
  END IF;
  IF (
    SELECT pg_catalog.array_agg(
      p.polcmd::text || ' ' || p.polpermissive::text || ' '
      || pg_catalog.array_to_string(ARRAY(
        SELECT CASE WHEN r = 0 THEN 'public' ELSE r::regrole::text END
        FROM pg_catalog.unnest(p.polroles) AS r ORDER BY 1), ',')
      || ' ' || COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '-')
      || ' ' || COALESCE(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), '-'))
    FROM pg_catalog.pg_policy AS p
    WHERE p.polrelid = lookup
  ) IS DISTINCT FROM ARRAY['r true authenticated true -'] THEN
    RAISE EXCEPTION 'the lookup table needs exactly one rule: authenticated reads every row';
  END IF;

  IF NOT pg_catalog.has_table_privilege('authenticated', lookup, 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must read the lookup table';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['authenticated', 'anon'] LOOP
    FOREACH privilege IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF pg_catalog.has_table_privilege(role_name, lookup, privilege) THEN
        RAISE EXCEPTION '% must not have % on the lookup table', role_name, privilege;
      END IF;
    END LOOP;
  END LOOP;
  IF pg_catalog.has_table_privilege('anon', lookup, 'SELECT') THEN
    RAISE EXCEPTION 'anon must not read the lookup table';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication_tables AS published
    WHERE published.schemaname = 'public' AND published.tablename = 'snapshot_timezone_names'
  ) THEN
    RAISE EXCEPTION 'the lookup table must not be in a Realtime publication';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF (SELECT pg_catalog.count(*) FROM public.snapshot_timezone_names) <> (
    SELECT pg_catalog.count(*) FROM pg_catalog.pg_timezone_names AS zone
    WHERE zone.name NOT LIKE 'posix/%' AND zone.name NOT LIKE 'right/%'
  ) THEN
    RAISE EXCEPTION 'authenticated must see every lookup row';
  END IF;
  BEGIN
    INSERT INTO public.snapshot_timezone_names (name) VALUES ('Snapshot/Write_Test');
    RAISE EXCEPTION 'authenticated inserted a lookup row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.snapshot_timezone_names SET name = name || 'x';
    RAISE EXCEPTION 'authenticated updated lookup rows';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.snapshot_timezone_names;
    RAISE EXCEPTION 'authenticated deleted lookup rows';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    TRUNCATE public.snapshot_timezone_names;
    RAISE EXCEPTION 'authenticated truncated the lookup table';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public.snapshot_timezone_names LIMIT 1;
    RAISE EXCEPTION 'anon read the lookup table';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.snapshot_timezone_names (name) VALUES ('Snapshot/Write_Test');
    RAISE EXCEPTION 'anon inserted a lookup row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
\echo 'PASS: snapshot time zone lookup holds the accepted names; authenticated reads only, anon gets nothing'

-- The reference is 077's own statement, renamed into pg_temp; the public function is untouched.
DO $$
DECLARE
  source text := (SELECT m.source FROM migration_source AS m WHERE m.version = '077');
  statement text;
BEGIN
  statement := pg_catalog.substring(source,
    '(CREATE OR REPLACE FUNCTION public\.get_baby_activity_snapshot\(.*\$\$;)');
  IF statement IS NULL THEN
    RAISE EXCEPTION 'migration 077 has no get_baby_activity_snapshot definition';
  END IF;
  IF pg_catalog.regexp_replace(pg_catalog.replace(source, statement, ''), '^--.*$', '', 'gn')
      !~ '^\s*BEGIN;\s*COMMIT;\s*$' THEN
    RAISE EXCEPTION 'migration 077 holds more than the function definition';
  END IF;
  EXECUTE pg_catalog.replace(statement,
    'CREATE OR REPLACE FUNCTION public.get_baby_activity_snapshot(',
    'CREATE FUNCTION pg_temp.snapshot_077(');
END $$;

CREATE FUNCTION pg_temp.matches_077(baby uuid, zone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE actual jsonb; expected jsonb;
BEGIN
  actual := public.get_baby_activity_snapshot(baby, zone);
  expected := pg_temp.snapshot_077(baby, zone);
  -- 084 changed today's sleep on purpose; snapshot-todays-sleep-tests.sql checks that number.
  IF actual IS NOT NULL AND expected IS NOT NULL THEN
    expected := pg_catalog.jsonb_set(expected, '{activities,sleep,todayMinutes}',
      actual #> '{activities,sleep,todayMinutes}');
  END IF;
  IF actual::text IS DISTINCT FROM expected::text THEN
    RAISE EXCEPTION 'snapshot differs from 077 for baby %, zone %: actual %, expected %',
      baby, pg_catalog.quote_nullable(zone), actual, expected;
  END IF;
  RETURN expected;
END $$;

\ir baby-activity-snapshot-history-fixture.sql
SELECT pg_temp.add_history(0, 6);
INSERT INTO public.active_timers (baby_id, activity_type, started_by, started_at, timer_data)
VALUES ('87000000-0000-0000-0000-000000000002', 'sleep', '87000000-0000-0000-0000-000000000001',
  pg_catalog.now() - INTERVAL '3 hours', '{"timerInstanceId":"lookup-sleep","isPaused":false}');
INSERT INTO auth.users (id, email) VALUES
  ('88000000-0000-0000-0000-000000000001', 'snapshot-lookup-outsider@example.invalid');
INSERT INTO public.babies (id, household_id, name, deleted)
SELECT '87000000-0000-0000-0000-000000000003'::uuid, household_id, 'Deleted Lookup Baby', true
FROM public.users WHERE id = '87000000-0000-0000-0000-000000000001'
UNION ALL
SELECT '88000000-0000-0000-0000-000000000002', household_id, 'Other Household Lookup Baby', false
FROM public.users WHERE id = '88000000-0000-0000-0000-000000000001';

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  zone text;
  accepted boolean;
  expected jsonb;
  baby uuid;
BEGIN
  FOR zone, accepted IN
    SELECT listed.name, listed.name NOT LIKE 'posix/%' AND listed.name NOT LIKE 'right/%'
    FROM pg_catalog.pg_timezone_names AS listed
  LOOP
    expected := pg_temp.matches_077('87000000-0000-0000-0000-000000000002', zone);
    IF accepted AND expected->>'timezone' IS DISTINCT FROM zone THEN
      RAISE EXCEPTION '077 gave no snapshot for accepted name %', zone;
    ELSIF NOT accepted AND expected IS NOT NULL THEN
      RAISE EXCEPTION '077 gave a snapshot for rejected name %', zone;
    END IF;
  END LOOP;

  FOREACH zone IN ARRAY ARRAY['Invalid/Timezone', 'europe/belgrade', 'EUROPE/BELGRADE',
    'posix/Europe/Belgrade', 'right/Europe/Belgrade', 'CEST', 'UTC+3', '', NULL]
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_timezone_names AS listed
      WHERE listed.name = zone AND listed.name NOT LIKE 'posix/%' AND listed.name NOT LIKE 'right/%'
    ) THEN
      RAISE EXCEPTION 'rejected input % is an accepted name here', zone;
    END IF;
    IF pg_temp.matches_077('87000000-0000-0000-0000-000000000002', zone) IS NOT NULL THEN
      RAISE EXCEPTION '077 gave a snapshot for rejected input %', pg_catalog.quote_nullable(zone);
    END IF;
  END LOOP;

  FOREACH baby IN ARRAY ARRAY['88000000-0000-0000-0000-000000000002',
    '89000000-0000-0000-0000-000000000009', '87000000-0000-0000-0000-000000000003']::uuid[]
  LOOP
    FOREACH zone IN ARRAY ARRAY['Europe/Belgrade', 'Invalid/Timezone'] LOOP
      IF pg_temp.matches_077(baby, zone) IS NOT NULL THEN
        RAISE EXCEPTION '077 gave a snapshot for hidden baby % in %', baby, zone;
      END IF;
    END LOOP;
  END LOOP;
END $$;
RESET ROLE;
\echo 'PASS: the snapshot matches 077 for every listed time zone, every rejected input and every hidden baby'

DELETE FROM public.snapshot_timezone_names WHERE name = 'Europe/Belgrade';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.snapshot_timezone_names WHERE name = 'Europe/Belgrade') THEN
    RAISE EXCEPTION 'Europe/Belgrade must be missing from the lookup table for this check';
  END IF;
  IF pg_temp.matches_077('87000000-0000-0000-0000-000000000002', 'Europe/Belgrade')->>'timezone'
      IS DISTINCT FROM 'Europe/Belgrade' THEN
    RAISE EXCEPTION 'an accepted name missing from the lookup table lost its snapshot';
  END IF;
END $$;
RESET ROLE;
\echo 'PASS: an accepted name missing from the lookup table still gets the 077 snapshot'

DO $$
DECLARE matches boolean;
BEGIN
  EXECUTE pg_temp.header_check_query() INTO matches;
  IF matches IS NOT FALSE THEN
    RAISE EXCEPTION 'the 079 header check query must read false when an accepted name is missing';
  END IF;
END $$;
\echo 'PASS: the 079 header gives both production runs, a check query that works, and the rollback'

ROLLBACK;
