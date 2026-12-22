// Core logic of the C4 dashboard: merging the KAM trackers and building the SAFE payload.
// Ported 1:1 from the Apps Script version (and tested against it). Pure functions, no network, no dependencies.
//
// PRIVACY RULE: buildPayload() only ever reads the columns listed in it. Names, phones, e-mails, LinkedIn links,
// notes and startup names are never copied into the payload, so they can never reach Supabase or the browser.

import { normaliseLocation } from './location.js';
import { parseNotes, redactNote } from './notes.js';

export const KNOWN_KAMS = ['Vinay', 'Vijaylakshmi', 'Aditi', 'Firdose', 'Apoorva'];
export const KAM_HEADER = 'KAM (Sourcing POC)';
export const SOURCE_HEADER = 'Source tracker';
export const W1 = '2026-11-02';          // Monday of week 1 (same as the dashboard page)
export const WEEKS = 13;

export const TYPES = [
  'Festival touchpoint (Diwali / Christmas-New Year / Sankranti)',
  'BSL / guest session / mentor session',
  '1:1 coffee / breakfast meeting',
  'Personalised 1:1 chat / call',
  'Other',
];

// "L3c - Trusted connect: BSL / mentor" -> "L3c"; "L6 - Hiring partner" -> "L6"; "L7 - Offer made" -> "L7" (7 and above); blank/unknown -> null
// A bare "L3" with no letter counts as L3a (the lowest L3 step). L3d no longer exists (the Levels tab has L3a-L3c); an old "L3d" counts as L3c.
export const LEVELS = ['L1', 'L2', 'L3a', 'L3b', 'L3c', 'L4', 'L5', 'L6', 'L7'];
export function levelCode(s) {
  const m = /^\s*L\s*(\d)\s*([a-dA-D])?/i.exec(String(s == null ? '' : s));   // lower-case "l2" is accepted too (the Apps Script version ignored it)
  if (!m) return null;
  const d = parseInt(m[1], 10);
  if (d < 1) return null;
  if (d >= 7) return 'L7';
  if (d === 3) { const x = m[2] ? m[2].toLowerCase() : 'a'; return 'L3' + (x === 'd' ? 'c' : x); }
  return 'L' + d;
}

// The Mesa team member who owns the POC ("KAM" column, added to the trackers: Ranesh, Ritushri, Bhuvna).
// Different from the Sourcing POC (Vinay, Vijaylakshmi, ...). Spellings are tidied; anything else is kept as typed.
export const MESA_KAM_HEADER = /^(kam|kams|cam|cams|mesa kam|kam \(mesa\)|mesa poc|mesa owner)$/i;
export function canonMesaKam(s) {
  const t = String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  if (!t) return null;
  const l = t.toLowerCase().replace(/[\s.-]+/g, '');
  if (l === 'ranesh' || l === 'raneshsharma') return 'Ranesh';
  if (l === 'ritushri' || l === 'ritushree' || l === 'ritu') return 'Ritushri';
  if (l === 'bhuvna' || l === 'bhuvana' || l === 'bhuva' || l === 'bhuvanaa') return 'Bhuvna';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const p2 = (n) => (n < 10 ? '0' : '') + n;
const validYmd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

// Sheets API returns dates as serial numbers (days since 1899-12-30) when asked for UNFORMATTED_VALUE.
// Also accepts ISO text (2026-12-13...), "13-Dec-26", "13 Dec 2026". Anything else -> null (the sync counts these and warns).
export function isoDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) { return isNaN(v) ? null : v.getUTCFullYear() + '-' + p2(v.getUTCMonth() + 1) + '-' + p2(v.getUTCDate()); }
  if (typeof v === 'number') {
    if (!isFinite(v) || v < 20000 || v > 80000) return null;          // ~1954 .. ~2119; anything else is not a date
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]) ? m[1] + '-' + m[2] + '-' + m[3] : null;
  m = /^(\d{1,2})[-\s]([A-Za-z]{3})[a-z]*[-\s,]*(\d{2}|\d{4})$/.exec(s);
  if (m && MON[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3], mo = MON[m[2].toLowerCase()], d = +m[1];
    return validYmd(y, mo, d) ? y + '-' + p2(mo) + '-' + p2(d) : null;
  }
  return null;
}

export const num = (v) => { const n = Number(v); return isFinite(n) && v !== '' && v !== null ? n : 0; };
export const blank_ = (v) => v == null || String(v).trim() === '';

