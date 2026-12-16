// Fake Google + fake Supabase for tests and for the local demo. Nothing here talks to the internet.
import { generateKeyPairSync, createVerify } from 'node:crypto';

export function makeServiceAccount() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { type: 'service_account', project_id: 'test-project', client_email: 'c4-sheets-reader@test-project.iam.gserviceaccount.com',
               private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
  return { sa, publicPem: publicKey.export({ type: 'spki', format: 'pem' }) };
}

const serial = (iso) => { const [y, m, d] = iso.split('-').map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000; };

// state: { google: 'ok' | 'forbidden' | 'api-disabled' | 'bad-login', missingTabs: Set, serialDates: bool, supabaseDown: bool, calls: [] }
export function makeFetch({ db, sa, publicPem, workbookId, tabs, supabaseUrl, supabaseKey, state }) {
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async function fakeFetch(url, init = {}) {
    url = String(url); const method = init.method || 'GET'; const h = init.headers || {};
    state.calls.push(method + ' ' + url.split('?')[0]);

    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const a = new URLSearchParams(init.body).get('assertion') || '';
      const [hd, cl, sg] = a.split('.');
      const ok = createVerify('RSA-SHA256').update(hd + '.' + cl).verify(publicPem, sg, 'base64url');
      const claim = ok ? JSON.parse(Buffer.from(cl, 'base64url')) : {};
      if (state.google === 'bad-login' || !ok || claim.iss !== sa.client_email || claim.scope !== 'https://www.googleapis.com/auth/spreadsheets.readonly' || claim.exp - claim.iat > 3600)
        return json(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
      return json(200, { access_token: 'fake-token', expires_in: 3600 });
    }

    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      if (h.Authorization !== 'Bearer fake-token') return json(401, { error: { status: 'UNAUTHENTICATED', message: 'no token' } });
      if (!url.includes('/spreadsheets/' + workbookId)) return json(404, { error: { status: 'NOT_FOUND', message: 'Requested entity was not found.' } });
      if (state.google === 'forbidden') return json(403, { error: { status: 'PERMISSION_DENIED', message: 'The caller does not have permission' } });
      if (state.google === 'api-disabled') return json(403, { error: { status: 'PERMISSION_DENIED', message: 'Google Sheets API has not been used in project 123 before or it is disabled.' } });
      const titles = Object.keys(tabs).map((k) => 'POC Tracker - ' + k).filter((t) => !(state.missingTabs && state.missingTabs.has(t)));
      if (!url.includes('/values:batchGet')) return json(200, { sheets: titles.map((title) => ({ properties: { title } })) });
      const ranges = new URL(url).searchParams.getAll('ranges').map((r) => r.replace(/^'|'$/g, '').replace(/''/g, "'"));
      if (ranges.some((r) => !titles.includes(r))) return json(400, { error: { status: 'INVALID_ARGUMENT', message: 'Unable to parse range' } });
      return json(200, { valueRanges: ranges.map((r) => {
        let v = tabs[r.replace('POC Tracker - ', '')];
        if (state.serialDates) {   // like the real API with UNFORMATTED_VALUE: dates as serial numbers
          const hi = v.findIndex((row) => row.includes('POC name') && row.includes('Startup')); const di = v[hi].map((x, i) => (x === 'Last interaction date' || x === 'Next action date' ? i : -1)).filter((i) => i >= 0);
          v = v.map((row, ri) => (ri <= hi ? row : row.map((c, ci) => (di.includes(ci) && /^\d{4}-\d\d-\d\d$/.test(c) ? serial(c) : c))));
        }
        return { range: "'" + r + "'!A1:BA999", majorDimension: 'ROWS', values: v };
      }) });
    }

    if (url.startsWith(supabaseUrl + '/rest/v1/rpc/')) {
      if (state.supabaseDown) return json(503, { message: 'upstream connect error' });
      if (h.apikey !== supabaseKey) return json(401, { message: 'Invalid API key' });
      const fn = url.slice((supabaseUrl + '/rest/v1/rpc/').length); const args = JSON.parse(init.body || '{}');
      try {
        await db.exec('set role service_role');
        const r = Object.keys(args).length ? await db.query(`select public.${fn}($1::jsonb) as v`, [JSON.stringify(args.p)]) : await db.query(`select public.${fn}() as v`);
        return json(200, r.rows[0].v);
      } catch (e) { return json(400, { message: e.message }); }
      finally { await db.exec('reset role'); }
    }
    return json(404, { error: 'fake fetch: unexpected URL ' + url });
  };
}

// minimal req/res like Node's, to call the handlers directly
export function call(handler, { method = 'GET', url = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { let j = null; try { j = JSON.parse(b); } catch (e) { /* */ } resolve({ status: this.statusCode, headers: this.headers, body: j, raw: b }); } };
    Promise.resolve(handler({ method, url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) }, res)).catch(reject);
  });
}
