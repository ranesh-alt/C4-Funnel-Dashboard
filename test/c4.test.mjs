
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../lib/c4.js';
import { LOCATIONS } from '../lib/location.js';

const here = new URL('.', import.meta.url);
const tabs = JSON.parse(fs.readFileSync(new URL('fixtures/tracker_tabs.json', here), 'utf8'));
const GAS = process.env.C4_GAS_REFERENCE;   // path of the live Apps Script Code.gs (optional: parity test is skipped without it)

const sourcesFrom = () => Object.keys(tabs).map((k) => { const v = tabs[k], hi = C.findHeaderRow(v); return { label: k, kam: k, headers: v[hi], rows: v.slice(hi + 1), tabName: 'POC Tracker - ' + k, headerRow: hi + 1 }; });
const tableOf = (m) => m.rows.map((o) => m.headers.map((h) => (o[h] == null ? '' : o[h])));

test('levelCode', () => {
  const cases = [['L3c - Trusted connect', 'L3c'], ['L3', 'L3a'], ['l2 - role shared', 'L2'], ['L7 - Offer made', 'L7'], ['L6 - Hiring partner', 'L6'], ['L6', 'L6'], ['L9', 'L7'], ['L3d - On campus', 'L3c'], ['L0', null], ['', null], [null, null], ['hello', null], ['L1', 'L1'], [' L5 ', 'L5']];
  cases.forEach(([i, o]) => assert.equal(C.levelCode(i), o, String(i)));
});

test('isoDate: serial numbers, ISO text, d-Mon-yy, junk', () => {
  assert.equal(C.isoDate(46369), '2026-12-13');                  // Google serial for 13 Dec 2026
  assert.equal(C.isoDate(46369.75), '2026-12-13');               // time of day ignored
  assert.equal(C.isoDate('2026-12-13'), '2026-12-13');
  assert.equal(C.isoDate('2026-12-13T10:00:00+05:30'), '2026-12-13');
  assert.equal(C.isoDate('13-Dec-26'), '2026-12-13');
  assert.equal(C.isoDate('3-Nov-2026'), '2026-11-03');
  assert.equal(C.isoDate('13 Dec 2026'), '2026-12-13');
  assert.equal(C.isoDate(new Date(Date.UTC(2026, 11, 13))), '2026-12-13');
  ['', null, undefined, 'soon', '2026-13-40', '31-Feb-26', 12, 99999999, NaN, 'TBD'].forEach((v) => assert.equal(C.isoDate(v), null, String(v)));
});

test('canonKam: aliases and unknown names', () => {
  assert.equal(C.canonKam('VJ'), 'Vijaylakshmi'); assert.equal(C.canonKam('VijayLaxami'), 'Vijaylakshmi'); assert.equal(C.canonKam('Adiiti'), 'Aditi');
  assert.equal(C.canonKam(' vinay '), 'Vinay'); assert.equal(C.canonKam(''), ''); assert.equal(C.canonKam('Someone New'), 'Someone New');
});

test('real tracker layout: 462 POCs, per-KAM counts (header row 4)', () => {
  const m = C.mergeSources(sourcesFrom());
  assert.deepEqual(m.failed, []);
  const p = C.buildPayload(m.headers, tableOf(m), '2026-12-16');
  const by = {}; p.rows.forEach((r) => { by[r.k] = (by[r.k] || 0) + 1; });
  assert.deepEqual(by, { Vinay: 170, Vijaylakshmi: 81, Aditi: 116, Firdose: 61, Apoorva: 26, Unassigned: 8 });
  assert.equal(p.rows.length, 462);
  assert.deepEqual(p.kams, ['Vinay', 'Vijaylakshmi', 'Aditi', 'Firdose', 'Apoorva', 'Unassigned']);
});

test('PRIVACY: payload has only the allowed keys and no personal text', () => {
  const m = C.mergeSources(sourcesFrom());
  const p = C.buildPayload(m.headers, tableOf(m), '2026-12-16');
  const allowed = new Set(['k', 'sl', 'w', 'cl', 'd', 't', 'j', 'i', 'o', 'h', 'lp', 'ls', 'm']);   // m = KAM (a Mesa team member's first name, or null)
  p.rows.forEach((r) => Object.keys(r).forEach((key) => assert.ok(allowed.has(key), 'unexpected key ' + key)));
  const blob = JSON.stringify(p);
  assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(blob), 'e-mail-like text'); assert.ok(!/\d{10}/.test(blob), '10-digit number'); assert.ok(!/linkedin|https?:/i.test(blob));
  // every string value is one of: a KAM name, a level code, an ISO date
  p.rows.forEach((r) => { assert.ok(/^[A-Za-z]+$/.test(r.k)); [r.sl, r.cl, ...r.w].forEach((x) => assert.ok(x === null || /^L[1-7][a-c]?$/.test(x))); assert.ok(r.d === null || /^\d{4}-\d\d-\d\d$/.test(r.d)); assert.ok(LOCATIONS.includes(r.lp) && LOCATIONS.includes(r.ls)); });
});

