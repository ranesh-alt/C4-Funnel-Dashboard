import test from 'node:test';
import assert from 'node:assert/strict';
import { newDb, tabs } from './helpers.mjs';
import { makeServiceAccount, makeFetch, call } from './fakes.mjs';
import sync from '../api/sync.js';
import data from '../api/data.js';
import people from '../api/people.js';
import * as C from '../lib/c4.js';

const WB = '1mqaftQYpcgKWa1dOB5zWJmEWMAEIYNzztozOYiobbJA';
const SB_URL = 'https://fake-project.supabase.co', SB_KEY = 'fake-service-key-for-tests';
const { sa, publicPem } = makeServiceAccount();
const realFetch = globalThis.fetch;

async function setup(over = {}) {
  const db = await newDb();
  const state = { google: 'ok', missingTabs: new Set(), serialDates: false, supabaseDown: false, calls: [] };
  globalThis.fetch = makeFetch({ db, sa, publicPem, workbookId: WB, tabs, supabaseUrl: SB_URL, supabaseKey: SB_KEY, state });
  ['DASH_KEY', 'DETAILS_KEY', 'CRON_SECRET', 'TRACKER_WORKBOOK_ID'].forEach((k) => delete process.env[k]);
  const want = { GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa), SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE_KEY: SB_KEY, SYNC_SECRET: 'sync-secret-123', TIMEZONE: 'Asia/Kolkata', ...over };
  Object.keys(want).forEach((k) => { if (want[k] === undefined) delete process.env[k]; else process.env[k] = want[k]; });   // (assigning undefined would store the text "undefined")
  return { db, state };
}
const AUTH = { authorization: 'Bearer sync-secret-123' };
const count = async (db, t = 'c4_rows') => (await db.query(`select count(*)::int n from ${t}`)).rows[0].n;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('SYNC: unauthorised callers are refused and nothing is read or written', async () => {
  const { db, state } = await setup();
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: 'sync-secret-123x' }, { 'x-sync-secret': '' }]) {
    const r = await call(sync, { headers }); assert.equal(r.status, 401);
  }
  assert.equal(state.calls.length, 0); assert.equal(await count(db), 0);
  delete process.env.SYNC_SECRET;                                    // no secret configured -> closed to everyone
  assert.equal((await call(sync, { headers: AUTH })).status, 401);
  assert.equal((await call(sync, { method: 'DELETE', headers: AUTH })).status, 405);
});

