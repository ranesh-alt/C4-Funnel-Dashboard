// Tiny Supabase client (no packages): calls database functions through the REST API with the SERVER-SIDE secret key.
export function supabase(env = process.env, fetchImpl = fetch) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  // New-style keys (sb_secret_...) go in the apikey header only; old-style keys (eyJ... JWT) also go in Authorization.
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  return {
    async rpc(name, args) {
      const r = await fetchImpl(url + '/rest/v1/rpc/' + name, { method: 'POST', headers, body: JSON.stringify(args === undefined ? {} : { p: args }), signal: AbortSignal.timeout(25000) });
      const text = await r.text();
      let j = null; try { j = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
      if (!r.ok) throw new Error('Supabase ' + name + ' failed (HTTP ' + r.status + '): ' + ((j && (j.message || j.hint)) || text.slice(0, 200)));
      return j;
    },
  };
}
