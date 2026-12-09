/**
 * KiLIFE Estimator — Cloudflare login & admin API.
 *
 * Runs the SAME access rules as the Google Apps Script build (verifyCredentialsPure,
 * recordSessionPingPure, applyAdminActionPure) against a config kept in Cloudflare D1.
 * The owner admin login comes only from Worker secrets (ADMIN_USER / ADMIN_CODE) and is
 * never saved to the database or sent back to the browser.
 */
import {
  applyAdminActionPure,
  recordSessionPingPure,
  verifyCredentialsPure,
  type AccessConfig,
  type AdminAccessAction,
  type ClientDeviceInfo,
  type LiveDeviceEntry,
} from '../src/utils/accessService';

/* Minimal Cloudflare types, so no extra packages are needed */
export interface D1Like {
  prepare(sql: string): {
    bind(...v: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
  exec?(sql: string): Promise<unknown>;
}
export interface Env {
  DB: D1Like;
  ASSETS: { fetch(req: Request): Promise<Response> };
  ADMIN_USER?: string;
  ADMIN_CODE?: string;
}

const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_ONLY_ACTIONS_BLOCKED: AdminAccessAction[] = ['setAdminCreds', 'createLogSheet', 'testMonitoringAlert'];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

let schemaReady = false;
async function ensureSchema(db: D1Like) {
  if (schemaReady) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)').bind().run();
  schemaReady = true;
}

async function getKey<T>(db: D1Like, k: string): Promise<T | null> {
  const row = await db.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first<{ v: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.v) as T;
  } catch {
    return null;
  }
}

async function putKey(db: D1Like, k: string, v: unknown) {
  await db
    .prepare('INSERT INTO kv (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated')
    .bind(k, JSON.stringify(v), Date.now())
    .run();
}

/** Stored config with the admin login injected from secrets (never from storage) */
async function loadConfig(env: Env): Promise<AccessConfig> {
  const stored = await getKey<AccessConfig>(env.DB, 'config');
  const base: AccessConfig = stored ?? { adminUser: '', requireCode: true, users: [], audit: [] };
  return {
    ...base,
    adminUser: String(env.ADMIN_USER ?? '').trim(),
    adminCode: String(env.ADMIN_CODE ?? '').trim(),
    storageMode: 'sharded',
  };
}

/** Save without the admin login */
async function saveConfig(env: Env, cfg: AccessConfig) {
  const { adminCode: _c, liveDevicesByUser: _l, ...rest } = cfg;
  await putKey(env.DB, 'config', { ...rest, adminUser: '' });
}

/** What the browser may see: never the admin code */
function forClient(cfg: AccessConfig | null | undefined, live: Record<string, LiveDeviceEntry[]>): AccessConfig | null {
  if (!cfg) return null;
  const { adminCode: _c, ...rest } = cfg;
  return { ...rest, liveDevicesByUser: live };
}

function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || 'unknown';
}

async function tooManyFails(env: Env, ip: string): Promise<boolean> {
  const rec = await getKey<{ n: number; t: number }>(env.DB, `fail:${ip}`);
  return Boolean(rec && rec.n >= MAX_FAILS && Date.now() - rec.t < FAIL_WINDOW_MS);
}

async function noteFail(env: Env, ip: string) {
  const rec = await getKey<{ n: number; t: number }>(env.DB, `fail:${ip}`);
  const fresh = !rec || Date.now() - rec.t >= FAIL_WINDOW_MS;
  await putKey(env.DB, `fail:${ip}`, { n: fresh ? 1 : rec!.n + 1, t: fresh ? Date.now() : rec!.t });
}

async function clearFails(env: Env, ip: string) {
  await env.DB.prepare('DELETE FROM kv WHERE k = ?').bind(`fail:${ip}`).run();
}

