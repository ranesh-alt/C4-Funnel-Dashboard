// /api/sync  -  reads the KAM trackers from Google Sheets and saves the SAFE data to Supabase.
// Called every 5 minutes by a scheduler (see README: Supabase pg_cron, GitHub Actions, or Vercel cron on a paid plan).
// Protected by the SYNC_SECRET (send it as  Authorization: Bearer <secret> ). Returns counts only, never cell contents.
import { findHeaderRow } from '../lib/c4.js';
import { parseServiceAccount, readTrackers } from '../lib/google.js';
import { supabase } from '../lib/supabase.js';
import { prepare } from '../lib/sync.js';
import { TRACKERS, DEFAULT_WORKBOOK_ID } from '../lib/config.js';
import { send, queryOf, todayIn, syncAuthorised } from '../lib/http.js';

export default async function handler(req, res) {
  const env = process.env, t0 = Date.now();
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Use GET or POST' }, { Allow: 'GET, POST' });
  if (!syncAuthorised(req, env)) return send(res, 401, { ok: false, error: 'Unauthorised' }, { 'Cache-Control': 'no-store' });

  const missing = ['GOOGLE_SERVICE_ACCOUNT_JSON', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter((k) => !String(env[k] || '').trim());
  if (missing.length) return send(res, 500, { ok: false, error: 'Missing settings: ' + missing.join(', ') + ' (Vercel > Settings > Environment Variables)' }, { 'Cache-Control': 'no-store' });

  let db;
  try {
    db = supabase(env);
    const sa = parseServiceAccount(env.GOOGLE_SERVICE_ACCOUNT_JSON);
    const sources = await readTrackers({ serviceAccount: sa, workbookId: env.TRACKER_WORKBOOK_ID || DEFAULT_WORKBOOK_ID, trackers: TRACKERS, findHeaderRow });
    if (sources.every((s) => s.error)) throw new Error('No tracker could be read: ' + sources.map((s) => s.label + ' (' + s.error + ')').join('; '));

    const { body, summary } = prepare(sources, todayIn(env.TIMEZONE || 'Asia/Kolkata'), { force: queryOf(req).get('force') === '1' });
    const out = await db.rpc('c4_replace', body);
    return send(res, 200, { ok: true, ms: Date.now() - t0, database: out, ...summary }, { 'Cache-Control': 'no-store' });
  } catch (e) {
    const message = String(e && e.message ? e.message : e).slice(0, 500);
    try { if (db) await db.rpc('c4_log', { message, details: { at: new Date().toISOString() } }); } catch (e2) { /* the error below is returned anyway */ }
    return send(res, 500, { ok: false, error: message, ms: Date.now() - t0 }, { 'Cache-Control': 'no-store' });
  }
}
