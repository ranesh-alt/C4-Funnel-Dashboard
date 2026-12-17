// Runs the WHOLE app on this computer for a demo / test:  fake Google (your tracker data) -> real sync code -> real Postgres (PGlite) -> real /api/data -> the page.
//   node test/local-stack.mjs [--port 8787] [--empty] [--stale] [--key SECRET] [--details DETAILS_KEY(16+ chars)]
// Nothing leaves this PC. The tracker data is the saved export in test/fixtures.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newDb, tabs } from './helpers.mjs';
import { makeServiceAccount, makeFetch } from './fakes.mjs';
import sync from '../api/sync.js';
import data from '../api/data.js';
import people from '../api/people.js';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const PORT = Number(arg('--port', 8787)), EMPTY = !!arg('--empty', false), STALE = !!arg('--stale', false), KEY = arg('--key', ''), DETAILS = arg('--details', '');
const WB = '1mqaftQYpcgKWa1dOB5zWJmEWMAEIYNzztozOYiobbJA', SB_URL = 'https://local-demo.supabase.co', SB_KEY = 'fake-service-key-for-demo', SECRET = 'local-demo-sync-secret';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const { sa, publicPem } = makeServiceAccount();
const db = await newDb();
const state = { google: 'ok', missingTabs: new Set(), serialDates: true, supabaseDown: false, calls: [] };
globalThis.fetch = makeFetch({ db, sa, publicPem, workbookId: WB, tabs, supabaseUrl: SB_URL, supabaseKey: SB_KEY, state });
Object.assign(process.env, { GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa), SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE_KEY: SB_KEY, SYNC_SECRET: SECRET, TIMEZONE: 'Asia/Kolkata' });
if (KEY) process.env.DASH_KEY = String(KEY);
if (DETAILS) process.env.DETAILS_KEY = String(DETAILS);

const callSync = () => new Promise((resolve) => { const res = { statusCode: 200, setHeader() {}, end(b) { resolve({ status: this.statusCode, body: b }); } }; sync({ method: 'POST', url: '/api/sync', headers: { authorization: 'Bearer ' + SECRET } }, res); });
if (!EMPTY) { const r = await callSync(); console.log('first sync:', r.status, r.body.slice(0, 160)); }
if (STALE) { await db.query("update c4_meta set synced_at = now() - interval '45 minutes'"); console.log('data made 45 minutes old (to show the warning)'); }

const types = { '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/data') return data(req, res);
  if (u.pathname === '/api/sync') return sync(req, res);
  if (u.pathname === '/api/people') return people(req, res);
  const file = path.normalize(path.join(root, u.pathname === '/' ? 'index.html' : u.pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); res.setHeader('X-Robots-Tag', 'noindex'); res.end(fs.readFileSync(file));
}).listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}/   (key ${KEY ? 'REQUIRED: ?key=' + KEY : 'not required'}; details ${DETAILS ? 'ON' : 'off'}; sync secret: ${SECRET})`));
