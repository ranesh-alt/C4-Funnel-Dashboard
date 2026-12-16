C4 FUNNEL DASHBOARD  -  VERCEL + SUPABASE VERSION                                START HERE
=====================================================================================

WHAT IT DOES
  KAM trackers (Google Sheets)  --every 5 min-->  /api/sync (Vercel)  -->  Supabase database  -->  /api/data  -->  the dashboard page

  * The sync reads the five "POC Tracker - <KAM>" tabs with a read-only Google service account.
  * It saves ONLY: KAM, levels per week, last-interaction date and type, jobs / interviews / offers / hired.
    Names, phones, e-mails, LinkedIn links, notes and startup names are never copied. They never reach Supabase or the browser.
  * Anyone with the link can open the dashboard (no login). Optional: add a key to the link (?key=...).
  * A daily snapshot of "how many POCs per KAM at each level" is saved too (table c4_daily) for trend charts later.

WHAT IS IN THIS FOLDER
  public/index.html        the dashboard page (your existing design)
  api/sync.js              reads the trackers, saves to Supabase      (called every 5 minutes)
  api/data.js              gives the page its data
  lib/                     the logic (merge rules, levels, dates), Google + Supabase connections, tracker list (lib/config.js)
  sql/01_schema.sql        creates the tables in Supabase  (run once)
  sql/02_schedule.sql      makes Supabase call /api/sync every 5 minutes  (run once, after the site is live)
  optional/                other ways to schedule the 5-minute sync (GitHub Actions)
  test/                    38 automated checks (run with:  npm test)  and a local demo (npm run demo)
  vercel.json              site settings           .env.example   the list of settings the app needs (placeholders only)

BEFORE YOU START
  [ ] Your manager / IT has OK'd putting this (aggregate) company data on Vercel and Supabase and on a public link.
  [ ] The tracker workbook is shared (Viewer) with the service account  c4-sheets-reader@turing-ember-517913-f8.iam.gserviceaccount.com
      and the Google Sheets API is enabled in that Google Cloud project.   (A 403 error from Google means the share is missing.)
  [ ] You have the service-account JSON file, and free accounts on supabase.com and vercel.com.
  Vercel's free "Hobby" plan is meant for non-commercial use and cannot run a job every 5 minutes. That is why the schedule runs
  from Supabase (step 5), which is free. If Vercel's terms matter for your company, use a paid plan.


STEP 1  SUPABASE: create the database                                       (~10 min)
  1. supabase.com > New project. Pick a name, a strong database password (save it), region = Mumbai if offered. Wait until it is ready.
  2. Left menu > SQL Editor > New query. Open  sql/01_schema.sql  in Notepad, copy everything, paste, click Run. "Success" = done.
     (Safe to run again later.)
  3. Project Settings > API (or "API Keys"): copy  Project URL  and the  service_role / secret  key. Keep them private.
     Do NOT use the anon / publishable key anywhere in this app: it is not needed.

STEP 2  VERCEL: put the site online                                           (~15 min)
  Easiest route (updates later are automatic):
    a. Create a PRIVATE repository on github.com and upload this folder to it (the .gitignore already keeps node_modules, keys and
       .env files out). Do not upload your service-account JSON.
    b. vercel.com > Add New > Project > import that repository. Framework Preset: Other. Leave Build Command and Output empty. Deploy.
  Alternative (no GitHub): in a terminal inside this folder run   npx vercel   then   npx vercel --prod   and follow the questions.
  3. Project > Settings > Environment Variables. Add these (Production):
       GOOGLE_SERVICE_ACCOUNT_JSON   open the key .json in Notepad, select ALL, copy, paste. Keep the line breaks as they are.
       SUPABASE_URL                  the Project URL from step 1
       SUPABASE_SERVICE_ROLE_KEY     the service_role / secret key from step 1
       SYNC_SECRET                   a long random text you make up (30+ characters). You will use the same text in step 5.
       DASH_KEY  (optional)          if set, the dashboard link must end with ?key=<this text>
  4. Deployments > the latest one > ... > Redeploy (settings only apply to NEW deployments).
  5. Settings > Deployment Protection: make sure the PRODUCTION site is NOT behind "Vercel Authentication", otherwise visitors are asked to
     log in to Vercel. (Preview links can stay protected.)

STEP 3  FIRST SYNC (by hand)                                                  (~2 min)
  In PowerShell (replace the two values):
     Invoke-RestMethod -Method Post -Uri "https://YOUR-SITE.vercel.app/api/sync" -Headers @{Authorization="Bearer YOUR_SYNC_SECRET"}
  Good answer:  ok : True  rows : about 462-478  perSource : Vinay ... Apoorva ... failed : {}
  Then open  https://YOUR-SITE.vercel.app/  (add ?key=... if you set DASH_KEY). You should see the dashboard.
  If the answer is an error, it says why. Common ones are in the table below.

