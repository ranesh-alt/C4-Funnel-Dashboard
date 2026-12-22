-- =====================================================================================================
-- C4 DASHBOARD  -  Supabase schema                                         Run this ONCE (and again after updates):
-- Supabase dashboard > SQL Editor > New query > paste this whole file > Run.   It is safe to run repeatedly.
--
-- What it creates
--   c4_rows       one row per POC, current state. NO names, phones, e-mails, LinkedIn links, notes or startup names. (public numbers)
--   c4_people     one row per POC WITH name, startup, role and cleaned notes (phones / e-mails / links removed). Served ONLY through the key-protected /api/people.
--   c4_daily      one snapshot per day: how many POCs per KAM at each level (for trend charts later)
--   c4_meta       one row: when the last good sync happened, how many rows, last error
--   c4_sync_log   the last 500 sync attempts (counts and warnings only)
--   c4_replace()  called by the sync job: replaces the rows in ONE transaction (all or nothing)
--   c4_payload()  called by the dashboard's data endpoint: returns the whole dashboard data as JSON
--   c4_people_payload()  called by /api/people (needs the details key): returns the people list as JSON
--
-- Security: every table has row-level security ON with no policies, and all rights are taken away from the
-- public "anon" and "authenticated" roles. Only the server-side service role (Vercel's secret key) can use any of it.
-- So even if the public anon key leaks, it can read nothing here.
-- =====================================================================================================

create table if not exists public.c4_rows (
  id            integer generated always as identity primary key,
  source        text      not null,                                   -- which tracker the row came from
  kam           text      not null check (length(kam) > 0),
  start_level   text      check (start_level   ~ '^L[1-7][a-d]?$'),
  w             text[]    not null check (cardinality(w) = 13),       -- weekly levels W1..W13 (null = blank)
  current_level text      check (current_level ~ '^L[1-7][a-d]?$'),
  last_date     date,                                                 -- last interaction date
  last_type     smallint  check (last_type between 0 and 4),
  jobs          integer   not null default 0,
  interviews    integer   not null default 0,
  offers        integer   not null default 0,
  hired         boolean   not null default false,
  loc_poc       text,                                                 -- city group of the person   (Bengaluru, Mumbai, ...)
  loc_startup   text,                                                 -- city group of the startup's HQ
  synced_at     timestamptz not null default now()
);
alter table public.c4_rows add column if not exists loc_poc     text;
alter table public.c4_rows add column if not exists loc_startup text;
alter table public.c4_rows add column if not exists mesa_kam    text;                -- KAM: Mesa team member who owns the POC (Ranesh, Ritushri, Bhuvna)
-- L7 (offer made) is its own level now: widen the level checks on an existing database (safe to run again)
alter table public.c4_rows drop constraint if exists c4_rows_start_level_check;
alter table public.c4_rows drop constraint if exists c4_rows_current_level_check;
alter table public.c4_rows add constraint c4_rows_start_level_check   check (start_level   ~ '^L[1-7][a-d]?$');
alter table public.c4_rows add constraint c4_rows_current_level_check check (current_level ~ '^L[1-7][a-d]?$');
create index if not exists c4_rows_source_idx on public.c4_rows (source);

-- PEOPLE: names + cleaned notes. Locked down exactly like the other tables; only the service role can read it.
create table if not exists public.c4_people (
  id            integer generated always as identity primary key,
  source        text not null,
  kam           text not null,
  poc_name      text not null default '',
  startup       text not null default '',
  designation   text not null default '',
  loc_poc       text,
  loc_startup   text,
  current_level text check (current_level ~ '^L[1-7][a-d]?$'),
  last_date     date,
  notes         jsonb not null default '[]'::jsonb,                   -- [[kind, text], ...]  kinds 0..4, phone numbers / e-mails / links already removed
  redacted      integer not null default 0,                           -- how many contact details were removed from the notes
  synced_at     timestamptz not null default now()
);
create index if not exists c4_people_source_idx on public.c4_people (source);
alter table public.c4_people add column if not exists mesa_kam text;
alter table public.c4_people drop constraint if exists c4_people_current_level_check;
alter table public.c4_people add constraint c4_people_current_level_check check (current_level ~ '^L[1-7][a-d]?$');

create table if not exists public.c4_daily (
  day    date    not null,
  kam    text    not null,
  level  text    not null,                                            -- 'L1', 'L3b', ... or 'none'
  n      integer not null check (n >= 0),
  primary key (day, kam, level)
);

create table if not exists public.c4_meta (
  id            integer primary key check (id = 1),
  as_of         date,
  synced_at     timestamptz,           -- last GOOD sync
  row_count     integer,
  per_source    jsonb,                 -- {"Vinay": 170, ...}
  last_attempt  timestamptz,
  last_ok       boolean,
  last_error    text
);

create table if not exists public.c4_sync_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  ok      boolean     not null,
  message text,
  details jsonb
);

