-- =====================================================================================================
-- C4 DASHBOARD  -  run the sync every 5 minutes, from inside Supabase (free, no GitHub or Vercel plan needed)
-- Run AFTER the site is deployed on Vercel and 01_schema.sql has been run.
--
-- 1. Replace the two placeholders below:
--        https://YOUR-SITE.vercel.app/api/sync      -> your real Vercel address + /api/sync
--        PASTE-THE-SYNC-SECRET-HERE                 -> the same value as the SYNC_SECRET setting in Vercel
-- 2. Supabase dashboard > SQL Editor > paste > Run.
--
-- The secret is stored inside this job definition, which only database admins (you) can read. Never share this file after
-- filling it in. If you ever change SYNC_SECRET in Vercel, run this file again with the new value (it replaces the old job).
-- =====================================================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- remove an older version of the job, if any
select cron.unschedule(jobid) from cron.job where jobname = 'c4-sync';

select cron.schedule('c4-sync', '*/5 * * * *', $job$
  select net.http_post(
    url     := 'https://YOUR-SITE.vercel.app/api/sync',
    headers := jsonb_build_object('Authorization', 'Bearer PASTE-THE-SYNC-SECRET-HERE', 'Content-Type', 'application/json'),
    body    := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
$job$);

-- ---- to check it is working (run these any time) -----------------------------------------------------
-- when did it last run, and did it succeed?         select start_time, status, return_message from cron.job_run_details order by start_time desc limit 5;
-- what did the sync endpoint answer?                 select created, status_code, left(content::text, 200) from net._http_response order by created desc limit 5;
-- the dashboard's own view of the last sync:         select synced_at, row_count, last_ok, last_error from public.c4_meta;
-- stop the schedule:                                 select cron.unschedule('c4-sync');
