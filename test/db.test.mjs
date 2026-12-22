import test from 'node:test';
import assert from 'node:assert/strict';
import { newDb, rpc, schemaSql, sourcesFromTabs, tabs } from './helpers.mjs';
import { prepare } from '../lib/sync.js';
import * as C from '../lib/c4.js';

const TODAY = '2026-12-16';

test('schema loads, and can be run again without errors', async () => {
  const db = await newDb();
  await db.exec(schemaSql);                                   // second run: "create if not exists" / "create or replace"
  const t = await db.query("select table_name from information_schema.tables where table_schema='public' order by 1");
  assert.deepEqual(t.rows.map((r) => r.table_name), ['c4_daily', 'c4_meta', 'c4_people', 'c4_rows', 'c4_sync_log']);
});

test('real data goes in and comes back identical to what the sync computed (462 rows)', async () => {
  const db = await newDb();
  const { body } = prepare(sourcesFromTabs(), TODAY);
  const out = await rpc(db, 'c4_replace', body);
  assert.equal(out.ok, true); assert.equal(out.rows, 462);

  const got = await rpc(db, 'c4_payload');
  const m = C.mergeSources(sourcesFromTabs());
  const want = C.buildPayload(m.headers, m.rows.map((o) => m.headers.map((h) => (o[h] == null ? '' : o[h]))), TODAY);
  assert.deepEqual(got.rows, want.rows, 'rows differ after the round trip through Postgres');
  assert.deepEqual(got.kams, want.kams);
  assert.equal(got.asOfIso, TODAY);
  assert.ok(got.builtAt);

  const meta = (await db.query('select * from c4_meta')).rows[0];
  assert.equal(meta.row_count, 462); assert.equal(meta.last_ok, true); assert.equal(meta.last_error, null);
  // rows are counted by the tracker they came from (rows with no KAM still belong to their tracker and show as 'Unassigned')
  assert.deepEqual(meta.per_source, { Vinay: 171, Vijaylakshmi: 81, Aditi: 122, Firdose: 61, Apoorva: 27 });
});

test('running the same sync twice does not duplicate anything', async () => {
  const db = await newDb();
  const { body } = prepare(sourcesFromTabs(), TODAY);
  await rpc(db, 'c4_replace', body); await rpc(db, 'c4_replace', body);
  assert.equal((await db.query('select count(*)::int n from c4_rows')).rows[0].n, 462);
  assert.equal((await db.query('select count(*)::int n from c4_daily')).rows[0].n, body.daily.length);
  assert.equal((await db.query('select count(*)::int n from c4_sync_log')).rows[0].n, 2);
});

test('rows removed from a tracker are removed from the database', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  const t2 = JSON.parse(JSON.stringify(tabs)); t2.Vinay = t2.Vinay.slice(0, t2.Vinay.length - 10);
  const { body } = prepare(sourcesFromTabs(t2), TODAY);
  await rpc(db, 'c4_replace', body);
  const n = (await db.query('select count(*)::int n from c4_rows')).rows[0].n;
  assert.equal(n, body.rows.length); assert.ok(n < 462);
});

test('a tracker that fails keeps its old rows; the others update; a warning is recorded; no partial daily snapshot', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  const dailyBefore = (await db.query("select count(*)::int n from c4_daily where day='2026-12-16'")).rows[0].n;
  const s = sourcesFromTabs(); s.find((x) => x.label === 'Aditi').error = 'HTTP 403';
  const { body, summary } = prepare(s, '2026-12-17');
  assert.deepEqual(body.keep_sources, ['Aditi']); assert.equal(body.daily, null); assert.deepEqual(summary.failed, ['Aditi']);
  const out = await rpc(db, 'c4_replace', body);
  assert.equal(out.rows, 462);                                                          // Aditi's old rows are still there
  assert.equal((await db.query("select count(*)::int n from c4_rows where source='Aditi'")).rows[0].n, 122);
  const meta = (await db.query('select * from c4_meta')).rows[0];
  assert.equal(meta.last_ok, false); assert.match(meta.last_error, /Aditi/);
  assert.equal((await db.query("select count(*)::int n from c4_daily where day='2026-12-17'")).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from c4_daily where day='2026-12-16'")).rows[0].n, dailyBefore);
});

