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
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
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

const schemaReady = new WeakSet<object>();
async function ensureSchema(db: D1Like) {
  if (schemaReady.has(db)) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)').bind().run();
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, event TEXT NOT NULL, username TEXT, role TEXT, detail TEXT, ip TEXT, location TEXT, device TEXT)'
    )
    .bind()
    .run();
  await db.prepare('CREATE INDEX IF NOT EXISTS audit_ts ON audit_log (ts)').bind().run();
  schemaReady.add(db);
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
  // Location comes from Cloudflare's own network data, never from the browser (can't be faked)
  const country = req.headers.get('cf-ipcountry') || '';
  const city = (req as Request & { cf?: { city?: string } }).cf?.city || '';
  const trusted = [city, country].filter(Boolean).join(', ');
  return {
    deviceId: String(body.deviceId ?? '').slice(0, 80),
    deviceLabel: String(body.deviceLabel ?? '').slice(0, 120),
    sessionId: String(body.sessionId ?? '').slice(0, 80),
    location: String(trusted || body.location || '').slice(0, 80),
  };
}

/* ---------- Audit log (permanent, its own table) ---------- */

export type AuditEvent =
  | 'login'
  | 'login_admin'
  | 'denied'
  | 'locked_out'
  | 'admin_change'
  | 'admin_denied'
  | 'concurrent'
  | 'kicked'
  | 'revoked';

const AUDIT_KEEP_DAYS = 365;

interface AuditRow {
  id: number;
  ts: number;
  event: AuditEvent;
  username: string;
  role: string;
  detail: string;
  ip: string;
  location: string;
  device: string;
}

