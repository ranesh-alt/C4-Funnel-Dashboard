// Runs the REAL /api/sync code from this computer: real Google Sheets -> real Supabase. Prints counts only.
// Use it to test before deploying (or any time later).
//   Settings are read from environment variables (nothing is saved to disk):
//     SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY            required
//     GOOGLE_KEY_FILE   path of the service-account .json  (or set GOOGLE_SERVICE_ACCOUNT_JSON directly)
//   node tools/live-sync.mjs [--force]
import fs from 'node:fs';
import sync from '../api/sync.js';
import data from '../api/data.js';

const need = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter((k) => !process.env[k]);
if (need.length) { console.error('Missing environment variable(s): ' + need.join(', ')); process.exit(2); }
if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
  if (!process.env.GOOGLE_KEY_FILE) { console.error('Set GOOGLE_KEY_FILE (path of the service-account json) or GOOGLE_SERVICE_ACCOUNT_JSON'); process.exit(2); }
  const t = fs.readFileSync(process.env.GOOGLE_KEY_FILE, 'utf8');
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1);     // tolerates a title line above the JSON
}
process.env.SYNC_SECRET = 'local-run-' + Math.random().toString(36).slice(2);                       // temporary, only for this run
delete process.env.DASH_KEY;

const call = (handler, url, headers = {}, method = 'POST') => new Promise((resolve, reject) => {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { let j = null; try { j = JSON.parse(b); } catch (e) { /* */ } resolve({ status: this.statusCode, body: j, raw: b }); } };
  Promise.resolve(handler({ method, url, headers }, res)).catch(reject);
});

const force = process.argv.includes('--force');
const r = await call(sync, '/api/sync' + (force ? '?force=1' : ''), { authorization: 'Bearer ' + process.env.SYNC_SECRET });
console.log('SYNC  HTTP ' + r.status);
if (r.body) {
  if (!r.body.ok) { console.log('  error:', r.body.error); process.exit(1); }
  console.log('  POCs saved:', r.body.rows, '| per tracker:', JSON.stringify(r.body.perSource), '| failed trackers:', JSON.stringify(r.body.failed), '| took', r.body.ms, 'ms');
  console.log('  database says:', JSON.stringify(r.body.database));
  (r.body.warnings || []).forEach((w) => console.log('  note:', w));
}

const d = await call(data, '/api/data', {}, 'GET');
console.log('DATA  HTTP ' + d.status);
if (d.body && d.body.rows) {
  const by = {}, trusted = {};
  d.body.rows.forEach((x) => { by[x.k] = (by[x.k] || 0) + 1; });
  console.log('  as of', d.body.asOfIso, '| built', d.body.builtAt, '| POCs', d.body.rows.length);
  console.log('  by KAM:', JSON.stringify(by));
}