test('suspicious drop is refused and nothing changes; force overrides', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  const t2 = JSON.parse(JSON.stringify(tabs)); Object.keys(t2).forEach((k) => { t2[k] = t2[k].slice(0, 6); });   // header + a few rows only
  const { body } = prepare(sourcesFromTabs(t2), TODAY);
  await assert.rejects(() => rpc(db, 'c4_replace', body), /suspicious drop/);
  assert.equal((await db.query('select count(*)::int n from c4_rows')).rows[0].n, 462);
  const forced = prepare(sourcesFromTabs(t2), TODAY, { force: true }).body;
  await rpc(db, 'c4_replace', forced);
  assert.ok((await db.query('select count(*)::int n from c4_rows')).rows[0].n < 462);
});

test('a bad row makes the whole replace fail and roll back (all or nothing)', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  const { body } = prepare(sourcesFromTabs(), TODAY); body.rows[200].cl = 'banana';    // breaks the level check
  await assert.rejects(() => rpc(db, 'c4_replace', body));
  assert.equal((await db.query('select count(*)::int n from c4_rows')).rows[0].n, 462);
  assert.equal((await db.query("select count(*)::int n from c4_rows where current_level='banana'")).rows[0].n, 0);
});

test('daily snapshot: one row per (day, KAM, level), totals match, same day is overwritten', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  assert.equal((await db.query("select sum(n)::int s from c4_daily where day='2026-12-16'")).rows[0].s, 462);
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  assert.equal((await db.query("select sum(n)::int s from c4_daily where day='2026-12-16'")).rows[0].s, 462);
  assert.equal((await db.query("select sum(n)::int s from c4_daily where day='2026-12-16' and level ~ '^L[3-6]'")).rows[0].s, 203);
});

test('failures are logged without touching the data', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  await rpc(db, 'c4_log', { message: 'Google said 403', details: { x: 1 } });
  const meta = (await db.query('select * from c4_meta')).rows[0];
  assert.equal(meta.last_ok, false); assert.equal(meta.last_error, 'Google said 403'); assert.equal(meta.row_count, 462);
  assert.equal((await db.query('select count(*)::int n from c4_rows')).rows[0].n, 462);
});

test('log is pruned to about 500 entries', async () => {
  const db = await newDb();
  for (let i = 0; i < 520; i++) await rpc(db, 'c4_log', { message: 'x' + i });
  const n = (await db.query('select count(*)::int n from c4_sync_log')).rows[0].n;
  assert.ok(n <= 501 && n >= 499, 'log size ' + n);
});

test('LOCK-DOWN: the public anon and logged-in roles can read and run nothing; service_role can', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    for (const q of ['select * from public.c4_rows', 'select * from public.c4_meta', 'select * from public.c4_daily', 'select * from public.c4_sync_log', 'select * from public.c4_people', 'select public.c4_payload()', 'select public.c4_people_payload()', "select public.c4_log('{}'::jsonb)", "select public.c4_replace('{}'::jsonb)", 'delete from public.c4_rows', "insert into public.c4_rows(source,kam,w) values ('x','y','{}')"]) {
      await assert.rejects(() => db.query(q), /permission denied/, role + ' could run: ' + q);
    }
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  assert.equal((await db.query('select count(*)::int n from public.c4_rows')).rows[0].n, 462);
  assert.equal((await db.query('select public.c4_payload() v')).rows[0].v.rows.length, 462);
  await db.exec('reset role');
});

test('empty database: the payload function still works (first run before any sync)', async () => {
  const db = await newDb();
  const p = await rpc(db, 'c4_payload');
  assert.deepEqual(p.rows, []); assert.deepEqual(p.kams, []); assert.equal(p.builtAt, null); assert.match(p.asOfIso, /^\d{4}-\d\d-\d\d$/);
});