-- lock everything down
alter table public.c4_rows     enable row level security;
alter table public.c4_daily    enable row level security;
alter table public.c4_meta     enable row level security;
alter table public.c4_sync_log enable row level security;
alter table public.c4_people   enable row level security;
revoke all on public.c4_rows, public.c4_daily, public.c4_meta, public.c4_sync_log, public.c4_people from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon')          then revoke all on public.c4_rows, public.c4_daily, public.c4_meta, public.c4_sync_log, public.c4_people from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on public.c4_rows, public.c4_daily, public.c4_meta, public.c4_sync_log, public.c4_people from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role')  then grant all on public.c4_rows, public.c4_daily, public.c4_meta, public.c4_sync_log, public.c4_people to service_role; end if;
end $$;

-- ---------------------------------------------------------------------------------------------------
-- c4_replace(p jsonb): called by /api/sync with the service role.
--   p = { as_of: 'YYYY-MM-DD',
--         rows: [{source,k,sl,w:[13],cl,d,t,j,i,o,h,lp,ls,m}, ...],        -- the freshly read, SAFE rows
--         keep_sources: ['Aditi'],                                  -- trackers that could not be read: keep their old rows
--         daily: [{kam,level,n}, ...] | null,                       -- snapshot for as_of (null = do not touch the snapshot)
--         per_source: {...}, message: text, warning: text | null (set when a tracker was not updated), details: jsonb, force: bool }
-- All or nothing: if anything fails, nothing changes.
-- Refuses (error) when the new data has less than half the rows that would be replaced, unless force = true.
-- ---------------------------------------------------------------------------------------------------
create or replace function public.c4_replace(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  keep  text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p->'keep_sources', '[]'::jsonb))), '{}');
  n_new integer := jsonb_array_length(coalesce(p->'rows', '[]'::jsonb));
  n_old integer;
  asof  date := (p->>'as_of')::date;
  total integer;
begin
  if asof is null then raise exception 'as_of is required'; end if;
  select count(*) into n_old from public.c4_rows where source <> all (keep);
  if n_old >= 20 and n_new < n_old * 0.5 and not coalesce((p->>'force')::boolean, false) then
    raise exception 'suspicious drop: % rows would become %. Nothing was changed. Check the trackers (or send force=true).', n_old, n_new using errcode = 'P0001';
  end if;

  delete from public.c4_rows where source <> all (keep);
  insert into public.c4_rows (source, kam, start_level, w, current_level, last_date, last_type, jobs, interviews, offers, hired, loc_poc, loc_startup, mesa_kam, synced_at)
  select r.e->>'source', r.e->>'k', r.e->>'sl',
         array(select x from jsonb_array_elements_text(r.e->'w') with ordinality t(x, i) order by i),
         r.e->>'cl', nullif(r.e->>'d', '')::date, (r.e->>'t')::smallint,
         coalesce((r.e->>'j')::integer, 0), coalesce((r.e->>'i')::integer, 0), coalesce((r.e->>'o')::integer, 0),
         coalesce((r.e->>'h')::integer, 0) = 1, r.e->>'lp', r.e->>'ls', nullif(r.e->>'m', ''), now()
  from jsonb_array_elements(coalesce(p->'rows', '[]'::jsonb)) with ordinality r(e, ord)
  order by r.ord;

  delete from public.c4_people where source <> all (keep);
  insert into public.c4_people (source, kam, poc_name, startup, designation, loc_poc, loc_startup, current_level, last_date, notes, redacted, mesa_kam, synced_at)
  select r.e->>'source', r.e->>'k', coalesce(r.e->>'n', ''), coalesce(r.e->>'s', ''), coalesce(r.e->>'g', ''), r.e->>'lp', r.e->>'ls', r.e->>'c',
         nullif(r.e->>'d', '')::date, coalesce(r.e->'x', '[]'::jsonb), coalesce((r.e->>'rx')::integer, 0), nullif(r.e->>'m', ''), now()
  from jsonb_array_elements(coalesce(p->'people', '[]'::jsonb)) with ordinality r(e, ord)
  order by r.ord;

  if p->'daily' is not null and jsonb_typeof(p->'daily') = 'array' then
    delete from public.c4_daily where day = asof;
    insert into public.c4_daily (day, kam, level, n)
    select asof, d->>'kam', d->>'level', (d->>'n')::integer from jsonb_array_elements(p->'daily') d;
  end if;

  select count(*) into total from public.c4_rows;
  insert into public.c4_meta (id, as_of, synced_at, row_count, per_source, last_attempt, last_ok, last_error)
  values (1, asof, now(), total, p->'per_source', now(), coalesce(p->>'warning', '') = '', left(nullif(p->>'warning', ''), 500))
  on conflict (id) do update set as_of = excluded.as_of, synced_at = excluded.synced_at, row_count = excluded.row_count,
    per_source = excluded.per_source, last_attempt = excluded.last_attempt, last_ok = excluded.last_ok, last_error = excluded.last_error;

  insert into public.c4_sync_log (ok, message, details) values (coalesce(p->>'warning', '') = '', left(coalesce(p->>'message', 'sync ok'), 500), p->'details');
  delete from public.c4_sync_log where id <= (select max(id) - 500 from public.c4_sync_log);
  return jsonb_build_object('ok', true, 'rows', total, 'replaced', n_new, 'kept_sources', to_jsonb(keep));
