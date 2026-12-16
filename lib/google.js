// Reads the KAM tracker tabs from Google Sheets with a service account.
// No npm packages: the login (a signed JWT) is done with Node's built-in crypto.
import { createSign } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';     // read-only: this code cannot change any sheet
const b64u = (x) => Buffer.from(x).toString('base64url');

// env value may be the JSON text itself, or the JSON encoded as base64 (handy if a host mangles line breaks)
export function parseServiceAccount(raw) {
  let t = String(raw || '').trim();
  if (!t) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set');
  if (t[0] !== '{') { try { t = Buffer.from(t, 'base64').toString('utf8'); } catch (e) { /* fall through */ } }
  let j;
  try { j = JSON.parse(t); } catch (e) { throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (paste the whole file contents)'); }
  if (j.type !== 'service_account' || !j.private_key || !j.client_email) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not a service-account key file');
  return { ...j, private_key: String(j.private_key).replace(/\\n/g, '\n') };   // some hosts store line breaks as the two characters \n
}

export async function accessToken(sa, fetchImpl = fetch) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || TOKEN_URL, iat: now, exp: now + 3300 }));
  const sig = createSign('RSA-SHA256').update(head + '.' + claim).sign(sa.private_key, 'base64url');
  const r = await fetchImpl(sa.token_uri || TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claim + '.' + sig,
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Google login failed: ' + (j.error_description || j.error || 'HTTP ' + r.status));
  return j.access_token;
}

const googleError = async (r) => { const j = await r.json().catch(() => ({})); const e = j.error || {}; return (e.status || 'HTTP ' + r.status) + ': ' + (e.message || 'no details'); };

// trackers: [{label, kam, tab}] -> [{label, kam, headers, rows, tabName, headerRow, error?}]   (same shape lib/c4.js mergeSources expects)
// One tab that is missing or unreadable only fails that tracker. A workbook that cannot be opened at all fails every tracker.
export async function readTrackers({ serviceAccount, workbookId, trackers, fetchImpl = fetch, findHeaderRow }) {
  const token = await accessToken(serviceAccount, fetchImpl);
  const auth = { Authorization: 'Bearer ' + token };
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(workbookId);

  const meta = await fetchImpl(base + '?fields=sheets.properties.title', { headers: auth, signal: AbortSignal.timeout(20000) });
  if (!meta.ok) {
    let msg = await googleError(meta);
    if (meta.status === 403 && /has not been used|is disabled/i.test(msg)) msg += ' -> enable the Google Sheets API in the Google Cloud project';
    else if (meta.status === 403 || meta.status === 404) msg += ' -> share the tracker workbook with ' + serviceAccount.client_email + ' (Viewer)';
    throw new Error('Cannot open the tracker workbook (' + msg + ')');
  }
  const titles = new Set(((await meta.json()).sheets || []).map((s) => s.properties.title));

  const present = trackers.filter((t) => titles.has(t.tab));
  const out = new Map();
  trackers.filter((t) => !titles.has(t.tab)).forEach((t) => out.set(t.label, { label: t.label, kam: t.kam, error: 'tab "' + t.tab + '" not found in the workbook' }));

  if (present.length) {
    const qs = present.map((t) => 'ranges=' + encodeURIComponent("'" + t.tab.replace(/'/g, "''") + "'")).join('&');
    const r = await fetchImpl(base + '/values:batchGet?' + qs + '&majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER', { headers: auth, signal: AbortSignal.timeout(25000) });
    if (!r.ok) { const m = await googleError(r); present.forEach((t) => out.set(t.label, { label: t.label, kam: t.kam, error: 'could not read the tab (' + m + ')' })); }
    else {
      const ranges = (await r.json()).valueRanges || [];
      present.forEach((t, i) => {
        const v = (ranges[i] && ranges[i].values) || [];
        const hi = findHeaderRow(v);
        if (hi < 0) out.set(t.label, { label: t.label, kam: t.kam, error: 'header row not found (needs "POC name" and "Startup" in the first 25 rows)' });
        else out.set(t.label, { label: t.label, kam: t.kam, headers: v[hi], rows: v.slice(hi + 1), tabName: t.tab, headerRow: hi + 1 });
      });
    }
  }
  return trackers.map((t) => out.get(t.label));
}
