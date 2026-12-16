import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import * as C from '../lib/c4.js';

const here = new URL('.', import.meta.url);
export const tabs = JSON.parse(fs.readFileSync(new URL('fixtures/tracker_tabs.json', here), 'utf8'));
export const schemaSql = fs.readFileSync(new URL('../sql/01_schema.sql', here), 'utf8');

// the five tracker tabs as the sync reads them (same shape as lib/google.js returns)
export const sourcesFromTabs = (t = tabs) => Object.keys(t).map((k) => {
  const v = t[k], hi = C.findHeaderRow(v);
  return { label: k, kam: k, headers: v[hi], rows: v.slice(hi + 1), tabName: 'POC Tracker - ' + k, headerRow: hi + 1 };
});

// A real Postgres (PGlite) with the Supabase roles the schema refers to, and the schema loaded.
export async function newDb() {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
                 grant usage on schema public to anon, authenticated, service_role;`);
  await db.exec(schemaSql);
  return db;
}

export const rpc = async (db, fn, arg) => {
  const r = arg === undefined ? await db.query(`select public.${fn}() as v`) : await db.query(`select public.${fn}($1::jsonb) as v`, [JSON.stringify(arg)]);
  return r.rows[0].v;
};
