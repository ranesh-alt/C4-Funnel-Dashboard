// /api/data  -  what the dashboard page loads. Returns the safe dashboard data (no names, phones, e-mails, links, notes).
// Optional access key: if the DASH_KEY setting exists, the address must end with  ?key=<DASH_KEY>.
import { supabase } from '../lib/supabase.js';
import { TYPES } from '../lib/c4.js';
import { send, queryOf, sameSecret } from '../lib/http.js';

export default async function handler(req, res) {
  const env = process.env;
  if (req.method !== 'GET') return send(res, 405, { error: 'Use GET' }, { Allow: 'GET' });
  const q = queryOf(req);

  const need = String(env.DASH_KEY || '').trim();
  if (need && !sameSecret(q.get('key') || '', need)) return send(res, 401, { error: 'Access key required.' }, { 'Cache-Control': 'no-store' });

  try {
    const p = await supabase(env).rpc('c4_payload');
    p.types = TYPES;
    p.details = String(env.DETAILS_KEY || '').trim().length >= 16;           // tells the page whether to offer the (key-protected) People & notes section
    if (p.builtAt) p.builtAt = new Date(p.builtAt).toISOString();          // Postgres prints 6 decimals; some browsers only read 3
    // CDN keeps it for 60 s (protects the database from a burst of visitors); the page's Refresh button adds &r=<time> to skip that.
    return send(res, 200, p, { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=240' });
  } catch (e) {
    console.error('data endpoint:', e && e.message);            // details stay in the server log, not in the public response
    return send(res, 503, { error: 'The data is temporarily unavailable. Try again in a minute.' }, { 'Cache-Control': 'no-store' });
  }
}
