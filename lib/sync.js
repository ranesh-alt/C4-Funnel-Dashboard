// Turns the freshly read tracker tabs into the message for the database function c4_replace().
// Used by api/sync.js AND by the tests, so what is tested is what runs.
import { mergeSources, buildPayload, dailyCounts, KAM_HEADER } from './c4.js';

const tableOf = (m) => m.rows.map((o) => m.headers.map((h) => (o[h] == null ? '' : o[h])));

// sources: [{label, kam, headers, rows, error, tabName, headerRow}]   todayIso: 'YYYY-MM-DD' (India time)
export function prepare(sources, todayIso, opts = {}) {
  const m = mergeSources(sources);
  const read = sources.length - m.failed.length;
  const { payload, sources: rowSrc, datesUnparsed, people } = buildPayload(m.headers, tableOf(m), todayIso, { withMeta: true, people: true });
  if (payload.rows.length !== rowSrc.length) throw new Error('internal: row/source mismatch');

  const rows = payload.rows.map((r, i) => ({ source: rowSrc[i], ...r }));
  const perSource = {};
  rows.forEach((r) => { perSource[r.source] = (perSource[r.source] || 0) + 1; });

  const warnings = m.log.filter((l) => l[1] !== 'OK').map((l) => l[0] + ': ' + l[2]);
  if (datesUnparsed) warnings.push(datesUnparsed + ' "Last interaction date" cell(s) are not a recognisable date and were treated as empty');
  const failedWarn = m.failed.length ? 'Not updated this time (old rows kept): ' + m.failed.join(', ') : '';

  const body = {
    as_of: todayIso,
    rows,
    people,
    keep_sources: m.failed,
    daily: m.failed.length ? null : dailyCounts(payload),      // never save a partial day snapshot
    per_source: perSource,
    message: rows.length + ' POCs from ' + read + ' of ' + sources.length + ' trackers' + (failedWarn ? '. ' + failedWarn : ''),
    warning: failedWarn || null,
    details: { log: m.log, datesUnparsed },
    force: !!opts.force,
  };
  return { body, summary: { rows: rows.length, people: people.length, perSource, failed: m.failed, warnings, datesUnparsed, tabsRead: read, tabsTotal: sources.length } };
}
