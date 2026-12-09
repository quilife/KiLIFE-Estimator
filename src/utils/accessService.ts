/**
 * KiLIFE V2 — Dual-Runtime Access Control Service
 *
 * Automatically uses Google Apps Script server-side verification (`google.script.run`
 * backed by `PropertiesService`) when deployed as a GAS Web App, and falls back to
 * a browser `localStorage` preview adapter when running locally via `npm run dev`.
 */

export type AccessRole = 'admin' | 'guest';

export type AppModuleId =
  | 'calculators'
  | 'plans'
  | 'boq'
  | 'bom'
  | 'cutting'
  | 'nscp'
  | 'prices';

export const ALL_APP_MODULES: readonly AppModuleId[] = [
  'calculators',
  'plans',
  'boq',
  'bom',
  'cutting',
  'nscp',
  'prices',
] as const;

export const APP_MODULE_META: Record<
  AppModuleId,
  { label: string; shortLabel: string; description: string }
> = {
  calculators: {
    label: 'Calculators',
    shortLabel: 'Calc',
    description: 'CSA & DPWH quantity takeoff calculators',
  },
  plans: {
    label: 'Plans',
    shortLabel: 'Plans',
    description: 'PDF / image blueprint scaling & tracing',
  },
  boq: {
    label: 'Project BOQ',
    shortLabel: 'BOQ',
    description: 'Bill of Quantities, markups & exports',
  },
  bom: {
    label: 'Material BOM',
    shortLabel: 'BOM',
    description: 'Consolidated hardware material order list',
  },
  cutting: {
    label: 'Cutting List',
    shortLabel: 'Cutting',
    description: '1D rebar cutting plan & waste optimizer',
  },
  nscp: {
    label: 'NSCP Check',
    shortLabel: 'NSCP',
    description: 'NSCP 2015 detailing & seismic compliance',
  },
  prices: {
    label: 'Price Book',
    shortLabel: 'Prices',
    description: 'PH unit rates & custom price items',
  },
};

export interface AccessPreset {
  id: string;
  label: string;
  modules: AppModuleId[];
}

export const ACCESS_PRESETS: readonly AccessPreset[] = [
  { id: 'full', label: 'Full Access', modules: [...ALL_APP_MODULES] },
  { id: 'plans_only', label: 'Plans Only', modules: ['plans'] },
  { id: 'calc_only', label: 'Calculators Only', modules: ['calculators'] },
  { id: 'calc_boq_bom', label: 'Calc + BOQ + BOM', modules: ['calculators', 'boq', 'bom'] },
  {
    id: 'no_plans',
    label: 'All Except Plans',
    modules: ['calculators', 'boq', 'bom', 'cutting', 'nscp', 'prices'],
  },
  { id: 'plans_boq', label: 'Plans + BOQ', modules: ['plans', 'boq'] },
] as const;

export function normalizeAllowedModules(
  raw: unknown,
  role: AccessRole = 'guest'
): AppModuleId[] {
  if (role === 'admin') return [...ALL_APP_MODULES];
  // Legacy guest records without allowedModules keep full access by default
  if (raw == null || !Array.isArray(raw)) return [...ALL_APP_MODULES];
  const set = new Set<string>(raw.map((x) => String(x)));
  const clean = ALL_APP_MODULES.filter((m) => set.has(m));
  return clean.length > 0 ? clean : ['calculators'];
}

export function isFullModuleAccess(modules?: readonly AppModuleId[] | null): boolean {
  if (!modules) return true;
  return ALL_APP_MODULES.every((m) => modules.includes(m));
}

export interface UserDeviceRecord {
  id: string;
  label: string;
  location?: string;
  firstSeen: string;
  lastSeen: string;
  logins: number;
}

export interface LiveDeviceEntry {
  deviceId: string;
  label: string;
  location?: string;
  seenAt: string;
  seenMs?: number;
}

export interface ClientDeviceInfo {
  deviceId: string;
  deviceLabel: string;
  sessionId: string;
  location?: string;
}

export interface AccessUserRecord {
  username: string;
  name: string;
  email?: string;
  code: string;
  active: boolean;
  createdAt: string;
  lastSeen: string;
  lastEmailedAt?: string;
  /** Modules this guest can access. Undefined/null = full access (backward compatible). */
  allowedModules?: AppModuleId[];
  /** Distinct browsers/devices observed signing in under this guest account (newest first) */
  devices?: UserDeviceRecord[];
  /** Count of simultaneous multi-device overlaps detected by heartbeat */
  concurrentAlerts?: number;
  /** Timestamp of the most recent simultaneous multi-device overlap */
  lastConcurrentAt?: string;
  /** Optional strict enforcement: when true, a newer login automatically locks older devices */
  singleSession?: boolean;
  /** Most recent active device ID (used when singleSession is true so 2 tabs on the same PC stay allowed) */
  activeDeviceId?: string;
  /** Most recent active tab/login session ID (legacy fallback when activeDeviceId is absent) */
  activeSessionId?: string;
}

export interface AuditEntry {
  ts: string;
  username: string;
  name: string;
  role: string;
  event: 'login' | 'denied' | 'emailed' | 'concurrent' | 'kicked';
  device?: string;
  location?: string;
}