export function canonKam(s) {
  const t = String(s == null ? '' : s).trim();
  if (!t) return '';
  const l = t.toLowerCase();
  if (['vj', 'vijay laxami', 'vijaylaxami', 'vijaylakshmi', 'vijayalakshmi', 'vijay lakshmi', 'vijayalaxmi', 'vijaylaxmi'].indexOf(l.replace(/\s+/g, ' ')) >= 0) return 'Vijaylakshmi';
  if (l === 'adiiti' || l === 'aditi ') return 'Aditi';
  const hit = KNOWN_KAMS.filter((k) => k.toLowerCase() === l)[0];
  return hit || t;
}

// The tracker tabs have a title, a note and a coloured band above the real header row.
// Index of the first row (within the first 25) containing both "POC name" and "Startup", or -1.
export function findHeaderRow(values) {
  for (let i = 0; i < Math.min(values.length, 25); i++) {
    const cells = (values[i] || []).map((x) => String(x == null ? '' : x).trim());
    if (cells.indexOf('POC name') >= 0 && cells.indexOf('Startup') >= 0) return i;
  }
  return -1;
}

// sources: [{label, kam, headers, rows, error, tabName, headerRow}]
// prev: not used here (the database keeps the last good rows of a tracker that cannot be read, see api/sync.js)
// returns {headers, rows: [rowObject], log: [[label, level, message]], failed: [label]}
export function mergeSources(sources) {
  const log = [], objs = [], failed = [], hdr = [KAM_HEADER];
  const addH = (h) => { if (h && hdr.indexOf(h) < 0 && h !== SOURCE_HEADER && h !== 'Sourcing POC') hdr.push(h); };
  sources.forEach((s) => {
    let rowsObj = null;
    if (!s.error) {
      const heads = (s.headers || []).map((h) => String(h == null ? '' : h).trim());
      if (heads.indexOf('POC name') < 0 && heads.indexOf('Startup') < 0) s.error = 'no "POC name" or "Startup" column found (is the tab name right?)';
      else {
        rowsObj = []; let tmpl = 0, unassigned = 0, mismatch = 0, empty = 0;
        (s.rows || []).forEach((r) => {
          const o = {};
          heads.forEach((h, i) => { if (h && !(h in o)) o[h] = r[i] === undefined ? '' : r[i]; });
          if (['POC name', 'Startup', 'POC ID'].every((n) => blank_(o[n]))) { empty++; return; }
          if (/example/i.test(String(o['POC ID'] || '')) || /^example:/i.test(String(o['Startup'] || ''))) { tmpl++; return; }
          const cell = canonKam(o[KAM_HEADER] != null ? o[KAM_HEADER] : o['Sourcing POC']);
          if (!cell || blank_(o['POC name'])) { o[KAM_HEADER] = 'Unassigned'; unassigned++; }
          else { o[KAM_HEADER] = cell; if (s.kam && cell.toLowerCase() !== canonKam(s.kam).toLowerCase()) mismatch++; }
          delete o['Sourcing POC'];
          o[SOURCE_HEADER] = s.label;
          rowsObj.push(o);
        });
        log.push([s.label, 'OK', rowsObj.length + ' POCs read' + (s.tabName ? ' from tab "' + s.tabName + '" (headers in row ' + s.headerRow + ')' : '') + (tmpl ? ', ' + tmpl + ' sample row skipped' : '') + (empty ? ', ' + empty + ' empty rows skipped' : '')]);
        if (unassigned) log.push([s.label, 'CHECK', unassigned + ' row(s) have no KAM or no POC name -> shown as Unassigned']);
        if (mismatch) log.push([s.label, 'CHECK', mismatch + ' row(s) name a different KAM than this tracker (' + s.kam + '); the name in the row is used']);
      }
    }
    if (s.error) { failed.push(s.label); log.push([s.label, 'ERROR', s.error]); rowsObj = []; }
    rowsObj.forEach((o) => { Object.keys(o).forEach(addH); objs.push(o); });
  });
  hdr.push(SOURCE_HEADER);
  return { headers: hdr, rows: objs, log, failed };
}

