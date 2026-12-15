-- Keep pg_net's reply log (net._http_response) small with an hourly VACUUM.
--
-- Why: pg_net 0.19.5 writes and deletes replies from a background worker that does not report
-- its table activity, so the table's counters stay at zero and autovacuum never runs on it.
-- Deleted rows are never cleaned up and the table only grows: production reached 1,522 MB for
-- about 5,700 live rows, and pg_net's own cleanup query became about 10% of all database work.
-- A plain VACUUM needs no activity counters. It takes no lock that blocks reads or writes.
-- Nothing in this repository reads net._http_response; outgoing calls wait in
-- net.http_request_queue, which this job does not touch.
--
-- HOW TO RUN THIS IN THE PRODUCTION SQL EDITOR
--
-- Run the whole file at once. Scheduling under an existing job name replaces that job, so a
-- second run changes nothing.
--
-- One-time step, production only, NOT part of this file: VACUUM stops new growth but does not
-- hand back the space already taken. To reclaim it, run this together with the file, in one run:
--
--   SET lock_timeout = '3s';
--   TRUNCATE TABLE net._http_response;
--
-- It drops the stored replies of the last 6 hours and nothing else. If it fails with a lock
-- timeout, nothing changed; run it again.
--
-- Rollback: SELECT cron.unschedule('vacuum-http-response');
-- pg_cron: https://github.com/citusdata/pg_cron
-- PostgreSQL: https://www.postgresql.org/docs/17/sql-vacuum.html

SELECT cron.schedule('vacuum-http-response', '15 * * * *',
  $cron$VACUUM net._http_response$cron$);