end $$;

-- c4_log(p): record a FAILED attempt without touching the data. p = {message, details}
create or replace function public.c4_log(p jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.c4_meta (id, last_attempt, last_ok, last_error)
  values (1, now(), false, left(coalesce(p->>'message', 'failed'), 500))
  on conflict (id) do update set last_attempt = now(), last_ok = false, last_error = left(coalesce(p->>'message', 'failed'), 500);
  insert into public.c4_sync_log (ok, message, details) values (false, left(coalesce(p->>'message', 'failed'), 500), p->'details');
  delete from public.c4_sync_log where id <= (select max(id) - 500 from public.c4_sync_log);
end $$;

-- c4_payload(): everything the dashboard page needs, as one JSON value (the page contract: asOfIso, kams, rows[...])
create or replace function public.c4_payload() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'asOfIso',  coalesce((select as_of::text from public.c4_meta where id = 1), to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')),
    'builtAt',  (select synced_at from public.c4_meta where id = 1),
    'kams',     coalesce((select jsonb_agg(kam order by
                   case when kam = any ('{Vinay,Vijaylakshmi,Aditi,Firdose,Apoorva}'::text[]) then array_position('{Vinay,Vijaylakshmi,Aditi,Firdose,Apoorva}'::text[], kam)
                        when kam = 'Unassigned' then 1000 else 100 end, kam)
                 from (select distinct kam from public.c4_rows) k), '[]'::jsonb),
    'rows',     coalesce((select jsonb_agg(jsonb_build_object('k', kam, 'sl', start_level, 'w', to_jsonb(w), 'cl', current_level,
                   'd', last_date, 't', last_type, 'j', jobs, 'i', interviews, 'o', offers, 'h', case when hired then 1 else 0 end,
                   'lp', coalesce(loc_poc, 'To verify'), 'ls', coalesce(loc_startup, 'To verify'), 'm', mesa_kam) order by id)
                 from public.c4_rows), '[]'::jsonb)
  );
$$;

-- c4_people_payload(): the people list (names, startup, role, level, city, cleaned notes). Only /api/people calls this, and only with the details key.
create or replace function public.c4_people_payload() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'builtAt', (select synced_at from public.c4_meta where id = 1),
    'people',  coalesce((select jsonb_agg(jsonb_build_object('n', poc_name, 's', startup, 'g', designation, 'k', kam, 'lp', coalesce(loc_poc, 'To verify'), 'ls', coalesce(loc_startup, 'To verify'),
                   'c', current_level, 'd', last_date, 'x', notes, 'rx', redacted, 'm', mesa_kam) order by id) from public.c4_people), '[]'::jsonb)
  );
$$;

-- only the service role may run the functions
revoke all on function public.c4_replace(jsonb), public.c4_log(jsonb), public.c4_payload(), public.c4_people_payload() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon')          then revoke all on function public.c4_replace(jsonb), public.c4_log(jsonb), public.c4_payload(), public.c4_people_payload() from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on function public.c4_replace(jsonb), public.c4_log(jsonb), public.c4_payload(), public.c4_people_payload() from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role')  then grant execute on function public.c4_replace(jsonb), public.c4_log(jsonb), public.c4_payload(), public.c4_people_payload() to service_role; end if;
end $$;
