// /api/people  -  names, startup, role and CLEANED notes for each POC. KEY-PROTECTED, never cached.
// The open dashboard does not contain any of this. Switch it on by setting DETAILS_KEY in Vercel (16+ random characters);
// give the key only to people who may see names. The page sends it in the "X-Details-Key" header (not in the address).
import { supabase } from '../lib/supabase.js';
import { send, queryOf, sameSecret } from '../lib/http.js';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

export default async function handler(req, res) {
  const env = process.env;
  if (req.method !== 'GET') return send(res, 405, { error: 'Use GET' }, { Allow: 'GET', ...NO_STORE });

  const need = String(env.DETAILS_KEY || '').trim();
  if (!need) return send(res, 404, { error: 'The people list is switched off.' }, NO_STORE);
  if (need.length < 16) return send(res, 500, { error: 'DETAILS_KEY is too short: use at least 16 random characters.' }, NO_STORE);

  const dashKey = String(env.DASH_KEY || '').trim();                      // if the open dashboard also needs a key, so does this
  if (dashKey && !sameSecret(queryOf(req).get('key') || '', dashKey)) return send(res, 401, { error: 'Access key required.' }, NO_STORE);

  const given = String((req.headers || {})['x-details-key'] || '').trim();
  if (!sameSecret(given, need)) {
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