test('SYNC: signed Google login, 5 tabs read, 462 rows saved, response has counts only', async () => {
  const { db, state } = await setup();
  const r = await call(sync, { headers: AUTH });
  assert.equal(r.status, 200, r.raw); assert.equal(r.body.ok, true); assert.equal(r.body.rows, 462);
  assert.deepEqual(r.body.perSource, { Vinay: 171, Vijaylakshmi: 81, Aditi: 122, Firdose: 61, Apoorva: 27 });
  assert.deepEqual(r.body.failed, []); assert.equal(r.body.tabsRead, 5);
  assert.equal(await count(db), 462); assert.ok(await count(db, 'c4_daily') > 20);
  assert.deepEqual(state.calls.map((c) => c.replace(/\/spreadsheets\/[^/?]+/, '/spreadsheets/ID')), ['POST https://oauth2.googleapis.com/token', 'GET https://sheets.googleapis.com/v4/spreadsheets/ID', 'GET https://sheets.googleapis.com/v4/spreadsheets/ID/values:batchGet', 'POST ' + SB_URL + '/rest/v1/rpc/c4_replace']);
  assert.ok(!/@|linkedin|https?:/i.test(r.raw.replace(/https?:\/\/[^"]*/g, '')), 'response should not contain personal data');
});

test('SYNC: Vercel-cron style secret (CRON_SECRET as Bearer) is accepted too', async () => {
  await setup({ SYNC_SECRET: undefined, CRON_SECRET: 'cron-abc' });
  assert.equal((await call(sync, { headers: { authorization: 'Bearer cron-abc' } })).status, 200);
});

test('SYNC: dates as Google serial numbers give the same result as dates as text', async () => {
  const a = await setup(); await call(sync, { headers: AUTH }); const p1 = (await a.db.query('select public.c4_payload() v')).rows[0].v;
  const b = await setup(); b.state.serialDates = true; const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 200); assert.equal(r.body.datesUnparsed, 0);
  const p2 = (await b.db.query('select public.c4_payload() v')).rows[0].v;
  assert.deepEqual(p2.rows, p1.rows);
  assert.ok(p2.rows.filter((x) => x.d).length > 100);
});

test('SYNC: missing settings are named (names only, never values)', async () => {
  await setup({ SUPABASE_SERVICE_ROLE_KEY: '', GOOGLE_SERVICE_ACCOUNT_JSON: '' });
  const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 500);
  assert.match(r.body.error, /GOOGLE_SERVICE_ACCOUNT_JSON, SUPABASE_SERVICE_ROLE_KEY/);
});

test('SYNC: workbook not shared -> clear message naming the service account, failure logged, data untouched', async () => {
  const { db, state } = await setup(); await call(sync, { headers: AUTH });
  state.google = 'forbidden';
  const r = await call(sync, { headers: AUTH });
  assert.equal(r.status, 500); assert.match(r.body.error, /share the tracker workbook with c4-sheets-reader@test-project\.iam\.gserviceaccount\.com/);
  assert.equal(await count(db), 462);
  const m = (await db.query('select * from c4_meta')).rows[0]; assert.equal(m.last_ok, false); assert.match(m.last_error, /share the tracker workbook/); assert.equal(m.row_count, 462);
});

test('SYNC: Sheets API switched off -> message says to enable it', async () => {
  const { state } = await setup(); state.google = 'api-disabled';
  const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 500); assert.match(r.body.error, /enable the Google Sheets API/);
});

test('SYNC: Google login rejected -> clear message', async () => {
  const { state } = await setup(); state.google = 'bad-login';
  const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 500); assert.match(r.body.error, /Google login failed/);
});

test('SYNC: a renamed/missing tab keeps that KAM\'s old rows and warns; the rest update', async () => {
  const { db, state } = await setup(); await call(sync, { headers: AUTH });
  state.missingTabs.add('POC Tracker - Firdose');
  const r = await call(sync, { headers: AUTH });
  assert.equal(r.status, 200); assert.deepEqual(r.body.failed, ['Firdose']);
  assert.equal(r.body.rows, 462 - 61);               // rows read this time (Firdose's 61 were not read)
  assert.equal(r.body.database.rows, 462);           // ...but the database still holds Firdose's old rows
  assert.equal(await count(db), 462);
  const m = (await db.query('select * from c4_meta')).rows[0]; assert.equal(m.last_ok, false); assert.match(m.last_error, /Firdose/);
});

test('SYNC: every tracker unreadable -> error, nothing wiped', async () => {
  const { db, state } = await setup(); await call(sync, { headers: AUTH });
  ['Vinay', 'Vijaylakshmi', 'Aditi', 'Firdose', 'Apoorva'].forEach((k) => state.missingTabs.add('POC Tracker - ' + k));
  const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 500); assert.match(r.body.error, /No tracker could be read/); assert.equal(await count(db), 462);
});

test('SYNC: database down -> error returned, no crash', async () => {
  const { state } = await setup(); state.supabaseDown = true;
  const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 500); assert.match(r.body.error, /Supabase c4_replace failed/);
});

