// Small helpers shared by the API endpoints (plain Node: works on Vercel and in the local tests).
import { createHash, timingSafeEqual } from 'node:crypto';

export const sameSecret = (a, b) => {
  const x = createHash('sha256').update(String(a == null ? '' : a)).digest(), y = createHash('sha256').update(String(b == null ? '' : b)).digest();
  return timingSafeEqual(x, y);
};

export function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  Object.keys(headers).forEach((k) => res.setHeader(k, headers[k]));
  res.end(JSON.stringify(body));
}

export const queryOf = (req) => { try { return new URL(req.url || '/', 'http://localhost').searchParams; } catch (e) { return new URLSearchParams(); } };

// "today" in India (the sheets are filled by people in IST)
export const todayIn = (tz = 'Asia/Kolkata') => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// the shared secret may come as "Authorization: Bearer <secret>" (pg_cron, GitHub Actions, Vercel cron) or "x-sync-secret: <secret>"
export function syncAuthorised(req, env) {
  const secrets = [env.SYNC_SECRET, env.CRON_SECRET].filter(Boolean);
  if (!secrets.length) return false;                                    // no secret configured -> nobody gets in
  const h = req.headers || {};
  const given = String(h['x-sync-secret'] || '').trim() || String(h['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
  if (!given) return false;
  return secrets.some((s) => sameSecret(given, s));
}
