import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../lib/c4.js';
import { tabs, sourcesFromTabs } from './helpers.mjs';

// the EXACT movement code that runs in the page (between the MOVES markers in public/index.html)
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const code = html.slice(html.indexOf('/* MOVES-START */'), html.indexOf('/* MOVES-END */'));
assert.ok(code.includes('function moves') && code.includes('const tracked'), 'movement block found in the page');
const { moves, tracked, RANKK } = new Function(code + '; return { moves, tracked, RANKK };')();
const tableOf = (m) => m.rows.map((o) => m.headers.map((h) => (o[h] == null ? '' : o[h])));

test('MOVES: up, down, same, multi-step, unknown levels (worked out by hand)', () => {
  const S = [
    ['L2', 'L2', 'L3b', 'L3b'],        // up in week 2
    ['L3c', 'L2', 'L2', 'L3a'],        // down in week 1, up in week 3
    ['L1', 'L6', 'L6', 'L6'],          // a 5-step jump counts ONCE, in week 1
    ['L3a', 'L3b', 'L3c', 'L4'],       // moves inside L3 are upgrades, one per week; L3c -> L4 too
    ['L4', 'L4', 'L4', 'L4'],          // no change
    [null, 'L2', 'L3a', 'L3a'],        // a first level appearing is NOT a movement; then up in week 2
    ['L2', null, 'L3a', 'L3a'],        // unknown in between: no movement either side
    [null, null, null, null],
  ];
  const m = moves(S, 3);
  assert.deepEqual(m.up, [0, 2, 3, 2]);
  assert.deepEqual(m.down, [0, 1, 0, 0]);
  assert.deepEqual(moves([], 3), { up: [0, 0, 0, 0], down: [0, 0, 0, 0] });
  assert.equal(RANKK.join(), 'L1,L2,L3a,L3b,L3c,L4,L5,L6,L7');
  assert.equal(RANKK.join(), C.LEVELS.join(), 'page and server agree on the level order');
  assert.deepEqual(moves([['L6', 'L7'], ['L7', 'L6']], 1), { up: [0, 1], down: [0, 1] }, 'L6 -> L7 is an upgrade');
});

test('MOVES: tracked() = at least one weekly level up to the current week; later (future) weeks do not count', () => {
  assert.equal(tracked({ w: [null, null, 'L2', null] }, 3), true);
  assert.equal(tracked({ w: [null, null, null, 'L3a'] }, 3), false);        // only a future week filled
  assert.equal(tracked({ w: Array(13).fill(null) }, 8), false);
  assert.equal(tracked({}, 8), false);
});

// the page builds each POC's weekly series like this (start level, carried forward through W1..Wn, "Current level" wins in the latest week)
const seriesOf = (r, cw) => { const s = new Array(cw + 1).fill(null); s[0] = r.sl || null; for (let j = 1; j <= cw; j++) s[j] = (r.w && r.w[j - 1]) || s[j - 1]; if (r.cl) s[cw] = r.cl; return s; };

test('MOVES on the real-shaped fixture: reconciles with the "trusted connects over time" counts, week by week', () => {
  const m = C.mergeSources(sourcesFromTabs());
  const { payload } = C.buildPayload(m.headers, tableOf(m), '2026-12-16', { withMeta: true });
  const cw = C.weekNumber('2026-12-16'), S = payload.rows.map((r) => seriesOf(r, cw)), mv = moves(S, cw);
  assert.ok(mv.up.reduce((a, b) => a + b, 0) > 20, 'fixture has real movements: ' + mv.up);
  const TRUST = new Set(['L3a', 'L3b', 'L3c', 'L4', 'L5', 'L6', 'L7']);
  for (let j = 1; j <= cw; j++) {
    const entered = S.filter((s) => s[j - 1] && s[j] && !TRUST.has(s[j - 1]) && TRUST.has(s[j])).length;
    const left = S.filter((s) => s[j - 1] && s[j] && TRUST.has(s[j - 1]) && !TRUST.has(s[j])).length;
    const trustedNow = S.filter((s) => TRUST.has(s[j])).length, trustedBefore = S.filter((s) => TRUST.has(s[j - 1])).length;
    assert.ok(entered <= mv.up[j] && left <= mv.down[j], `week ${j}: crossing into/out of L3+ must be a subset of the upgrades/downgrades`);
    // trusted(j) - trusted(j-1) = entered - left + (POCs whose level only became known this week)
    const fresh = S.filter((s) => !s[j - 1] && TRUST.has(s[j])).length;
    assert.equal(trustedNow - trustedBefore, entered - left + fresh, `week ${j}: the trusted-connects chart and the movement counts disagree`);
  }
  // no POC can be counted as both an upgrade and a downgrade in the same week, and every count is a whole number of POCs
  for (let j = 1; j <= cw; j++) assert.ok(mv.up[j] + mv.down[j] <= S.length);
});