test('a tracker that cannot be read is reported, not silently dropped', () => {
  const s = sourcesFrom(); s[2].error = 'HTTP 403'; 
  const m = C.mergeSources(s);
  assert.deepEqual(m.failed, ['Aditi']);
  assert.ok(m.log.some((l) => l[0] === 'Aditi' && l[1] === 'ERROR'));
  assert.ok(!m.rows.some((o) => o['Source tracker'] === 'Aditi'));
});

test('sample rows, empty rows, wrong tab', () => {
  const heads = ['POC ID', 'Startup', 'POC name', 'KAM (Sourcing POC)', 'Start level (1 Nov)', 'Current level', 'Last interaction date', 'Last activity type'];
  const m = C.mergeSources([{ label: 'T', kam: 'Vinay', headers: heads, rows: [['EXAMPLE', 'Example: Acme', 'X', 'Vinay', '', '', '', ''], ['', '', '', '', '', '', '', ''], ['P1', 'Real Co', 'A', 'vinay', 'L2', 'L3b', 46369, 'Other'], ['P2', 'No Kam Co', '', '', '', '', '', '']] }, { label: 'Bad', kam: 'Aditi', headers: ['x', 'y'], rows: [['1', '2']] }]);
  assert.equal(m.rows.length, 2); assert.deepEqual(m.failed, ['Bad']);
  const p = C.buildPayload(m.headers, tableOf(m), '2026-12-16');
  assert.equal(p.rows[0].k, 'Vinay'); assert.equal(p.rows[0].d, '2026-12-13'); assert.equal(p.rows[0].cl, 'L3b'); assert.equal(p.rows[1].k, 'Unassigned');
});

test('currentLevel and dailyCounts follow the page logic', () => {
  assert.equal(C.weekNumber('2026-11-01'), 0); assert.equal(C.weekNumber('2026-11-02'), 1); assert.equal(C.weekNumber('2026-12-16'), 7); assert.equal(C.weekNumber('2027-06-01'), 13);
  assert.equal(C.currentLevel({ sl: 'L1', w: [null, 'L2', null, null, null, null, null, null, null, null, null, null, null], cl: null }, 7), 'L2');
  assert.equal(C.currentLevel({ sl: 'L1', w: [], cl: 'L4' }, 7), 'L4'); assert.equal(C.currentLevel({ sl: null, w: [], cl: null }, 3), null);
  const m = C.mergeSources(sourcesFrom()); const p = C.buildPayload(m.headers, tableOf(m), '2026-12-16');
  const d = C.dailyCounts(p); assert.equal(d.reduce((a, x) => a + x.n, 0), 462);
  const trusted = d.filter((x) => /^L(3|4|5|6)/.test(x.level)).reduce((a, x) => a + x.n, 0);
  assert.equal(trusted, 203);          // same "trusted connects (L3+)" total the live dashboard shows for this data
});

test('PARITY with the live Apps Script code (same input -> identical payload)', { skip: !GAS }, () => {
  const src = fs.readFileSync(GAS, 'utf8');
  const C4 = new Function(src + ';return C4;')();
  const srcs = Object.keys(tabs).map((k) => { const v = tabs[k], hi = C4.findHeaderRow(v); return { label: k, kam: k, headers: v[hi], rows: v.slice(hi + 1), tabName: 'POC Tracker - ' + k, headerRow: hi + 1 }; });
  const gm = C4.mergeSources(srcs, {}); const gp = C4.buildPayload(gm.headers, gm.rows.map((o) => gm.headers.map((h) => (o[h] == null ? '' : o[h]))), '2026-12-16');
  const m = C.mergeSources(sourcesFrom()); const p = C.buildPayload(m.headers, tableOf(m), '2026-12-16');
  assert.deepEqual(m.headers, gm.headers); assert.deepEqual(m.log, gm.log);
  // location and the KAM column are new in this version, and L7 is now its own level (the Apps Script folded it into L6); everything else must be identical
  const l6 = (x) => (x === 'L7' ? 'L6' : x);
  const noLoc = { ...p, rows: p.rows.map(({ lp, ls, m, ...rest }) => ({ ...rest, sl: l6(rest.sl), cl: l6(rest.cl), w: rest.w.map(l6) })) };
  const l3d = (x) => (x === 'L3d' ? 'L3c' : x);                                // L3d no longer exists; an old L3d counts as L3c
  const gpNow = { ...gp, rows: gp.rows.map((r) => ({ ...r, sl: l3d(r.sl), cl: l3d(r.cl), w: r.w.map(l3d) })) };
  assert.deepEqual(noLoc, gpNow);
});