// Builds the dashboard payload. ONLY these columns are read: Sourcing POC, KAM, levels, last-interaction date + type, jobs, interviews, offers, hired, locations.
export function buildPayload(headers, rows, todayIso, opts) {
  const H = {};
  headers.forEach((h, i) => { H[String(h).trim()] = i; });
  ['Start level (1 Nov)', 'Current level', 'Last interaction date', 'Last activity type'].forEach((n) => { if (!(n in H)) throw new Error('Column not found: ' + n); });
  const kamCol = KAM_HEADER in H ? KAM_HEADER : 'Sourcing POC';
  if (!(kamCol in H)) throw new Error('Column not found: ' + KAM_HEADER);
  const get = (r, n) => (n in H ? r[H[n]] : null);
  const mkCol = Object.keys(H).find((h) => MESA_KAM_HEADER.test(h));                // the new "KAM" column, when the trackers have it
  const out = [], src = [], people = [], kamSet = {};
  const wantPeople = !!(opts && opts.people), curW = weekNumber(todayIso);
  const clean = (v, n) => redactNote(v).text.replace(/\s+/g, ' ').trim().slice(0, n);     // names / startups / roles: never carry a phone, e-mail or link
  let datesUnparsed = 0;
  rows.forEach((r) => {
    const hasAny = ['POC name', 'Startup', 'POC ID'].some((n) => String(get(r, n) == null ? '' : get(r, n)).trim() !== '');
    if (!hasAny) return;
    const k = String(get(r, kamCol) == null ? '' : get(r, kamCol)).trim() || 'Unassigned';
    kamSet[k] = true;
    const w = [];
    for (let i = 1; i <= 13; i++) w.push(levelCode(get(r, 'W' + i)));
    const t = String(get(r, 'Last activity type') == null ? '' : get(r, 'Last activity type')).trim();
    const raw = get(r, 'Last interaction date'), d = isoDate(raw);
    if (!blank_(raw) && d === null) datesUnparsed++;
    out.push({
      k,
      sl: levelCode(get(r, 'Start level (1 Nov)')),
      w,
      cl: levelCode(get(r, 'Current level')),
      d,
      t: t ? (TYPES.indexOf(t) >= 0 ? TYPES.indexOf(t) : 4) : null,
      j: num(get(r, 'Inbound jobs shared (#)')),
      i: num(get(r, 'Interviews started (#)')),
      o: num(get(r, 'Offers (#)')),
      h: String(get(r, 'Hired from Mesa? (Yes/No)') || '').trim().toLowerCase() === 'yes' ? 1 : 0,
      lp: normaliseLocation(get(r, 'POC location')),          // city group of the person (public: only a city)
      ls: normaliseLocation(get(r, 'Startup location')),      // city group of the startup's HQ
      m: mkCol ? canonMesaKam(get(r, mkCol)) : null,          // KAM (Mesa team member), null until the column is filled
    });
    const source = String(get(r, SOURCE_HEADER) == null ? '' : get(r, SOURCE_HEADER));
    src.push(source);
    if (wantPeople) {                                         // names, role and notes: NEVER part of the public payload
      const row = out[out.length - 1], nt = parseNotes(get(r, 'Notes'));
      people.push({ source, k, m: row.m, n: clean(get(r, 'POC name'), 120), s: clean(get(r, 'Startup'), 120), g: clean(get(r, 'Designation'), 160), lp: row.lp, ls: row.ls, c: currentLevel(row, curW), d: row.d, x: nt.n, rx: nt.rx });
    }
  });
  const order = KNOWN_KAMS;
  const kams = order.filter((k) => kamSet[k]).concat(Object.keys(kamSet).filter((k) => order.indexOf(k) < 0 && k !== 'Unassigned').sort());
  if (kamSet['Unassigned']) kams.push('Unassigned');
  const payload = { asOfIso: todayIso, kams, types: TYPES, rows: out };
  if (opts && opts.withMeta) return { payload, sources: src, datesUnparsed, people };
  return payload;
}

// Current level of one row, the same way the page works it out: start level, carried forward by the weekly columns, replaced by "Current level".
export function weekNumber(asOfIso) {
  const ms = (iso) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z');
  return Math.max(0, Math.min(WEEKS, Math.floor((ms(asOfIso) - ms(W1)) / (7 * 86400000)) + 1));
}
export function currentLevel(r, curW) {
  let s = r.sl || null;
  for (let j = 1; j <= curW; j++) s = (r.w && r.w[j - 1]) || s;
  return r.cl || s || null;
}

// Daily snapshot: how many POCs per KAM at each level today ('none' = no level yet). One small row per (KAM, level).
export function dailyCounts(payload) {
  const curW = weekNumber(payload.asOfIso), c = {};
  payload.rows.forEach((r) => {
    const lv = currentLevel(r, curW) || 'none', key = r.k + '\u0000' + lv;
    c[key] = (c[key] || 0) + 1;
  });
  return Object.keys(c).sort().map((key) => { const [kam, level] = key.split('\u0000'); return { kam, level, n: c[key] }; });
}