export interface AccessConfig {
  adminUser: string;
  adminCode?: string;
  requireCode: boolean;
  users: AccessUserRecord[];
  /** Rolling login audit trail (newest first), maintained server-side in GAS */
  audit?: AuditEntry[];
  /** Live active devices per lowercase username (within the last ~3 minutes) */
  liveDevicesByUser?: Record<string, LiveDeviceEntry[]>;
  /** Tracks which .env seed initialized this config so updating .env syncs cleanly */
  envSeedSig?: string;
  /** Instant Gmail alert on simultaneous multi-device use or 3+ distinct devices */
  alertOnSharing?: boolean;
  /** Optional custom email to receive sharing alerts (defaults to owner's Google account) */
  alertEmail?: string;
  /** Effective Google account email running the GAS web app (informational) */
  ownerEmail?: string;
  /** Linked private Google Sheet ID for permanent activity & sharing-flag logging */
  logSheetId?: string;
  /** Direct URL to the linked private Google Sheet */
  logSheetUrl?: string;
  /** Indicates scale-proof per-user sharded storage is active */
  storageMode?: 'sharded' | 'local';
}

export interface PingSessionResult {
  ok: boolean;
  kicked?: boolean;
  revoked?: boolean;
  error?: string;
  liveCount?: number;
}

export function evaluateSharingRisk(
  user: AccessUserRecord,
  liveDevices: readonly LiveDeviceEntry[] = []
): {
  flagged: boolean;
  level: 'live_multi' | 'flagged' | 'watch' | 'ok';
  reason: string;
  liveCount: number;
  deviceCount: number;
} {
  const liveCount = liveDevices.length;
  const deviceCount = user.devices?.length ?? 0;
  const alerts = user.concurrentAlerts ?? 0;

  if (liveCount >= 2) {
    return {
      flagged: true,
      level: 'live_multi',
      reason: `Active on ${liveCount} devices right now`,
      liveCount,
      deviceCount,
    };
  }
  if (alerts > 0) {
    return {
      flagged: true,
      level: 'flagged',
      reason: `Used on 2+ devices simultaneously (${alerts}×${user.lastConcurrentAt ? `, last ${user.lastConcurrentAt}` : ''})`,
      liveCount,
      deviceCount,
    };
  }
  if (deviceCount >= 3) {
    return {
      flagged: true,
      level: 'flagged',
      reason: `Signed in from ${deviceCount} distinct devices`,
      liveCount,
      deviceCount,
    };
  }
  if (deviceCount === 2) {
    return {
      flagged: false,
      level: 'watch',
      reason: '2 devices recorded',
      liveCount,
      deviceCount,
    };
  }
  return {
    flagged: false,
    level: 'ok',
    reason: deviceCount === 1 ? '1 device recorded' : 'No devices yet',
    liveCount,
    deviceCount,
  };
}

export interface AccessSession {
  username: string;
  code: string;
  name: string;
  role: AccessRole;
  runtime: 'gas' | 'local' | 'cf';
  allowedModules: AppModuleId[];
}

export interface VerifyAccessResult {
  ok: boolean;
  error?: string;
  role?: AccessRole;
  name?: string;
  username?: string;
  requireCode?: boolean;
  allowedModules?: AppModuleId[];
  adminData?: AccessConfig | null;
}

export type AdminAccessAction =
  | 'get'
  | 'addUser'
  | 'toggleUser'
  | 'removeUser'
  | 'setUserModules'
  | 'sendUserEmail'
  | 'clearUserDevices'
  | 'setUserSingleSession'
  | 'setMonitoringSettings'
  | 'createLogSheet'
  | 'testMonitoringAlert'
  | 'setRequireCode'
  | 'setAdminCreds'
  | 'clearAudit';

export interface GasBootPayload {
  mode: 'gas';
  session: {
    username: string;
    code: string;
    name: string;
    role: AccessRole;
    allowedModules?: AppModuleId[] | null;
    sessionId?: string;
  };
  requireCode: boolean;
  adminData?: AccessConfig | null;
  webAppUrl?: string;
}

interface GasScriptRunRunner {
  withSuccessHandler: (cb: (res: unknown) => void) => GasScriptRunRunner;
  withFailureHandler: (cb: (err: unknown) => void) => GasScriptRunRunner;
  verifyAccessOnly?: (
    username: string,
    code: string,
    deviceId?: string,
    deviceLabel?: string,
    sessionId?: string,
    location?: string
  ) => void;
  pingSession?: (
    username: string,
    code: string,
    deviceId: string,
    deviceLabel: string,
    sessionId: string,
    location?: string
  ) => void;
  adminUpdateAccess?: (
    adminUser: string,
    adminCode: string,
    action: AdminAccessAction,
    payload: Record<string, unknown>
  ) => void;
}

declare global {
  interface Window {
    __KILIFE_V2_BOOT__?: GasBootPayload;
    google?: {
      script?: {
        run?: GasScriptRunRunner;
      };
    };
  }
}

export const ENV_ADMIN_USER =
  typeof __LOCAL_ADMIN_USER__ !== 'undefined' ? String(__LOCAL_ADMIN_USER__ || '').trim() : '';
export const ENV_ADMIN_CODE =
  typeof __LOCAL_ADMIN_CODE__ !== 'undefined' ? String(__LOCAL_ADMIN_CODE__ || '').trim() : '';