test('LOCATION: every row has a city group for the person and for the startup', () => {
  const m = C.mergeSources(sourcesFrom()); const p = C.buildPayload(m.headers, tableOf(m), '2026-12-16');
  const by = {}; p.rows.forEach((r) => { by[r.lp] = (by[r.lp] || 0) + 1; });
  assert.ok(by.Bengaluru > 150 && by.Mumbai > 30 && by.Gurugram > 15 && by['Delhi NCR'] > 20, JSON.stringify(by));
  assert.equal(Object.values(by).reduce((a, b) => a + b, 0), 462);
});

test('PEOPLE: names, role, startup and CLEANED notes are built separately and never leak into the public payload', () => {
  const m = C.mergeSources(sourcesFrom());
  const { payload, people, sources } = C.buildPayload(m.headers, tableOf(m), '2026-12-16', { withMeta: true, people: true });
  assert.equal(people.length, payload.rows.length); assert.equal(people.length, 462);
  const x = people.find((q) => /^Person \d{4}$/.test(q.n)); assert.ok(x && /^Startup \d{4}$/.test(x.s) && x.g);
  assert.ok(people.some((q) => q.rx > 0), 'the fixture has contact details inside notes');
  const blob = JSON.stringify(people);
  assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}|linkedin\.com|https?:|(?<!\d)\d{10}(?!\d)/i.test(blob), 'a contact detail survived in the people list');
  assert.ok(people.every((q, i) => q.k === payload.rows[i].k && q.d === payload.rows[i].d && q.source === sources[i]));
  const pub = JSON.stringify(payload); assert.ok(!/Person \d{4}|Startup \d{4}|cricket/.test(pub), 'personal text in the public payload');
  assert.ok(people.every((q) => q.c === null || /^L[1-6][a-d]?$/.test(q.c)));
});

test('KAM column (Ranesh, Ritushri, Bhuvna): read when present, spellings tidied, kept apart from the Sourcing POC', () => {
  assert.equal(C.canonMesaKam(' ritu shri '), 'Ritushri'); assert.equal(C.canonMesaKam('Bhuvana'), 'Bhuvna'); assert.equal(C.canonMesaKam('Bhuva'), 'Bhuvna');
  assert.equal(C.canonMesaKam('RANESH'), 'Ranesh'); assert.equal(C.canonMesaKam(''), null); assert.equal(C.canonMesaKam('someone new'), 'Someone new');
  const src = sourcesFrom();
  const m0 = C.mergeSources(src), p0 = C.buildPayload(m0.headers, tableOf(m0), '2026-12-16');
  assert.ok(p0.rows.every((r) => r.m === null), 'no KAM column yet -> m is null everywhere');
  const withKam = src.map((s, si) => ({ ...s, headers: s.headers.concat(['KAM']), rows: s.rows.map((r, i) => { const x = r.slice(); x[s.headers.length] = si === 0 && i % 2 === 0 ? 'ritu shri' : ''; return x; }) }));
  const m1 = C.mergeSources(withKam), p1 = C.buildPayload(m1.headers, tableOf(m1), '2026-12-16', { withMeta: true, people: true });
  const got = p1.payload.rows.filter((r) => r.m); assert.ok(got.length > 10); assert.ok(got.every((r) => r.m === 'Ritushri'));
  assert.deepEqual(p1.payload.rows.map((r) => r.k), p0.rows.map((r) => r.k), 'Sourcing POC is unchanged by the new column');
  assert.deepEqual(p1.people.map((q) => q.m), p1.payload.rows.map((r) => r.m), 'people carry the same KAM');
});