test('SYNC: a sudden collapse of the data is refused unless ?force=1', async () => {
  const { db, state } = await setup(); await call(sync, { headers: AUTH });
  const saved = JSON.parse(JSON.stringify(tabs)); Object.keys(tabs).forEach((k) => { tabs[k] = saved[k].slice(0, 6); });
  try {
    const r = await call(sync, { headers: AUTH }); assert.equal(r.status, 500); assert.match(r.body.error, /suspicious drop/); assert.equal(await count(db), 462);
    const f = await call(sync, { url: '/api/sync?force=1', headers: AUTH }); assert.equal(f.status, 200); assert.ok(await count(db) < 462);
  } finally { Object.keys(saved).forEach((k) => { tabs[k] = saved[k]; }); }
});

test('DATA: returns the dashboard payload; same data the Apps Script dashboard shows', async () => {
  const { db } = await setup(); await call(sync, { headers: AUTH });
  const r = await call(data, {}); assert.equal(r.status, 200);
  const m = C.mergeSources(Object.keys(tabs).map((k) => { const v = tabs[k], hi = C.findHeaderRow(v); return { label: k, kam: k, headers: v[hi], rows: v.slice(hi + 1), tabName: 't', headerRow: hi + 1 }; }));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const want = C.buildPayload(m.headers, m.rows.map((o) => m.headers.map((h) => (o[h] == null ? '' : o[h]))), today);
  assert.deepEqual(r.body.rows, want.rows); assert.deepEqual(r.body.kams, want.kams); assert.equal(r.body.asOfIso, today); assert.deepEqual(r.body.types, C.TYPES);
  assert.ok(r.body.builtAt); assert.match(r.headers['cache-control'], /s-maxage=60/); assert.match(r.headers['x-robots-tag'], /noindex/);
  assert.equal((await call(data, { method: 'POST' })).status, 405);
});

test('DATA: with DASH_KEY set the key is required; wrong keys never get data; refusals are not cached', async () => {
  await setup(); await call(sync, { headers: AUTH });
  process.env.DASH_KEY = 'open-sesame-xyz';
  for (const url of ['/api/data', '/api/data?key=', '/api/data?key=wrong', '/api/data?KEY=open-sesame-xyz', '/api/data?key=open-sesame-xyz%20']) {
    const r = await call(data, { url }); assert.equal(r.status, 401, url); assert.equal(r.headers['cache-control'], 'no-store'); assert.deepEqual(r.body, { error: 'Access key required.' });
  }
  const ok = await call(data, { url: '/api/data?key=open-sesame-xyz&r=123' }); assert.equal(ok.status, 200); assert.equal(ok.body.rows.length, 462);
});

test('DATA: before the first sync it returns an empty, valid payload', async () => {
  await setup(); const r = await call(data, {}); assert.equal(r.status, 200); assert.deepEqual(r.body.rows, []); assert.equal(r.body.builtAt, null);
});

test('DATA: database outage -> generic message, no internals', async () => {
  const { state } = await setup(); state.supabaseDown = true;
  const r = await call(data, {}); assert.equal(r.status, 503); assert.ok(!/supabase|upstream|rpc|key/i.test(r.raw), r.raw);
});

const NAMES = /Person \d{4}|Startup \d{4}/;
const dumpOf = async (db, tables) => { const o = []; for (const t of tables) o.push(JSON.stringify((await db.query(`select * from ${t}`)).rows)); return o.join('\n'); };

test('PRIVACY: names / startups / notes exist ONLY in c4_people and /api/people; contact details exist NOWHERE', async () => {
  const { db } = await setup(); process.env.DETAILS_KEY = 'details-key-0123456789'; await call(sync, { headers: AUTH });
  const open = await dumpOf(db, ['c4_rows', 'c4_daily', 'c4_meta', 'c4_sync_log']) + '\n' + (await call(data, {})).raw;
  assert.ok(!NAMES.test(open), 'a name or startup is in the OPEN data');
  assert.ok(!/cricket|Synthetic note|coordinate with/i.test(open), 'note text is in the OPEN data');
  const all = open + '\n' + await dumpOf(db, ['c4_people']) + '\n' + (await call(people, { headers: { 'x-details-key': 'details-key-0123456789' } })).raw;
  // every phone number / e-mail / LinkedIn link in the fixture's Phone, Email, LinkedIn URL and Notes columns must be absent from EVERYTHING stored or served
  const secrets = new Set();
  Object.values(tabs).forEach((v) => { const hi = C.findHeaderRow(v), H = v[hi]; ['Phone', 'Email', 'LinkedIn URL'].forEach((col) => { const i = H.indexOf(col); v.slice(hi + 1).forEach((row) => { const x = String(row[i] || '').trim(); if (x) secrets.add(x); }); }); });
  assert.ok(secrets.size > 600, 'fixture has lots of contact details: ' + secrets.size);
  const leaked = [...secrets].filter((x) => all.includes(x)); assert.deepEqual(leaked.slice(0, 5), [], leaked.length + ' contact details found');
  assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}|linkedin\.com|https?:|(?<!\d)\d{10}(?!\d)/i.test(all));
});