const LOCAL_CFG_KEY = 'kilife.v2.local.access.config.v1';
const LOCAL_LIVE_KEY = 'kilife.v2.local.live.devices.v1';
const DEVICE_ID_KEY = 'kilife.v2.device.id.v1';
const SESSION_USER_KEY = 'kilife.v2.access.user.v1';
const SESSION_CODE_KEY = 'kilife.v2.access.code.v1';
const SESSION_LOC_KEY = 'kilife.v2.device.loc.v1';
const LIVE_WINDOW_MS = 180_000;

let cachedTabSessionId = '';
let locationWarmStarted = false;

export function extractSpreadsheetId(rawInput: string): string {
  const s = String(rawInput || '').trim();
  if (!s) return '';
  const match = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
  if (match && match[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{15,}$/.test(s)) return s;
  return '';
}

export function getCachedClientLocation(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(SESSION_LOC_KEY) || '';
  } catch {
    return '';
  }
}

/**
 * Lightweight, non-blocking approximate city + ISP lookup (cached per browser session).
 * Strictly times out after 1.2s and fails silently if offline or blocked.
 */
export function warmClientLocation(): void {
  if (locationWarmStarted || typeof window === 'undefined' || typeof fetch !== 'function') return;
  locationWarmStarted = true;
  if (getCachedClientLocation()) return;
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 1200) : 0;
    void fetch('https://ipwho.is/', {
      method: 'GET',
      signal: controller?.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            success?: boolean;
            city?: string;
            region?: string;
            country_code?: string;
            connection?: { isp?: string; org?: string };
          } | null
        ) => {
          if (!data || data.success === false) return;
          const place = [data.city, data.country_code].filter(Boolean).join(', ');
          const rawIsp = String(data.connection?.isp || data.connection?.org || '').trim();
          const shortIsp = rawIsp
            .replace(/\s+(Inc\.?|Corp\.?|Corporation|Ltd\.?|Co\.?)$/i, '')
            .slice(0, 28);
          const tag = [place, shortIsp].filter(Boolean).join(' · ').slice(0, 72);
          if (tag) {
            try {
              window.sessionStorage.setItem(SESSION_LOC_KEY, tag);
            } catch {
              // ignore
            }
          }
        }
      )
      .catch(() => {
        // fail silently if offline/blocked
      })
      .finally(() => {
        if (timer) window.clearTimeout(timer);
      });
  } catch {
    // ignore
  }
}

function randomToken(prefix: string, len = 10): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(len);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length];
  } else {
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}_${out}`;
}

export function getClientDeviceInfo(): ClientDeviceInfo {
  let deviceId = '';
  let deviceLabel = 'Unknown Browser';

  if (typeof window !== 'undefined') {
    try {
      deviceId = localStorage.getItem(DEVICE_ID_KEY) || '';
      if (!deviceId) {
        deviceId = randomToken('dev', 10);
        localStorage.setItem(DEVICE_ID_KEY, deviceId);
      }
    } catch {
      deviceId = randomToken('dev', 10);
    }

    const ua = String(navigator.userAgent || '');
    const os = /Windows/i.test(ua)
      ? 'Windows'
      : /iPhone|iPad|iPod/i.test(ua)
        ? 'iOS'
        : /Android/i.test(ua)
          ? 'Android'
          : /Mac OS X|Macintosh/i.test(ua)
            ? 'macOS'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Other OS';
    const browser = /Edg\//i.test(ua)
      ? 'Edge'
      : /OPR\//i.test(ua)
        ? 'Opera'
        : /Chrome\//i.test(ua)
          ? 'Chrome'
          : /Firefox\//i.test(ua)
            ? 'Firefox'
            : /Safari\//i.test(ua)
              ? 'Safari'
              : 'Browser';
    const sw = typeof screen !== 'undefined' ? screen.width : 0;
    const sh = typeof screen !== 'undefined' ? screen.height : 0;
    deviceLabel = sw > 0 && sh > 0 ? `${os} · ${browser} · ${sw}×${sh}` : `${os} · ${browser}`;

    if (!cachedTabSessionId) {
      cachedTabSessionId = window.__KILIFE_V2_BOOT__?.session?.sessionId || randomToken('ses', 10);
    }
    warmClientLocation();
  } else {
    deviceId = 'dev_server';
    if (!cachedTabSessionId) cachedTabSessionId = 'ses_server';
  }

  return {
    deviceId,
    deviceLabel,
    sessionId: cachedTabSessionId,
    location: getCachedClientLocation() || undefined,
  };
}

function buildLocalEnvSeedSig(user: string, code: string): string {
  if (!user || !code) return '';
  // Store only a non-reversible fingerprint for local dev change detection (never plaintext code)
  const raw = `kilife-local-sig::${user.toLowerCase()}::${code.length}::${code}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function isGasRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.google?.script?.run)
  );
}

/** True in the Cloudflare build: login & admin are verified by the Worker API (/api/access/*) */
export function isCfRuntime(): boolean {
  return typeof __CF_BUILD__ !== 'undefined' && Boolean(__CF_BUILD__) && !isGasRuntime();
}

export function currentRuntime(): AccessSession['runtime'] {
  return isGasRuntime() ? 'gas' : isCfRuntime() ? 'cf' : 'local';
}

async function cfPost<T>(path: string, body: Record<string, unknown>): Promise<T & { ok?: boolean; error?: string }> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
    if (!res.ok && data.ok === undefined) return { ...data, ok: false, error: `Server error (${res.status})` };
    return data;
  } catch {
    return { ok: false, error: 'Cannot reach the server. Check your internet connection.' } as T & { ok: boolean; error: string };
  }
}