async function audit(
  env: Env,
  req: Request,
  dev: Partial<ClientDeviceInfo>,
  event: AuditEvent,
  username: string,
  role = '',
  detail = ''
) {
  await env.DB.prepare('INSERT INTO audit_log (ts, event, username, role, detail, ip, location, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(Date.now(), event, username.slice(0, 60), role, detail.slice(0, 300), clientIp(req), String(dev.location ?? '').slice(0, 80), String(dev.deviceLabel ?? '').slice(0, 120))
    .run();
  // Occasional clean-up of very old rows
  if (Math.random() < 0.02) {
    await env.DB.prepare('DELETE FROM audit_log WHERE ts < ?').bind(Date.now() - AUDIT_KEEP_DAYS * 86400000).run();
  }
}

/** Entries the shared rules added to cfg.audit during this request (multi-device flags, kicks) */
function newRuleEntries(before: AccessConfig, after: AccessConfig | null) {
  if (!after?.audit?.length) return [];
  const prevTop = before.audit?.[0] ? JSON.stringify(before.audit[0]) : '';
  const idx = prevTop ? after.audit.findIndex((a) => JSON.stringify(a) === prevTop) : after.audit.length;
  return after.audit.slice(0, idx < 0 ? 5 : Math.min(idx, 5));
}

const ACTION_LABELS: Partial<Record<AdminAccessAction, string>> = {
  addUser: 'Added or updated user',
  toggleUser: 'Switched user on/off',
  removeUser: 'Removed user',
  setUserModules: 'Changed allowed tabs',
  clearUserDevices: 'Cleared devices',
  setUserSingleSession: 'Changed single-device rule',
  setMonitoringSettings: 'Changed monitoring settings',
  setRequireCode: 'Changed login requirement',
  clearAudit: 'Cleared the quick login list',
  sendUserEmail: 'Recorded login details sent',
};

function describeAdminAction(action: AdminAccessAction, payload: Record<string, unknown>, before: AccessConfig, after: AccessConfig): { target: string; detail: string } {
  const target = String(payload.username ?? '').trim();
  const label = ACTION_LABELS[action] ?? action;
  const user = after.users.find((u) => u.username.toLowerCase() === target.toLowerCase());
  const prev = before.users.find((u) => u.username.toLowerCase() === target.toLowerCase());
  let extra = '';
  if (action === 'toggleUser' && user) extra = user.active ? ' → on' : ' → off';
  if (action === 'addUser') extra = prev ? ' (updated)' : ' (new)';
  if (action === 'setUserModules' && user) extra = `: ${(user.allowedModules ?? ['all']).join(', ')}`;
  if (action === 'setRequireCode') extra = after.requireCode ? ' → login required' : ' → OPEN to anyone';
  const who = user?.name && user.name !== target ? ` — ${user.name}` : '';
  return { target, detail: `${label}${extra}${who}` };
}

async function auditQuery(env: Env, body: Record<string, unknown>) {
  const f = (body.filters as Record<string, unknown>) ?? {};
  const where: string[] = [];
  const args: unknown[] = [];
  const ev = String(f.event ?? '');
  if (ev === 'logins') where.push("event IN ('login','login_admin')");
  else if (ev === 'failed') where.push("event IN ('denied','locked_out','admin_denied')");
  else if (ev === 'admin') where.push("event = 'admin_change'");
  else if (ev === 'flags') where.push("event IN ('concurrent','kicked','revoked')");
  const user = String(f.user ?? '').trim();
  if (user) {
    where.push('LOWER(username) = ?');
    args.push(user.toLowerCase());
  }
  const from = Number(f.from ?? 0);
  if (from > 0) {
    where.push('ts >= ?');
    args.push(from);
  }
  const q = String(f.q ?? '').trim().toLowerCase();
  if (q) {
    where.push("(LOWER(username) LIKE ? OR LOWER(detail) LIKE ? OR LOWER(location) LIKE ? OR LOWER(device) LIKE ? OR ip LIKE ?)");
    const like = `%${q.replace(/[%_]/g, '')}%`;
    args.push(like, like, like, like, like);
  }
  const before = Number(body.before ?? 0);
  if (before > 0) {
    where.push('id < ?');
    args.push(before);
  }
  const limit = Math.max(1, Math.min(5000, Number(body.limit ?? 100)));
  const sql = `SELECT id, ts, event, username, role, detail, ip, location, device FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(...args, limit + 1).all<AuditRow>()).results ?? [];
  const hasMore = rows.length > limit;

  const dayStart = Number(f.dayStart ?? 0) || Date.now() - 86400000;
  const count = async (cond: string, since: number) =>
    ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE ${cond} AND ts >= ?`).bind(since).first<{ n: number }>())?.n ?? 0);
  const live = (await getKey<Record<string, LiveDeviceEntry[]>>(env.DB, 'live')) ?? {};
  const onlineUsers = Object.values(live).filter((d) => (d?.length ?? 0) > 0).length;
  const summary = {
    loginsToday: await count("event IN ('login','login_admin')", dayStart),
    failedToday: await count("event IN ('denied','admin_denied')", dayStart),
    lockouts24h: await count("event = 'locked_out'", Date.now() - 86400000),
    flags7d: await count("event IN ('concurrent','kicked')", Date.now() - 7 * 86400000),
    onlineUsers,
  };
  const flags = await computeFlags(env);
  return { rows: rows.slice(0, limit), hasMore, summary: { ...summary, flaggedUsers: flags.users.filter((u) => u.level === 'flag').length, suspiciousIps: flags.ips.length }, flags };
}

/* ---------- IP & location flags ---------- */

export const FLAG_RULES = {
  manyIpsWatch: 5, // distinct IPs in 7 days → watch
  manyIpsFlag: 8, // distinct IPs in 7 days → flag
  placesPerDay: 2, // distinct cities within 24 hours → flag
  countries30d: 2, // distinct countries in 30 days → flag
  badIpFails: 5, // failed logins from one IP in 24 hours…
  badIpUsers: 2, // …trying at least this many usernames → suspicious IP
};