test('PEOPLE: the people list is stored, comes back complete, and has no contact details', async () => {
  const db = await newDb();
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(), TODAY).body);
  assert.equal((await db.query('select count(*)::int n from c4_people')).rows[0].n, 462);
  const j = await rpc(db, 'c4_people_payload');
  assert.equal(j.people.length, 462); assert.ok(j.builtAt);
  const x = j.people.find((q) => /^Person \d{4}$/.test(q.n)); assert.ok(x.s && x.g && x.k && x.lp && Array.isArray(x.x));
  assert.ok(j.people.some((q) => q.x.some((seg) => seg[0] === 0)), 'needs-attention notes present');
  assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}|linkedin\.com|https?:|(?<!\d)\d{10}(?!\d)/i.test(JSON.stringify(j)));
  const pub = JSON.stringify(await rpc(db, 'c4_payload')); assert.ok(!/Person \d{4}|Startup \d{4}/.test(pub));
  assert.ok(JSON.parse(pub).rows.every((r) => r.lp && r.ls));
});

test('PEOPLE: running the sync twice does not duplicate people; a failed tracker keeps its people; removed rows disappear', async () => {
  const db = await newDb();
  const first = prepare(sourcesFromTabs(), TODAY).body; await rpc(db, 'c4_replace', first); await rpc(db, 'c4_replace', first);
  assert.equal((await db.query('select count(*)::int n from c4_people')).rows[0].n, 462);
  const s = sourcesFromTabs(); s.find((x) => x.label === 'Aditi').error = 'HTTP 403';
  await rpc(db, 'c4_replace', prepare(s, '2026-12-17').body);
  assert.equal((await db.query("select count(*)::int n from c4_people where source='Aditi'")).rows[0].n, 122);
  assert.equal((await db.query('select count(*)::int n from c4_people')).rows[0].n, 462);
  const t2 = JSON.parse(JSON.stringify(tabs)); t2.Vinay = t2.Vinay.slice(0, t2.Vinay.length - 10);
  await rpc(db, 'c4_replace', prepare(sourcesFromTabs(t2), TODAY).body);
  assert.equal((await db.query('select count(*)::int n from c4_people')).rows[0].n, (await db.query('select count(*)::int n from c4_rows')).rows[0].n);
});

test('PEOPLE: a database created before this version is upgraded in place (old rows keep working)', async () => {
  const db = new (await import('@electric-sql/pglite')).PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; grant usage on schema public to anon, authenticated, service_role;`);
  await db.exec(`create table public.c4_rows (id integer generated always as identity primary key, source text not null, kam text not null, start_level text, w text[] not null, current_level text, last_date date, last_type smallint, jobs integer not null default 0, interviews integer not null default 0, offers integer not null default 0, hired boolean not null default false, synced_at timestamptz not null default now());
                 insert into public.c4_rows(source, kam, w) values ('Vinay', 'Vinay', array[null,null,null,null,null,null,null,null,null,null,null,null,null]);`);
  await db.exec(schemaSql);
  const cols = (await db.query("select column_name from information_schema.columns where table_name='c4_rows'")).rows.map((r) => r.column_name);
  assert.ok(cols.includes('loc_poc') && cols.includes('loc_startup'));
  const p = await rpc(db, 'c4_payload'); assert.equal(p.rows.length, 1); assert.equal(p.rows[0].lp, 'To verify');
});

test('L7 and the KAM column survive the round trip through Postgres (and the level check allows L7)', async () => {
  const db = await newDb();
  const { body } = prepare(sourcesFromTabs(), TODAY);
  body.rows[0].cl = 'L7'; body.rows[0].m = 'Ranesh'; body.rows[1].sl = 'L6'; body.people[0].c = 'L7'; body.people[0].m = 'Ranesh';
  await rpc(db, 'c4_replace', body);
  const got = await rpc(db, 'c4_payload');
  assert.equal(got.rows[0].cl, 'L7'); assert.equal(got.rows[0].m, 'Ranesh'); assert.equal(got.rows[1].sl, 'L6'); assert.equal(got.rows[2].m, null);
  const ppl = await rpc(db, 'c4_people_payload');
  assert.equal(ppl.people[0].c, 'L7'); assert.equal(ppl.people[0].m, 'Ranesh');
  await assert.rejects(rpc(db, 'c4_replace', { ...body, rows: body.rows.map((r, i) => (i ? r : { ...r, cl: 'L8' })) }), /check/i, 'nonsense levels are still refused');
});
