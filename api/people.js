// /api/people  -  names, startup, role and CLEANED notes for each POC. Never cached.
// Open to everyone who can open the dashboard. If DASH_KEY is set, the same key is needed here.
// Optional extra lock: set DETAILS_KEY in Vercel (16+ random characters) and the page asks for it (sent in the "X-Details-Key" header).
import { supabase } from '../lib/supabase.js';
import { send, queryOf, sameSecret } from '../lib/http.js';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

export default async function handler(req, res) {
  const env = process.env;
  if (req.method !== 'GET') return send(res, 405, { error: 'Use GET' }, { Allow: 'GET', ...NO_STORE });

  const need = String(env.DETAILS_KEY || '').trim();                      // empty = no extra lock
  if (need && need.length < 16) return send(res, 500, { error: 'DETAILS_KEY is too short: use at least 16 random characters.' }, NO_STORE);

  const dashKey = String(env.DASH_KEY || '').trim();                      // if the open dashboard also needs a key, so does this
  if (dashKey && !sameSecret(queryOf(req).get('key') || '', dashKey)) return send(res, 401, { error: 'Access key required.' }, NO_STORE);

  const given = String((req.headers || {})['x-details-key'] || '').trim();
  if (need && !sameSecret(given, need)) {
    await new Promise((r) => setTimeout(r, 400));                         // slows down guessing
    return send(res, 401, { error: 'Details key required.' }, NO_STORE);
  }
  try {
    const p = await supabase(env).rpc('c4_people_payload');
    if (p && p.builtAt) p.builtAt = new Date(p.builtAt).toISOString();
    return send(res, 200, p, NO_STORE);
  } catch (e) {
    console.error('people endpoint:', e && e.message);
    return send(res, 503, { error: 'The people list is temporarily unavailable. Try again in a minute.' }, NO_STORE);
  }
}