export interface UserFlag {
  username: string;
  level: 'flag' | 'watch';
  reasons: string[];
  ips7d: number;
  places24h: string[];
  countries30d: string[];
  lastSeen: number;
}

export interface IpFlag {
  ip: string;
  fails: number;
  usernames: string[];
  location: string;
  lastSeen: number;
}

const countryOf = (loc: string) => (loc.includes(',') ? loc.split(',').pop()!.trim() : loc.trim());

export async function computeFlags(env: Env, now = Date.now()): Promise<{ users: UserFlag[]; ips: IpFlag[] }> {
  const logins = (
    await env.DB.prepare("SELECT username, ip, location, ts FROM audit_log WHERE event IN ('login','login_admin') AND ts >= ?")
      .bind(now - 30 * 86400000)
      .all<{ username: string; ip: string; location: string; ts: number }>()
  ).results ?? [];
  const byUser = new Map<string, typeof logins>();
  for (const r of logins) {
    const k = (r.username || '').toLowerCase();
    if (!k) continue;
    byUser.set(k, [...(byUser.get(k) ?? []), r]);
  }
  const users: UserFlag[] = [];
  for (const [, rs] of byUser) {
    const ips7 = new Set(rs.filter((r) => r.ts >= now - 7 * 86400000).map((r) => r.ip).filter(Boolean));
    const places = Array.from(new Set(rs.filter((r) => r.ts >= now - 86400000).map((r) => r.location).filter(Boolean)));
    const countries = Array.from(new Set(rs.map((r) => countryOf(r.location || '')).filter(Boolean)));
    const reasons: string[] = [];
    let level: UserFlag['level'] | null = null;
    if (places.length >= FLAG_RULES.placesPerDay) {
      reasons.push(`${places.length} places in 24 hours: ${places.join(' / ')}`);
      level = 'flag';
    }
    if (countries.length >= FLAG_RULES.countries30d) {
      reasons.push(`${countries.length} countries in 30 days: ${countries.join(', ')}`);
      level = 'flag';
    }
    if (ips7.size >= FLAG_RULES.manyIpsFlag) {
      reasons.push(`${ips7.size} different networks (IPs) in 7 days`);
      level = 'flag';
    } else if (ips7.size >= FLAG_RULES.manyIpsWatch) {
      reasons.push(`${ips7.size} different networks (IPs) in 7 days`);
      level = level ?? 'watch';
    }
    if (level) {
      users.push({
        username: rs[rs.length - 1].username,
        level,
        reasons,
        ips7d: ips7.size,
        places24h: places,
        countries30d: countries,
        lastSeen: Math.max(...rs.map((r) => r.ts)),
      });
    }
  }
  users.sort((a, b) => (a.level === b.level ? b.lastSeen - a.lastSeen : a.level === 'flag' ? -1 : 1));

  const fails = (
    await env.DB.prepare("SELECT ip, username, location, ts FROM audit_log WHERE event IN ('denied','admin_denied','locked_out') AND ts >= ?")
      .bind(now - 86400000)
      .all<{ ip: string; username: string; location: string; ts: number }>()
  ).results ?? [];
  const byIp = new Map<string, typeof fails>();
  for (const r of fails) if (r.ip) byIp.set(r.ip, [...(byIp.get(r.ip) ?? []), r]);
  const ips: IpFlag[] = [];
  for (const [ip, rs] of byIp) {
    const names = Array.from(new Set(rs.map((r) => (r.username || '(blank)').toLowerCase())));
    if (rs.length >= FLAG_RULES.badIpFails && names.length >= FLAG_RULES.badIpUsers) {
      ips.push({ ip, fails: rs.length, usernames: names.slice(0, 8), location: rs[rs.length - 1].location || '', lastSeen: Math.max(...rs.map((r) => r.ts)) });
    }
  }
  ips.sort((a, b) => b.fails - a.fails);
  return { users, ips };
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
    const dev = deviceFrom(body, req);
    const username = String(body.username ?? '');
    const code = String(body.code ?? '');
    if (await tooManyFails(env, ip)) {
      await audit(env, req, dev, 'locked_out', username, '', 'Blocked: 10+ wrong attempts in 15 minutes');
      return json({ ok: false, error: 'Too many wrong attempts. Try again in 15 minutes.' }, 429);
    }
    const cfg = await loadConfig(env);
    const { result, updatedConfig } = verifyCredentialsPure(username, code, cfg, dev);
    if (updatedConfig) await saveConfig(env, updatedConfig);
    if (!result.ok && (username || code)) {
      await noteFail(env, ip);
      await audit(env, req, dev, 'denied', username, '', result.error ?? 'Wrong user or access code');
    }
    if (result.ok && (username || code)) {
      await clearFails(env, ip);
      // Count a login once per browser tab, not on every page refresh check
      const seenKey = `seen:${String(dev.sessionId ?? '')}:${username.toLowerCase()}`;
      if (!dev.sessionId || !(await getKey(env.DB, seenKey))) {
        await audit(env, req, dev, result.role === 'admin' ? 'login_admin' : 'login', result.username ?? username, result.role ?? '', result.role === 'admin' ? 'Owner admin signed in' : 'Signed in');
        if (dev.sessionId) await putKey(env.DB, seenKey, 1);
      }
    }
    for (const e of newRuleEntries(cfg, updatedConfig)) {
      if (e.event === 'concurrent' || e.event === 'kicked') await audit(env, req, dev, e.event, e.username, e.role, e.event === 'concurrent' ? 'Used on 2+ devices at the same time' : 'Signed out by single-device rule');
    }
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
    const dev = deviceFrom(body, req);
    for (const e of newRuleEntries(cfg, updatedConfig)) {
      if (e.event === 'concurrent' || e.event === 'kicked') await audit(env, req, dev, e.event, e.username, e.role, e.event === 'concurrent' ? 'Used on 2+ devices at the same time' : 'Signed out by single-device rule');
    }
    if (result.revoked) await audit(env, req, dev, 'revoked', String(body.username ?? ''), 'guest', 'Session ended: access switched off or removed');
    return json(result);
  }

  if (path === '/api/access/audit') {
    if (await tooManyFails(env, ip)) return json({ ok: false, error: 'Too many wrong attempts. Try again in 15 minutes.' }, 429);
    const cfg = await loadConfig(env);
    try {
      applyAdminActionPure(cfg, String(body.adminUser ?? ''), String(body.adminCode ?? ''), 'get', {});
    } catch {
      await noteFail(env, ip);
      await audit(env, req, deviceFrom(body, req), 'admin_denied', String(body.adminUser ?? ''), '', 'Wrong admin login (activity log)');
      return json({ ok: false, error: 'Unauthorized admin credentials.' }, 401);
    }
    return json({ ok: true, ...(await auditQuery(env, body)) });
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
      if (action !== 'get') {
        await saveConfig(env, updated);
        const payload = (body.payload as Record<string, unknown>) ?? {};
        const { target, detail } = describeAdminAction(action, payload, cfg, updated);
        await audit(env, req, deviceFrom(body, req), 'admin_change', target || cfg.adminUser, target ? 'guest' : 'admin', detail);
      }
      const live = (await getKey<Record<string, LiveDeviceEntry[]>>(env.DB, 'live')) ?? {};
      return json({ ok: true, config: forClient(updated, live) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Admin update failed';
      if (/unauthorized/i.test(msg)) {
        await noteFail(env, ip);
        await audit(env, req, deviceFrom(body, req), 'admin_denied', String(body.adminUser ?? ''), '', `Wrong admin login (${action})`);
        return json({ ok: false, error: msg }, 401);
      }
      return json({ ok: false, error: msg }, 400);
    }
  }

  return json({ ok: false, error: 'Not found.' }, 404);
}