test('PEOPLE endpoint: off by default; key required; wrong keys refused; never cached; the open dashboard is told whether it exists', async () => {
  const { db } = await setup(); await call(sync, { headers: AUTH });
  assert.equal((await call(people, { headers: { 'x-details-key': 'anything' } })).status, 404);               // DETAILS_KEY not set -> switched off
  assert.equal((await call(data, {})).body.details, false);
  process.env.DETAILS_KEY = 'short'; assert.equal((await call(people, {})).status, 500);                       // too short is refused
  assert.equal((await call(data, {})).body.details, false);
  process.env.DETAILS_KEY = 'details-key-0123456789'; assert.equal((await call(data, {})).body.details, true);
  for (const headers of [{}, { 'x-details-key': '' }, { 'x-details-key': 'wrong' }, { 'x-details-key': 'details-key-0123456789x' }, { 'authorization': 'Bearer details-key-0123456789' }]) {
    const r = await call(people, { headers }); assert.equal(r.status, 401, JSON.stringify(headers)); assert.match(r.headers['cache-control'], /no-store/); assert.ok(!NAMES.test(r.raw));
  }
  assert.equal((await call(people, { url: '/api/people?details=details-key-0123456789' })).status, 401);        // the key is NOT accepted in the address
  const ok = await call(people, { headers: { 'x-details-key': 'details-key-0123456789' } });
  assert.equal(ok.status, 200); assert.equal(ok.body.people.length, 462); assert.match(ok.headers['cache-control'], /no-store/); assert.match(ok.headers['x-robots-tag'], /noindex/);
  assert.ok(NAMES.test(ok.raw)); assert.equal((await call(people, { method: 'POST', headers: { 'x-details-key': 'details-key-0123456789' } })).status, 405);
});

test('PEOPLE endpoint: if the open dashboard needs DASH_KEY, so does the people list', async () => {
  await setup(); await call(sync, { headers: AUTH }); process.env.DETAILS_KEY = 'details-key-0123456789'; process.env.DASH_KEY = 'open-sesame-xyz';
  const h = { 'x-details-key': 'details-key-0123456789' };
  assert.equal((await call(people, { headers: h })).status, 401);
  assert.equal((await call(people, { url: '/api/people?key=open-sesame-xyz', headers: h })).status, 200);
});

test('PEOPLE endpoint: outage gives a generic message', async () => {
  const { state } = await setup(); process.env.DETAILS_KEY = 'details-key-0123456789'; state.supabaseDown = true;
  const r = await call(people, { headers: { 'x-details-key': 'details-key-0123456789' } }); assert.equal(r.status, 503); assert.ok(!/supabase|upstream|rpc/i.test(r.raw));
});

test('SYNC: the response reports how many people were saved, and location data reaches the open payload', async () => {
  const { db } = await setup(); const r = await call(sync, { headers: AUTH });
  assert.equal(r.body.people, 462);
  const d = await call(data, {}); assert.ok(d.body.rows.every((x) => x.lp && x.ls)); assert.ok(d.body.rows.some((x) => x.lp === 'Bengaluru'));
});
