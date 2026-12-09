/**
 * KiLIFE Estimator — Cloudflare Worker entry.
 * /api/access/* → login & admin API (D1). Everything else → the built app (static assets).
 */
import { handleAccessApi, type Env } from './accessApi';

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/access/')) {
      try {
        return await handleAccessApi(request, env, url.pathname);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'Server error. Try again.' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
    }
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};
