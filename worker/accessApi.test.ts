import { beforeEach, describe, expect, it } from 'vitest';
import worker from './index';
import type { D1Like, Env } from './accessApi';

/** In-memory stand-in for D1 that understands the 4 statements the API uses */
function fakeDb(): D1Like & { rows: Map<string, string> } {
  const rows = new Map<string, string>();
  return {
    rows,
    prepare(sql: string) {
      return {
        bind(...v: unknown[]) {
          return {
            async first<T>() {
              if (sql.startsWith('SELECT')) {
                const val = rows.get(String(v[0]));
                return (val === undefined ? null : ({ v: val } as T));
              }
              return null;
            },
            async run() {
              if (sql.startsWith('INSERT')) rows.set(String(v[0]), String(v[1]));
              if (sql.startsWith('DELETE')) rows.delete(String(v[0]));
              return {};
            },
          };
        },
      };
    },
  };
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
});