export function getGasBootPayload(): GasBootPayload | null {
  if (typeof window === 'undefined') return null;
  const boot = window.__KILIFE_V2_BOOT__;
  if (boot && boot.mode === 'gas' && boot.session) return boot;
  return null;
}

function nowManilaStamp(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function createDefaultAccessConfig(
  adminUser = ENV_ADMIN_USER,
  adminCode = ENV_ADMIN_CODE
): AccessConfig {
  return {
    adminUser: String(adminUser || '').trim(),
    adminCode: String(adminCode || '').trim(),
    requireCode: true,
    envSeedSig: buildLocalEnvSeedSig(adminUser, adminCode),
    users: [
      {
        username: 'guest',
        code: 'demo-guest',
        name: 'Guest / Client Demo',
        active: true,
        createdAt: '2026-12-02',
        lastSeen: '',
      },
    ],
  };
}

export function loadLocalAccessConfig(): AccessConfig {
  const currentEnvSig = buildLocalEnvSeedSig(ENV_ADMIN_USER, ENV_ADMIN_CODE);
  try {
    const raw = localStorage.getItem(LOCAL_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AccessConfig>;
      if (parsed && typeof parsed === 'object') {
        const cfg: AccessConfig = {
          adminUser: String(parsed.adminUser || '').trim(),
          adminCode: String(parsed.adminCode || '').trim(),
          requireCode: parsed.requireCode !== false,
          envSeedSig: typeof parsed.envSeedSig === 'string' ? parsed.envSeedSig : '',
          audit: Array.isArray(parsed.audit) ? parsed.audit : [],
          users: Array.isArray(parsed.users)
            ? parsed.users.map((u) => ({
                username: String(u.username || '').trim(),
                name: String(u.name || u.username || '').trim(),
                ...(u.email ? { email: String(u.email).trim() } : {}),
                code: String(u.code || '').trim(),
                active: u.active !== false,
                createdAt: String(u.createdAt || ''),
                lastSeen: String(u.lastSeen || ''),
                ...(u.lastEmailedAt ? { lastEmailedAt: String(u.lastEmailedAt) } : {}),
                ...(Array.isArray(u.allowedModules)
                  ? { allowedModules: normalizeAllowedModules(u.allowedModules, 'guest') }
                  : {}),
                ...(Array.isArray(u.devices) ? { devices: u.devices } : {}),
                ...(typeof u.concurrentAlerts === 'number'
                  ? { concurrentAlerts: u.concurrentAlerts }
                  : {}),
                ...(u.lastConcurrentAt ? { lastConcurrentAt: String(u.lastConcurrentAt) } : {}),
                ...(u.singleSession ? { singleSession: true } : {}),
                ...(u.activeSessionId ? { activeSessionId: String(u.activeSessionId) } : {}),
              }))
            : [],
        };

        // Sync from .env whenever .env admin credentials are set and changed
        if (currentEnvSig && cfg.envSeedSig !== currentEnvSig) {
          cfg.adminUser = ENV_ADMIN_USER;
          cfg.adminCode = ENV_ADMIN_CODE;
          cfg.envSeedSig = currentEnvSig;
          saveLocalAccessConfig(cfg);
        } else if (!currentEnvSig && (!cfg.adminUser || !cfg.adminCode)) {
          return createDefaultAccessConfig('', '');
        }
        return cfg;
      }
    }
  } catch {
    // fallback to default
  }
  const def = createDefaultAccessConfig(ENV_ADMIN_USER, ENV_ADMIN_CODE);
  saveLocalAccessConfig(def);
  return def;
}

export function saveLocalAccessConfig(cfg: AccessConfig): void {
  try {
    localStorage.setItem(LOCAL_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

function recordDeviceOnUser(
  user: AccessUserRecord,
  device?: Partial<ClientDeviceInfo>
): void {
  const devId = String(device?.deviceId || '').trim();
  if (!devId) return;
  const label = String(device?.deviceLabel || 'Unknown Browser').trim().slice(0, 80);
  const loc = String(device?.location || '').trim().slice(0, 72);
  const stamp = nowManilaStamp();
  const list = Array.isArray(user.devices) ? user.devices.slice() : [];
  const idx = list.findIndex((d) => d.id === devId);
  if (idx >= 0) {
    const existing = list[idx];
    existing.label = label || existing.label;
    if (loc) existing.location = loc;
    existing.lastSeen = stamp;
    existing.logins = (existing.logins || 0) + 1;
    list.splice(idx, 1);
    list.unshift(existing);
  } else {
    list.unshift({
      id: devId,
      label,
      ...(loc ? { location: loc } : {}),
      firstSeen: stamp,
      lastSeen: stamp,
      logins: 1,
    });
  }
  if (list.length > 12) list.length = 12;
  user.devices = list;
  user.activeDeviceId = devId;
  if (device?.sessionId) {
    user.activeSessionId = String(device.sessionId);
  }
}

export function verifyCredentialsPure(
  username: string,
  code: string,
  cfg: AccessConfig,
  device?: Partial<ClientDeviceInfo>
): { result: VerifyAccessResult; updatedConfig: AccessConfig | null } {
  const cleanUser = String(username || '').trim();
  const cleanCode = String(code || '').trim();

  const hasAdminCreds = Boolean(cfg.adminUser && cfg.adminCode);

  if (!cfg.requireCode) {
    if (
      hasAdminCreds &&
      cleanUser.toLowerCase() === cfg.adminUser.toLowerCase() &&
      cleanCode === cfg.adminCode
    ) {
      return {
        result: {
          ok: true,
          role: 'admin',
          name: `${cfg.adminUser} (Admin)`,
          username: cfg.adminUser,
          requireCode: false,
          allowedModules: [...ALL_APP_MODULES],
          adminData: structuredClone(cfg),
        },
        updatedConfig: null,
      };
    }
    return {
      result: {
        ok: true,
        role: 'guest',
        name: cleanUser || 'Visitor',
        username: cleanUser || 'visitor',
        requireCode: false,
        allowedModules: [...ALL_APP_MODULES],
        adminData: null,
      },
      updatedConfig: null,
    };
  }

  if (!cleanUser || !cleanCode) {
    return {
      result: {
        ok: false,
        error: 'Please enter both your User and Access Code.',
        requireCode: true,
      },
      updatedConfig: null,
    };
  }

  if (
    hasAdminCreds &&
    cleanUser.toLowerCase() === cfg.adminUser.toLowerCase() &&
    cleanCode === cfg.adminCode
  ) {
    const adminCfg = structuredClone(cfg);
    appendLocalAudit(
      adminCfg,
      { username: cfg.adminUser, name: `${cfg.adminUser} (Admin)`, role: 'admin' },
      cleanUser
    );
    return {
      result: {
        ok: true,
        role: 'admin',
        name: `${cfg.adminUser} (Admin)`,
        username: cfg.adminUser,
        requireCode: true,
        allowedModules: [...ALL_APP_MODULES],
        adminData: structuredClone(adminCfg),
      },
      updatedConfig: adminCfg,
    };
  }

  const idx = (cfg.users || []).findIndex(
    (u) =>
      u.username.toLowerCase() === cleanUser.toLowerCase() ||
      u.name.toLowerCase() === cleanUser.toLowerCase()
  );
  if (idx === -1) {
    return {
      result: { ok: false, error: 'Invalid User or Access Code.', requireCode: true },
      updatedConfig: null,
    };
  }

  const target = cfg.users[idx];
  if (target.code !== cleanCode) {
    return {
      result: { ok: false, error: 'Invalid User or Access Code.', requireCode: true },
      updatedConfig: null,
    };
  }

  if (!target.active) {
    return {
      result: {
        ok: false,
        error: 'Your access has been revoked by the owner.',
        requireCode: true,
      },
      updatedConfig: null,
    };
  }

  const nextCfg = structuredClone(cfg);
  nextCfg.users[idx].lastSeen = nowManilaStamp();
  recordDeviceOnUser(nextCfg.users[idx], device);
  appendLocalAudit(
    nextCfg,
    { username: target.username, name: target.name || target.username, role: 'guest' },
    cleanUser,
    'login',
    device?.deviceLabel,
    device?.location
  );
  return {
    result: {
      ok: true,
      role: 'guest',
      name: target.name || target.username,
      username: target.username,
      requireCode: true,
      allowedModules: normalizeAllowedModules(target.allowedModules, 'guest'),
      adminData: null,
    },
    updatedConfig: nextCfg,
  };
}

function appendLocalAudit(
  cfg: AccessConfig,
  res: { username?: string; name?: string; role?: AccessRole },
  typedUser: string,
  event: 'login' | 'denied' | 'emailed' | 'concurrent' | 'kicked' = 'login',
  device?: string,
  location?: string
): void {
  const u = String(typedUser || '').trim();
  if (event === 'denied' && !u) return;
  const entry: AuditEntry = {
    ts: nowManilaStamp(),
    username: event === 'denied' ? u : res.username || u,
    name: event === 'denied' ? '' : res.name || res.username || u,
    role: event === 'denied' ? '' : res.role || 'guest',
    event,
    ...(device ? { device: String(device).slice(0, 80) } : {}),
    ...(location ? { location: String(location).slice(0, 72) } : {}),
  };
  const log = Array.isArray(cfg.audit) ? cfg.audit.slice() : [];
  log.unshift(entry);
  if (log.length > 300) log.length = 300;
  cfg.audit = log;
}

/**
 * Pure session heartbeat evaluator used by local preview & unit tests (mirrors GAS pingSession).
 * Detects revoked accounts, single-session kicks, and simultaneous multi-device usage.
 */
export function recordSessionPingPure(
  cfg: AccessConfig,
  liveMap: Record<string, LiveDeviceEntry[]>,
  username: string,
  code: string,
  device: ClientDeviceInfo,
  nowMs = Date.now()
): {
  result: PingSessionResult;
  updatedConfig: AccessConfig | null;
  updatedLiveMap: Record<string, LiveDeviceEntry[]>;
} {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  const nextLive: Record<string, LiveDeviceEntry[]> = structuredClone(liveMap || {});

  const idx = (cfg.users || []).findIndex((u) => u.username.toLowerCase() === cleanUser);
  if (idx === -1) {
    return {
      result: { ok: false, revoked: true, error: 'Your access was removed by the owner.' },
      updatedConfig: null,
      updatedLiveMap: nextLive,
    };
  }
  const user = cfg.users[idx];
  if (user.code !== cleanCode || !user.active) {
    return {
      result: { ok: false, revoked: true, error: 'Your access has been revoked by the owner.' },
      updatedConfig: null,
      updatedLiveMap: nextLive,
    };
  }

  // Prune expired live entries (> LIVE_WINDOW_MS) and upsert current device
  const key = user.username.toLowerCase();
  const existingLive = (nextLive[key] || []).filter(
    (e) => typeof e.seenMs === 'number' && nowMs - e.seenMs <= LIVE_WINDOW_MS
  );
  const stamp = nowManilaStamp();
  const devIdx = existingLive.findIndex((e) => e.deviceId === device.deviceId);
  const entry: LiveDeviceEntry = {
    deviceId: device.deviceId,
    label: device.deviceLabel,
    ...(device.location ? { location: device.location } : {}),
    seenAt: stamp,
    seenMs: nowMs,
  };
  if (devIdx >= 0) existingLive[devIdx] = entry;
  else existingLive.unshift(entry);
  nextLive[key] = existingLive;

  const singleDeviceMismatch =
    user.activeDeviceId && device.deviceId
      ? user.activeDeviceId !== device.deviceId
      : Boolean(
          user.activeSessionId &&
            device.sessionId &&
            user.activeSessionId !== device.sessionId
        );

  if (user.singleSession && singleDeviceMismatch) {
    return {
      result: {
        ok: false,
        kicked: true,
        error: 'This account was opened on another device. Only 1 active session is allowed.',
        liveCount: existingLive.length,
      },
      updatedConfig: null,
      updatedLiveMap: nextLive,
    };
  }

  let nextCfg: AccessConfig | null = null;
  if (existingLive.length >= 2) {
    nextCfg = structuredClone(cfg);
    const uNext = nextCfg.users[idx];
    uNext.concurrentAlerts = (uNext.concurrentAlerts || 0) + 1;
    uNext.lastConcurrentAt = stamp;
    appendLocalAudit(
      nextCfg,
      {
        username: uNext.username,
        name: `${uNext.name || uNext.username} (${existingLive.length} devices live)`,
        role: 'guest',
      },
      uNext.username,
      'concurrent',
      existingLive.map((d) => d.label).join(' + ')
    );
  }

  return {
    result: { ok: true, liveCount: existingLive.length },
    updatedConfig: nextCfg,
    updatedLiveMap: nextLive,
  };
}

export function applyAdminActionPure(
  cfg: AccessConfig,
  adminUser: string,
  adminCode: string,
  action: AdminAccessAction,
  payload: Record<string, unknown> = {}
): AccessConfig {
  if (
    !cfg.adminUser ||
    !cfg.adminCode ||
    String(adminUser || '').trim().toLowerCase() !== cfg.adminUser.toLowerCase() ||
    String(adminCode || '').trim() !== cfg.adminCode
  ) {
    throw new Error('Unauthorized admin credentials.');
  }

  const next = structuredClone(cfg);

  if (action === 'get') {
    return next;
  }

  if (action === 'addUser') {
    const username = String(payload.username ?? '')
      .trim()
      .replace(/\s+/g, '');
    const name = String(payload.name ?? '').trim() || username;
    const email = String(payload.email ?? '').trim();
    const code = String(payload.code ?? '').trim();
    if (!username || !code) {
      throw new Error('User and Access Code are both required.');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Please enter a valid email address.');
    }
    if (username.toLowerCase() === next.adminUser.toLowerCase()) {
      throw new Error('Cannot use the admin username for a guest.');
    }
    const existing = next.users.find(
      (u) => u.username.toLowerCase() === username.toLowerCase()
    );
    const hasExplicitModules = Array.isArray(payload.allowedModules);
    const parsedModules = hasExplicitModules
      ? normalizeAllowedModules(payload.allowedModules, 'guest')
      : undefined;
    if (existing) {
      existing.name = name;
      existing.code = code;
      existing.active = true;
      if (email) existing.email = email;
      if (parsedModules) {
        existing.allowedModules = parsedModules;
      }
    } else {
      next.users.unshift({
        username,
        name,
        ...(email ? { email } : {}),
        code,
        active: true,
        createdAt: nowManilaStamp(),
        lastSeen: '',
        allowedModules: parsedModules ?? [...ALL_APP_MODULES],
      });
    }
  } else if (action === 'sendUserEmail') {
    const target = String(payload.username ?? '').trim().toLowerCase();
    const toEmail = String(payload.email ?? '').trim();
    const u = next.users.find((x) => x.username.toLowerCase() === target);
    if (!u) {
      throw new Error('User not found.');
    }
    if (!u.active) {
      throw new Error('Unblock this user before sending credentials.');
    }
    const resolvedEmail = toEmail || u.email || '';
    if (!resolvedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
      throw new Error('Please enter a valid recipient email address.');
    }
    u.email = resolvedEmail;
    u.lastEmailedAt = nowManilaStamp();
    appendLocalAudit(
      next,
      { username: u.username, name: `${u.name || u.username} → ${resolvedEmail}`, role: 'guest' },
      u.username,
      'emailed'
    );
  } else if (action === 'setUserModules') {
    const target = String(payload.username ?? '').trim().toLowerCase();
    const u = next.users.find((x) => x.username.toLowerCase() === target);
    if (!u) {
      throw new Error('User not found.');
    }
    u.allowedModules = normalizeAllowedModules(payload.allowedModules, 'guest');
  } else if (action === 'clearUserDevices') {
    const target = String(payload.username ?? '').trim().toLowerCase();
    const u = next.users.find((x) => x.username.toLowerCase() === target);
    if (!u) {
      throw new Error('User not found.');
    }
    u.devices = [];
    u.concurrentAlerts = 0;
    delete u.lastConcurrentAt;
    delete u.activeDeviceId;
    delete u.activeSessionId;
  } else if (action === 'setUserSingleSession') {
    const target = String(payload.username ?? '').trim().toLowerCase();
    const u = next.users.find((x) => x.username.toLowerCase() === target);
    if (!u) {
      throw new Error('User not found.');
    }
    u.singleSession = Boolean(payload.singleSession);
  } else if (action === 'setMonitoringSettings') {
    if ('alertOnSharing' in payload) {
      next.alertOnSharing = Boolean(payload.alertOnSharing);
    }
    if ('alertEmail' in payload) {
      const em = String(payload.alertEmail ?? '').trim();
      if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        throw new Error('Please enter a valid alert email address.');
      }
      next.alertEmail = em;
    }
    if ('logSheetId' in payload) {
      const rawSheet = String(payload.logSheetId ?? '').trim();
      if (!rawSheet) {
        delete next.logSheetId;
        delete next.logSheetUrl;
      } else {
        const extracted = extractSpreadsheetId(rawSheet);
        if (!extracted) {
          throw new Error('Paste a valid Google Sheets URL or Spreadsheet ID.');
        }
        next.logSheetId = extracted;
        next.logSheetUrl = `https://docs.google.com/spreadsheets/d/${extracted}/edit`;
      }
    }
  } else if (action === 'createLogSheet') {
    throw new Error('Google Sheet auto-creation runs on the live Google Apps Script deployment.');
  } else if (action === 'testMonitoringAlert') {
    appendLocalAudit(
      next,
      { username: next.adminUser, name: 'Test Monitoring Check (Local Preview)', role: 'admin' },
      next.adminUser,
      'login',
      'Admin Console'
    );
  } else if (action === 'toggleUser') {
    const target = String(payload.username ?? '').trim().toLowerCase();
    const u = next.users.find((x) => x.username.toLowerCase() === target);
    if (u) u.active = !u.active;
  } else if (action === 'removeUser') {
    const target = String(payload.username ?? '').trim().toLowerCase();
    next.users = next.users.filter((x) => x.username.toLowerCase() !== target);
  } else if (action === 'setRequireCode') {
    next.requireCode = Boolean(payload.requireCode);
  } else if (action === 'clearAudit') {
    next.audit = [];
  } else if (action === 'setAdminCreds') {
    const nextUser = String(payload.newAdminUser ?? '').trim();
    const nextCode = String(payload.newAdminCode ?? '').trim();
    if (nextUser.length < 2) {
      throw new Error('Admin user must be at least 2 characters.');
    }
    if (nextCode.length < 4) {
      throw new Error('Admin code must be at least 4 characters.');
    }
    next.adminUser = nextUser;
    next.adminCode = nextCode;
  }

  return next;
}

export function loadStoredCredentials(): { username: string; code: string } {
  try {
    const params =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const urlUser = params?.get('user')?.trim() ?? '';
    const urlKey = params?.get('key')?.trim() ?? '';
    if (urlUser || urlKey) {
      try {
        if (typeof window !== 'undefined' && typeof window.history?.replaceState === 'function' && params) {
          params.delete('user');
          params.delete('key');
          const qs = params.toString();
          const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
          window.history.replaceState(null, '', cleanUrl);
        }
      } catch {
        // ignore
      }
      return { username: urlUser, code: urlKey };
    }
    return {
      username: localStorage.getItem(SESSION_USER_KEY) ?? '',
      code: localStorage.getItem(SESSION_CODE_KEY) ?? '',
    };
  } catch {
    return { username: '', code: '' };
  }
}

export function saveStoredCredentials(username: string, code: string): void {
  try {
    if (username && code) {
      localStorage.setItem(SESSION_USER_KEY, username);
      localStorage.setItem(SESSION_CODE_KEY, code);
    }
  } catch {
    // ignore
  }
}

export function clearStoredCredentials(): void {
  try {
    localStorage.removeItem(SESSION_USER_KEY);
    localStorage.removeItem(SESSION_CODE_KEY);
  } catch {
    // ignore
  }
}

export function generateAccessCode(usernameHint: string): string {
  const clean =
    String(usernameHint || 'access')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 12) || 'access';
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(10);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i++) {
      suffix += chars[buf[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 10; i++) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return `${clean}-${suffix}`;
}

function loadLocalLiveMap(): Record<string, LiveDeviceEntry[]> {
  try {
    const raw = localStorage.getItem(LOCAL_LIVE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LiveDeviceEntry[]>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const clean: Record<string, LiveDeviceEntry[]> = {};
    for (const [k, arr] of Object.entries(parsed)) {
      if (!Array.isArray(arr)) continue;
      const alive = arr.filter((e) => typeof e.seenMs === 'number' && now - e.seenMs <= LIVE_WINDOW_MS);
      if (alive.length > 0) clean[k] = alive;
    }
    return clean;
  } catch {
    return {};
  }
}

function saveLocalLiveMap(map: Record<string, LiveDeviceEntry[]>): void {
  try {
    localStorage.setItem(LOCAL_LIVE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export async function verifyAccess(
  username: string,
  code: string
): Promise<VerifyAccessResult> {
  const device = getClientDeviceInfo();
  if (isGasRuntime()) {
    return new Promise((resolve) => {
      const runner = window.google!.script!.run!;
      runner
        .withSuccessHandler((res) => resolve((res as VerifyAccessResult) ?? { ok: false, error: 'Empty response' }))
        .withFailureHandler((err) => {
          const msg =
            err && typeof err === 'object' && 'message' in err
              ? String((err as { message: unknown }).message)
              : String(err ?? 'Server error');
          resolve({ ok: false, error: msg });
        })
        .verifyAccessOnly?.(
          username,
          code,
          device.deviceId,
          device.deviceLabel,
          device.sessionId,
          device.location || ''
        );
    });
  }

  if (isCfRuntime()) {
    return cfPost<VerifyAccessResult>('/api/access/verify', { username, code, ...device }) as Promise<VerifyAccessResult>;
  }

  const cfg = loadLocalAccessConfig();
  const { result, updatedConfig } = verifyCredentialsPure(username, code, cfg, device);
  if (updatedConfig) saveLocalAccessConfig(updatedConfig);
  if (result.adminData) {
    result.adminData.liveDevicesByUser = loadLocalLiveMap();
  }
  return result;
}

export async function pingGuestSession(
  username: string,
  code: string
): Promise<PingSessionResult> {
  const device = getClientDeviceInfo();
  if (isGasRuntime()) {
    return new Promise((resolve) => {
      const runner = window.google!.script!.run!;
      if (!runner.pingSession) {
        resolve({ ok: true });
        return;
      }
      runner
        .withSuccessHandler((res) => resolve((res as PingSessionResult) ?? { ok: true }))
        .withFailureHandler(() => resolve({ ok: true }))
        .pingSession?.(
          username,
          code,
          device.deviceId,
          device.deviceLabel,
          device.sessionId,
          device.location || ''
        );
    });
  }

  if (isCfRuntime()) {
    const r = await cfPost<PingSessionResult>('/api/access/ping', { username, code, ...device });
    // A network hiccup must not lock people out; only explicit kicked/revoked answers do
    return r.kicked || r.revoked ? r : { ok: true, liveCount: r.liveCount };
  }

  const cfg = loadLocalAccessConfig();
  const liveMap = loadLocalLiveMap();
  const { result, updatedConfig, updatedLiveMap } = recordSessionPingPure(
    cfg,
    liveMap,
    username,
    code,
    device
  );
  saveLocalLiveMap(updatedLiveMap);
  if (updatedConfig) saveLocalAccessConfig(updatedConfig);
  return result;
}

export interface AuditLogRow {
  id: number;
  ts: number;
  event: 'login' | 'login_admin' | 'denied' | 'locked_out' | 'admin_change' | 'admin_denied' | 'concurrent' | 'kicked' | 'revoked';
  username: string;
  role: string;
  detail: string;
  ip: string;
  location: string;
  device: string;
}

export interface AuditLogResult {
  rows: AuditLogRow[];
  hasMore: boolean;
  summary: { loginsToday: number; failedToday: number; lockouts24h: number; flags7d: number; onlineUsers: number; flaggedUsers?: number; suspiciousIps?: number };
  flags?: {
    users: { username: string; level: 'flag' | 'watch'; reasons: string[]; ips7d: number; places24h: string[]; countries30d: string[]; lastSeen: number }[];
    ips: { ip: string; fails: number; usernames: string[]; location: string; lastSeen: number }[];
  };
}

/** Cloudflare only: permanent, filterable audit log (admin login required) */
export async function fetchAuditLog(
  adminUser: string,
  adminCode: string,
  filters: { event?: string; user?: string; from?: number; q?: string; dayStart?: number },
  opts: { limit?: number; before?: number } = {}
): Promise<AuditLogResult> {
  const r = await cfPost<AuditLogResult>('/api/access/audit', { adminUser, adminCode, filters, ...opts });
  if (!r.ok) throw new Error(r.error || 'Could not load the activity log');
  return { rows: r.rows ?? [], hasMore: Boolean(r.hasMore), summary: r.summary, flags: r.flags };
}

export async function adminUpdateAccess(
  adminUser: string,
  adminCode: string,
  action: AdminAccessAction,
  payload: Record<string, unknown> = {}
): Promise<AccessConfig> {
  if (isGasRuntime()) {
    return new Promise((resolve, reject) => {
      const runner = window.google!.script!.run!;
      runner
        .withSuccessHandler((cfg) => resolve(cfg as AccessConfig))
        .withFailureHandler((err) => {
          const msg =
            err && typeof err === 'object' && 'message' in err
              ? String((err as { message: unknown }).message)
              : String(err ?? 'Admin update failed');
          reject(new Error(msg));
        })
        .adminUpdateAccess?.(adminUser, adminCode, action, payload);
    });
  }

  if (isCfRuntime()) {
    const r = await cfPost<{ config?: AccessConfig }>('/api/access/admin', { adminUser, adminCode, action, payload, ...getClientDeviceInfo() });
    if (!r.ok || !r.config) throw new Error(r.error || 'Admin update failed');
    return r.config;
  }

  const cfg = loadLocalAccessConfig();
  const updated = applyAdminActionPure(cfg, adminUser, adminCode, action, payload);
  saveLocalAccessConfig(updated);
  return {
    ...updated,
    liveDevicesByUser: loadLocalLiveMap(),
  };
}
