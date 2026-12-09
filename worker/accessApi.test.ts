import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from './index';
import { computeFlags, type D1Like, type Env } from './accessApi';

/** Real in-memory SQLite (node:sqlite) wrapped in the D1 calls the API uses */
function fakeDb(): D1Like & { rows: Map<string, string>; db: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  const api = {
    db,
    get rows() {
      const m = new Map<string, string>();
      try {
        for (const r of db.prepare('SELECT k, v FROM kv').all() as { k: string; v: string }[]) m.set(r.k, r.v);
      } catch {
        /* table not created yet */
      }
      return m;
    },
    prepare(sql: string) {
      return {
        bind(...v: unknown[]) {
          const args = v as (string | number | null)[];
          return {
            async first<T>() {
              return (db.prepare(sql).get(...args) as T) ?? null;
            },
            async run() {
              db.prepare(sql).run(...args);
              return {};
            },
            async all<T>() {
              return { results: db.prepare(sql).all(...args) as T[] };
            },
          };
        },
      };
    },
  };
  return api as unknown as D1Like & { rows: Map<string, string>; db: DatabaseSync };
}

let env: Env & { DB: ReturnType<typeof fakeDb> };
const call = (path: string, body: unknown, ip = '1.1.1.1') =>
  worker.fetch(
    new Request(`https://kilife.test${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify(body),
    }),
    env
  );
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, any> });

beforeEach(() => {
  env = { DB: fakeDb(), ASSETS: { fetch: async () => new Response('<html>app</html>') }, ADMIN_USER: 'razor', ADMIN_CODE: 'Secret-123' };
});

describe('Cloudflare login & admin API', () => {
  it('serves the app for normal pages with safety headers', async () => {
    const r = await worker.fetch(new Request('https://kilife.test/'), env);
    expect(await r.text()).toContain('app');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
  });

  it('refuses everyone when the admin secret is not set', async () => {
    env.ADMIN_CODE = undefined;
    const { status } = await read(await call('/api/access/verify', { username: 'razor', code: 'x' }));
    expect(status).toBe(503);
  });

  it('refuses a weak admin code', async () => {
    env.ADMIN_CODE = 'abc';
    const { status } = await read(await call('/api/access/verify', { username: 'razor', code: 'abc' }));
    expect(status).toBe(503);
  });

  it('starts with no users: no demo back door', async () => {
    const { body } = await read(await call('/api/access/verify', { username: 'guest', code: 'demo-guest' }));
    expect(body.ok).toBe(false);
  });

  it('logs the admin in and never sends the admin code back', async () => {
    const { body } = await read(await call('/api/access/verify', { username: 'razor', code: 'Secret-123', deviceId: 'd1' }));
    expect(body.ok).toBe(true);
    expect(body.role).toBe('admin');
    expect(JSON.stringify(body)).not.toContain('Secret-123');
    expect(env.DB.rows.get('config') ?? '').not.toContain('Secret-123');
  });

  it('lets only the admin add a user, who can then log in as a guest without admin data', async () => {
    const bad = await read(await call('/api/access/admin', { adminUser: 'razor', adminCode: 'wrong', action: 'addUser', payload: { username: 'eng1', code: 'Eng-777' } }));
    expect(bad.status).toBe(401);
    const ok = await read(await call('/api/access/admin', { adminUser: 'razor', adminCode: 'Secret-123', action: 'addUser', payload: { username: 'eng1', name: 'Engineer 1', code: 'Eng-777' } }));
    expect(ok.body.ok).toBe(true);
    expect(ok.body.config.users.some((u: { username: string }) => u.username === 'eng1')).toBe(true);
    expect(JSON.stringify(ok.body)).not.toContain('Secret-123');
    const guest = await read(await call('/api/access/verify', { username: 'eng1', code: 'Eng-777' }));
    expect(guest.body.ok).toBe(true);
    expect(guest.body.role).toBe('guest');
    expect(guest.body.adminData).toBeNull();
  });

  it('switching a user off blocks their login', async () => {
    await call('/api/access/admin', { adminUser: 'razor', adminCode: 'Secret-123', action: 'addUser', payload: { username: 'eng1', code: 'Eng-777' } });
    await call('/api/access/admin', { adminUser: 'razor', adminCode: 'Secret-123', action: 'toggleUser', payload: { username: 'eng1' } });
    const { body } = await read(await call('/api/access/verify', { username: 'eng1', code: 'Eng-777' }));
    expect(body.ok).toBe(false);
  });

  it('locks an address out after 10 wrong attempts', async () => {
    for (let i = 0; i < 10; i++) await call('/api/access/verify', { username: 'razor', code: `bad${i}` }, '9.9.9.9');
    const locked = await read(await call('/api/access/verify', { username: 'razor', code: 'Secret-123' }, '9.9.9.9'));
    expect(locked.status).toBe(429);
    const other = await read(await call('/api/access/verify', { username: 'razor', code: 'Secret-123' }, '8.8.8.8'));
    expect(other.body.ok).toBe(true);
  });

  it('blocks changing the admin login from the app', async () => {
    const { status, body } = await read(await call('/api/access/admin', { adminUser: 'razor', adminCode: 'Secret-123', action: 'setAdminCreds', payload: { user: 'x', code: 'y' } }));
    expect(status).toBe(400);
    expect(body.error).toMatch(/Cloudflare secret/);
  });

  it('records a heartbeat for a signed-in user', async () => {
    await call('/api/access/admin', { adminUser: 'razor', adminCode: 'Secret-123', action: 'addUser', payload: { username: 'eng1', code: 'Eng-777' } });
    const { body } = await read(await call('/api/access/ping', { username: 'eng1', code: 'Eng-777', deviceId: 'dev-a', sessionId: 's1' }));
    expect(body.ok).toBe(true);
    expect(env.DB.rows.has('live')).toBe(true);
  });

  it('keeps a permanent audit log the admin can filter, and nobody else can read', async () => {
    const A = { adminUser: 'razor', adminCode: 'Secret-123' };
    await call('/api/access/verify', { username: 'razor', code: 'Secret-123', sessionId: 's-admin', location: 'Manila, PH', deviceLabel: 'Chrome · Windows' });
    await call('/api/access/verify', { username: 'razor', code: 'Secret-123', sessionId: 's-admin' }); // same tab refresh: not counted twice
    await call('/api/access/admin', { ...A, action: 'addUser', payload: { username: 'eng1', name: 'Engr. One', code: 'Eng-777' } });
    await call('/api/access/admin', { ...A, action: 'toggleUser', payload: { username: 'eng1' } });
    await call('/api/access/verify', { username: 'eng1', code: 'nope' }, '5.5.5.5');
    await call('/api/access/admin', { adminUser: 'razor', adminCode: 'guess', action: 'get' }, '6.6.6.6');

    const denied = await read(await call('/api/access/audit', { adminUser: 'razor', adminCode: 'bad' }, '7.7.7.7'));
    expect(denied.status).toBe(401);

    const all = await read(await call('/api/access/audit', { ...A, limit: 50 }));
    const events = all.body.rows.map((r: { event: string }) => r.event);
    expect(events.filter((e: string) => e === 'login_admin')).toHaveLength(1);
    expect(events).toEqual(expect.arrayContaining(['admin_change', 'denied', 'admin_denied']));
    const toggled = all.body.rows.find((r: { detail: string }) => /Switched user on\/off → off/.test(r.detail));
    expect(toggled.username).toBe('eng1');
    expect(all.body.rows.find((r: { event: string }) => r.event === 'login_admin').location).toBe('Manila, PH');
    expect(all.body.summary.loginsToday).toBe(1);
    expect(all.body.summary.failedToday).toBe(3); // wrong guest code, wrong admin code, wrong admin code on the log itself

    const failed = await read(await call('/api/access/audit', { ...A, filters: { event: 'failed' } }));
    expect(failed.body.rows.every((r: { event: string }) => ['denied', 'admin_denied', 'locked_out'].includes(r.event))).toBe(true);
    const search = await read(await call('/api/access/audit', { ...A, filters: { q: 'engr' } }));
    expect(search.body.rows.length).toBeGreaterThan(0);
    const paged = await read(await call('/api/access/audit', { ...A, limit: 2 }));
    expect(paged.body.rows).toHaveLength(2);
    expect(paged.body.hasMore).toBe(true);
    const next = await read(await call('/api/access/audit', { ...A, limit: 2, before: paged.body.rows[1].id }));
    expect(next.body.rows[0].id).toBeLessThan(paged.body.rows[1].id);
  });

  it('logs lockouts', async () => {
    for (let i = 0; i < 10; i++) await call('/api/access/verify', { username: 'x', code: `bad${i}` }, '9.9.9.9');
    await call('/api/access/verify', { username: 'x', code: 'again' }, '9.9.9.9');
    const r = await read(await call('/api/access/audit', { adminUser: 'razor', adminCode: 'Secret-123', filters: { event: 'failed' } }));
    expect(r.body.rows.some((x: { event: string; ip: string }) => x.event === 'locked_out' && x.ip === '9.9.9.9')).toBe(true);
  });

  it('flags accounts by places, countries and networks, and flags guessing IPs', async () => {
    // create tables via one call
    await call('/api/access/verify', { username: 'razor', code: 'Secret-123' });
    const now = Date.now();
    const ins = (event: string, user: string, ip: string, loc: string, agoH: number) =>
      env.DB.db.prepare('INSERT INTO audit_log (ts, event, username, role, detail, ip, location, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(now - agoH * 3600000, event, user, 'guest', '', ip, loc, '');
    // juan: Manila and Cebu on the same day → flag
    ins('login', 'juan', '10.0.0.1', 'Manila, PH', 2);
    ins('login', 'juan', '10.0.0.2', 'Cebu City, PH', 5);
    // maria: 6 IPs in 7 days, same city → watch only
    for (let i = 0; i < 6; i++) ins('login', 'maria', `20.0.0.${i}`, 'Quezon City, PH', 24 * i + 1);
    // pedro: PH and SG within 30 days → flag
    ins('login', 'pedro', '30.0.0.1', 'Makati, PH', 24 * 10);
    ins('login', 'pedro', '30.0.0.2', 'Singapore, SG', 24 * 3);
    // ana: one place, one IP → no flag
    ins('login', 'ana', '40.0.0.1', 'Pasig, PH', 1);
    ins('login', 'ana', '40.0.0.1', 'Pasig, PH', 3);
    // guesser IP tries several users
    for (const u of ['juan', 'maria', 'admin', 'test', 'juan']) ins('denied', u, '66.6.6.6', 'Somewhere, US', 1);
    // one person mistyping their own code a few times → not suspicious
    for (let i = 0; i < 4; i++) ins('denied', 'ana', '40.0.0.1', 'Pasig, PH', 1);

    const f = await computeFlags(env);
    const by = Object.fromEntries(f.users.map((u) => [u.username, u]));
    expect(by.juan.level).toBe('flag');
    expect(by.juan.reasons.join(' ')).toMatch(/2 places in 24 hours/);
    expect(by.maria.level).toBe('watch');
    expect(by.pedro.level).toBe('flag');
    expect(by.pedro.countries30d.sort()).toEqual(['PH', 'SG']);
    expect(by.ana).toBeUndefined();
    expect(f.ips.map((i) => i.ip)).toEqual(['66.6.6.6']);
    expect(f.ips[0].usernames.length).toBeGreaterThanOrEqual(2);

    const r = await read(await call('/api/access/audit', { adminUser: 'razor', adminCode: 'Secret-123' }));
    expect(r.body.summary.flaggedUsers).toBe(2);
    expect(r.body.summary.suspiciousIps).toBe(1);
    expect(r.body.flags.users[0].level).toBe('flag');
  });

  it('takes the location from Cloudflare, not from the browser', async () => {
    await call('/api/access/verify', { username: 'razor', code: 'Secret-123', location: 'Fake City, ZZ', sessionId: 'x1' });
    const r = await read(await call('/api/access/audit', { adminUser: 'razor', adminCode: 'Secret-123' }));
    // no Cloudflare data in tests → falls back; with cf-ipcountry it must win
    const req = new Request('https://kilife.test/api/access/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4', 'cf-ipcountry': 'PH' },
      body: JSON.stringify({ username: 'razor', code: 'Secret-123', location: 'Fake City, ZZ', sessionId: 'x2' }),
    });
    await worker.fetch(req, env);
    const r2 = await read(await call('/api/access/audit', { adminUser: 'razor', adminCode: 'Secret-123' }));
    expect(r.body.rows.length).toBeGreaterThan(0);
    expect(r2.body.rows.find((x: { ip: string }) => x.ip === '1.2.3.4').location).toBe('PH');
  });
});