function deviceFrom(body: Record<string, unknown>, req: Request): Partial<ClientDeviceInfo> {
  const country = req.headers.get('cf-ipcountry') || '';
  const city = (req as Request & { cf?: { city?: string } }).cf?.city || '';
  return {
    deviceId: String(body.deviceId ?? '').slice(0, 80),
    deviceLabel: String(body.deviceLabel ?? '').slice(0, 120),
    sessionId: String(body.sessionId ?? '').slice(0, 80),
    location: String(body.location || [city, country].filter(Boolean).join(', ')).slice(0, 80),
  };
}

export async function handleAccessApi(req: Request, env: Env, path: string): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'Use POST.' }, 405);
  if (!env.ADMIN_USER || !env.ADMIN_CODE) {
    return json({ ok: false, error: 'Login is not set up yet. The owner must set the admin login on Cloudflare.' }, 503);
  }
  if (String(env.ADMIN_CODE).trim().length < 8) {
    return json({ ok: false, error: 'The admin access code is too short (min 8 characters). Run the deploy file again and reset the admin login.' }, 503);
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Bad request.' }, 400);
  }
  await ensureSchema(env.DB);
  const ip = clientIp(req);

  if (path === '/api/access/verify') {
    if (await tooManyFails(env, ip)) {
      return json({ ok: false, error: 'Too many wrong attempts. Try again in 15 minutes.' }, 429);
    }
    const cfg = await loadConfig(env);
    const username = String(body.username ?? '');
    const code = String(body.code ?? '');
    const { result, updatedConfig } = verifyCredentialsPure(username, code, cfg, deviceFrom(body, req));
    if (updatedConfig) await saveConfig(env, updatedConfig);
    if (!result.ok && (username || code)) await noteFail(env, ip);
    if (result.ok && (username || code)) await clearFails(env, ip);
    const live = (await getKey<Record<string, LiveDeviceEntry[]>>(env.DB, 'live')) ?? {};
    return json({ ...result, adminData: result.role === 'admin' ? forClient(result.adminData, live) : null });
  }

  if (path === '/api/access/ping') {
    const cfg = await loadConfig(env);
    const live = (await getKey<Record<string, LiveDeviceEntry[]>>(env.DB, 'live')) ?? {};
    const { result, updatedConfig, updatedLiveMap } = recordSessionPingPure(
      cfg,
      live,
      String(body.username ?? ''),
      String(body.code ?? ''),
      deviceFrom(body, req) as ClientDeviceInfo
    );
    await putKey(env.DB, 'live', updatedLiveMap);
    if (updatedConfig) await saveConfig(env, updatedConfig);
    return json(result);
  }

  if (path === '/api/access/admin') {
    if (await tooManyFails(env, ip)) {
      return json({ ok: false, error: 'Too many wrong attempts. Try again in 15 minutes.' }, 429);
    }
    const action = String(body.action ?? 'get') as AdminAccessAction;
    if (ADMIN_ONLY_ACTIONS_BLOCKED.includes(action)) {
      return json(
        {
          ok: false,
          error:
            action === 'setAdminCreds'
              ? 'On Cloudflare the admin login is a Cloudflare secret. Change it by running the deploy file again with the reset option.'
              : 'This feature runs on the Google Apps Script version only.',
        },
        400
      );
    }
    const cfg = await loadConfig(env);
    try {
      const updated = applyAdminActionPure(
        cfg,
        String(body.adminUser ?? ''),
        String(body.adminCode ?? ''),
        action,
        (body.payload as Record<string, unknown>) ?? {}
      );
      await clearFails(env, ip);
      if (action !== 'get') await saveConfig(env, updated);
      const live = (await getKey<Record<string, LiveDeviceEntry[]>>(env.DB, 'live')) ?? {};
      return json({ ok: true, config: forClient(updated, live) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Admin update failed';
      if (/unauthorized/i.test(msg)) {
        await noteFail(env, ip);
        return json({ ok: false, error: msg }, 401);
      }
      return json({ ok: false, error: msg }, 400);
    }
  }

  return json({ ok: false, error: 'Not found.' }, 404);
}