STEP 4  Check the numbers
  Compare "POCs" and "Trusted connects" per KAM with the Apps Script dashboard. They should match, because the merge rules are the same code
  logic (tested: identical output on identical data).

STEP 5  Every 5 minutes, automatically                                        (~5 min)
  Open  sql/02_schedule.sql  in Notepad. Replace  YOUR-SITE.vercel.app  and  PASTE-THE-SYNC-SECRET-HERE.  Supabase > SQL Editor > run it.
  Wait 10 minutes, then run in the SQL Editor:
     select synced_at, row_count, last_ok, last_error from public.c4_meta;       -> synced_at should be within the last 5 minutes
  The dashboard also warns visitors by itself ("The 5-minute update seems to have stopped") if the data is older than 20 minutes.
  Other schedulers: optional/github-actions-sync.yml (GitHub, can run late) or vercel.cron.PRO-PLAN-ONLY.json (paid Vercel plan).

STEP 6  Share the link
  https://YOUR-SITE.vercel.app/            (or  /?key=YOUR_DASH_KEY  if you set a key).
  Search engines are told not to list it, but the link is the only protection. Anyone who has it can open it, and you cannot remove one
  person's access. To cut everyone off: change DASH_KEY (the old link stops working within ~5 minutes) or the site address.


LATER
  Update the app:       change files > push to GitHub (or  npx vercel --prod ). Tables: run sql/01_schema.sql again if it changed.
  A KAM tab is renamed: edit lib/config.js (tab names) and redeploy. A new KAM: add a line there.
  New season dates:     W1 (Monday of week 1) is set in lib/c4.js  (W1)  and in public/index.html  (CFG.W1).
  Rotate secrets:       Google: Cloud console > service account > Keys > delete the old key, create a new one, paste into Vercel, redeploy.
                        Supabase: Project Settings > API > roll the secret key, paste into Vercel, redeploy. SYNC_SECRET: change it in Vercel
                        AND re-run sql/02_schedule.sql with the new value.
  Look at the history:  select * from public.c4_daily order by day desc, kam;     select * from public.c4_sync_log order by id desc limit 20;

IF SOMETHING GOES WRONG
  Message from /api/sync                                  What it means / what to do
  ------------------------------------------------------  ----------------------------------------------------------------------------
  Unauthorised                                            SYNC_SECRET missing in Vercel, or the Bearer text does not match it exactly. Redeploy after changing it.
  Missing settings: ...                                   The listed setting names are not set in Vercel (Production). Redeploy.
  Cannot open the tracker workbook ... share ... with ... The workbook is not shared (Viewer) with the service-account address.
  ... enable the Google Sheets API                        APIs & Services > Library > Google Sheets API > Enable. Wait 2 minutes.
  Google login failed                                     Key file pasted incompletely or key deleted. Create a new key and paste the whole file.
  tab "POC Tracker - X" not found                         A tab was renamed. Fix lib/config.js (or rename it back). That KAM's old rows stay in the dashboard meanwhile.
  header row not found                                    The tab no longer has "POC name" and "Startup" in the first 25 rows.
  suspicious drop: N rows would become M                  Fewer than half the rows came back. Nothing was changed. Check the trackers; if the drop is real, call /api/sync?force=1.
  Supabase c4_replace failed ... does not exist           01_schema.sql has not been run (or ran in a different project).
  Dashboard asks to log in to Vercel                      Settings > Deployment Protection (step 2.5).
  Dashboard says "needs an access key"                    The link is missing ?key=... (DASH_KEY is set).
  Dashboard says the update stopped                       The schedule is not running: check  select * from cron.job_run_details order by start_time desc limit 5;

WHAT WAS TESTED (on this PC, with fake Google and Supabase servers and a real Postgres engine)  -  38 automated checks, all passing:
  * identical output to the live Apps Script code on the same tracker data (462 POCs, per-KAM counts)
  * the Google service-account login (signed token, read-only scope), 5 tabs read in one call, dates as Google serial numbers
  * the database: all-or-nothing replace, a tracker that fails keeps its old rows, rows deleted in a tracker disappear, a sudden collapse of
    the data is refused, daily snapshots, 500-entry log, empty first run
  * lock-down: the public anon key and logged-in users cannot read or run anything; only the server key can
  * no personal text from the trackers exists anywhere in the database or in the public response
  * the page in a browser: all KAM filters, weekly/monthly, Refresh, access key, "no data yet", "update stopped" warning
NOT TESTED (needs your real accounts): the live Google API with your workbook, the live Supabase (pg_cron / pg_net run only there),
  Vercel's own runtime and cron, and the exact wording of the Vercel / Supabase screens (they change; the ideas stay the same).
