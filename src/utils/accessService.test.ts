import { describe, expect, it } from 'vitest';
import {
  ALL_APP_MODULES,
  applyAdminActionPure,
  createDefaultAccessConfig,
  evaluateSharingRisk,
  extractSpreadsheetId,
  generateAccessCode,
  isFullModuleAccess,
  normalizeAllowedModules,
  recordSessionPingPure,
  verifyCredentialsPure,
  type LiveDeviceEntry,
} from './accessService';

const TEST_ADMIN_USER = 'OwnerAdmin';
const TEST_ADMIN_CODE = 'test-secret-2026';

describe('KiLIFE V2 Access Control Engine', () => {
  it('authorizes Owner Admin and rejects invalid, empty, or unconfigured credentials when gated', () => {
    const cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);

    const empty = verifyCredentialsPure('', '', cfg);
    expect(empty.result.ok).toBe(false);

    const wrong = verifyCredentialsPure(TEST_ADMIN_USER, 'wrong-code', cfg);
    expect(wrong.result.ok).toBe(false);

    const admin = verifyCredentialsPure(TEST_ADMIN_USER.toLowerCase(), TEST_ADMIN_CODE, cfg);
    expect(admin.result.ok).toBe(true);
    expect(admin.result.role).toBe('admin');
    expect(admin.result.adminData?.adminUser).toBe(TEST_ADMIN_USER);

    // Unconfigured blank admin config must never authenticate empty strings
    const unconfigured = createDefaultAccessConfig('', '');
    expect(verifyCredentialsPure('', '', unconfigured).result.ok).toBe(false);
    expect(() =>
      applyAdminActionPure(unconfigured, '', '', 'get')
    ).toThrow('Unauthorized');
  });

  it('adds, logs in, blocks, unblocks, and removes guest users cleanly', () => {
    let cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);

    // Admin adds a new guest user
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
      username: 'juan',
      name: 'Engr. Juan',
      code: 'juan-2026',
    });
    expect(cfg.users.some((u) => u.username === 'juan' && u.active)).toBe(true);

    // Guest signs in successfully and updates lastSeen
    const login = verifyCredentialsPure('juan', 'juan-2026', cfg);
    expect(login.result.ok).toBe(true);
    expect(login.result.role).toBe('guest');
    expect(login.result.name).toBe('Engr. Juan');
    expect(login.updatedConfig?.users.find((u) => u.username === 'juan')?.lastSeen).toBeTruthy();

    // Admin blocks guest -> login rejected with revoked message
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'toggleUser', {
      username: 'juan',
    });
    const blocked = verifyCredentialsPure('juan', 'juan-2026', cfg);
    expect(blocked.result.ok).toBe(false);
    expect(blocked.result.error).toContain('revoked');

    // Admin unblocks guest -> login works again
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'toggleUser', {
      username: 'juan',
    });
    expect(verifyCredentialsPure('juan', 'juan-2026', cfg).result.ok).toBe(true);

    // Admin removes guest
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'removeUser', {
      username: 'juan',
    });
    expect(cfg.users.some((u) => u.username === 'juan')).toBe(false);
    expect(verifyCredentialsPure('juan', 'juan-2026', cfg).result.ok).toBe(false);
  });

  it('prevents non-admins from mutating access and supports public mode & credential rotation', () => {
    let cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);

    expect(() =>
      applyAdminActionPure(cfg, 'guest', 'demo-guest', 'addUser', {
        username: 'hacker',
        code: '1234',
      })
    ).toThrow('Unauthorized');

    // Cannot create guest matching admin username
    expect(() =>
      applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
        username: TEST_ADMIN_USER.toLowerCase(),
        code: '1234',
      })
    ).toThrow('Cannot use the admin username');

    // Public toggle allows visitors without code while still recognizing Admin login
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setRequireCode', {
      requireCode: false,
    });
    const visitor = verifyCredentialsPure('', '', cfg);
    expect(visitor.result.ok).toBe(true);
    expect(visitor.result.role).toBe('guest');

    // Rotate Admin credentials
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setAdminCreds', {
      newAdminUser: 'NewOwner',
      newAdminCode: 'kilife-9999',
    });
    expect(cfg.adminUser).toBe('NewOwner');
    expect(cfg.adminCode).toBe('kilife-9999');

    const gen = generateAccessCode('Engr. Mario');
    expect(gen).toMatch(/^engrmario-[a-z0-9]{10}$/);
  });

  it('enforces per-user module permissions with backward compatibility and safe normalization', () => {
    // Normalization rules
    expect(normalizeAllowedModules(undefined, 'guest')).toEqual([...ALL_APP_MODULES]);
    expect(normalizeAllowedModules(null, 'guest')).toEqual([...ALL_APP_MODULES]);
    expect(normalizeAllowedModules(['calculators'], 'admin')).toEqual([...ALL_APP_MODULES]);
    expect(normalizeAllowedModules([], 'guest')).toEqual(['calculators']);
    expect(normalizeAllowedModules(['boq', 'unknown_tab', 'calculators', 'boq'], 'guest')).toEqual([
      'calculators',
      'boq',
    ]);
    expect(isFullModuleAccess([...ALL_APP_MODULES])).toBe(true);
    expect(isFullModuleAccess(['calculators'])).toBe(false);

    let cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);

    // Legacy user without allowedModules still gets full access
    const legacyLogin = verifyCredentialsPure('guest', 'demo-guest', cfg);
    expect(legacyLogin.result.ok).toBe(true);
    expect(legacyLogin.result.allowedModules).toEqual([...ALL_APP_MODULES]);

    // Add a calculators-only guest (no Plans, BOQ, BOM, Cutting, NSCP, Prices)
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
      username: 'calcuser',
      name: 'Field Estimator',
      code: 'calc-2026',
      allowedModules: ['calculators'],
    });
    const calcLogin = verifyCredentialsPure('calcuser', 'calc-2026', cfg);
    expect(calcLogin.result.ok).toBe(true);
    expect(calcLogin.result.allowedModules).toEqual(['calculators']);

    // Update guest modules to Calc + BOQ + BOM via setUserModules
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setUserModules', {
      username: 'calcuser',
      allowedModules: ['bom', 'calculators', 'boq'],
    });
    const expandedLogin = verifyCredentialsPure('calcuser', 'calc-2026', cfg);
    expect(expandedLogin.result.ok).toBe(true);
    expect(expandedLogin.result.allowedModules).toEqual(['calculators', 'boq', 'bom']);

    // Non-admin cannot change module permissions
    expect(() =>
      applyAdminActionPure(cfg, 'calcuser', 'calc-2026', 'setUserModules', {
        username: 'calcuser',
        allowedModules: [...ALL_APP_MODULES],
      })
    ).toThrow('Unauthorized');

    // Unknown user throws clear error
    expect(() =>
      applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setUserModules', {
        username: 'doesnotexist',
        allowedModules: ['calculators'],
      })
    ).toThrow('User not found');

    // Plans-only guest receives exclusively the 'plans' module
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
      username: 'planonly',
      name: 'QS Takeoff',
      code: 'plans-2026',
      allowedModules: ['plans'],
    });
    const plansLogin = verifyCredentialsPure('planonly', 'plans-2026', cfg);
    expect(plansLogin.result.ok).toBe(true);
    expect(plansLogin.result.allowedModules).toEqual(['plans']);

    // Admin always retains full access
    const adminLogin = verifyCredentialsPure(TEST_ADMIN_USER, TEST_ADMIN_CODE, cfg);
    expect(adminLogin.result.ok).toBe(true);
    expect(adminLogin.result.allowedModules).toEqual([...ALL_APP_MODULES]);
  });

  it('stores recipient email, validates addresses, records emailed audit entries, and blocks emailing revoked users', () => {
    let cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);

    // Reject invalid email when adding a user
    expect(() =>
      applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
        username: 'maria',
        name: 'Engr. Maria',
        email: 'not-an-email',
        code: 'maria-2026',
      })
    ).toThrow('valid email');

    // Add guest with valid email
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
      username: 'maria',
      name: 'Engr. Maria',
      email: 'maria@example.com',
      code: 'maria-2026',
      allowedModules: ['calculators', 'plans'],
    });
    expect(cfg.users.find((u) => u.username === 'maria')?.email).toBe('maria@example.com');

    // Send credentials email -> updates lastEmailedAt and appends 'emailed' audit entry
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'sendUserEmail', {
      username: 'maria',
      email: 'maria.new@example.com',
    });
    const maria = cfg.users.find((u) => u.username === 'maria');
    expect(maria?.email).toBe('maria.new@example.com');
    expect(maria?.lastEmailedAt).toBeTruthy();
    expect(cfg.audit?.[0]?.event).toBe('emailed');
    expect(cfg.audit?.[0]?.name).toContain('maria.new@example.com');

    // Block user -> emailing a blocked user is rejected
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'toggleUser', {
      username: 'maria',
    });
    expect(() =>
      applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'sendUserEmail', {
        username: 'maria',
      })
    ).toThrow('Unblock this user');

    // Non-admin cannot send credential emails
    expect(() =>
      applyAdminActionPure(cfg, 'guest', 'demo-guest', 'sendUserEmail', {
        username: 'maria',
        email: 'maria@example.com',
      })
    ).toThrow('Unauthorized');
  });

  it('tracks per-user devices, flags 3+ devices or simultaneous logins, and enforces single-session & revoke heartbeats', () => {
    let cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
      username: 'sharer',
      name: 'Engr. Test',
      code: 'share-2026',
    });

    const devA = { deviceId: 'dev_aaa', deviceLabel: 'Windows · Chrome · 1920×1080', sessionId: 'ses_1' };
    const devB = { deviceId: 'dev_bbb', deviceLabel: 'macOS · Safari · 1440×900', sessionId: 'ses_2' };
    const devC = { deviceId: 'dev_ccc', deviceLabel: 'Android · Chrome · 390×844', sessionId: 'ses_3' };

    // Device A signs in -> 1 device (ok)
    cfg = verifyCredentialsPure('sharer', 'share-2026', cfg, devA).updatedConfig!;
    expect(evaluateSharingRisk(cfg.users.find((u) => u.username === 'sharer')!).level).toBe('ok');

    // Device B signs in -> 2 devices (watch)
    cfg = verifyCredentialsPure('sharer', 'share-2026', cfg, devB).updatedConfig!;
    expect(evaluateSharingRisk(cfg.users.find((u) => u.username === 'sharer')!).level).toBe('watch');

    // Device C signs in -> 3 distinct devices (flagged!)
    cfg = verifyCredentialsPure('sharer', 'share-2026', cfg, devC).updatedConfig!;
    const after3 = evaluateSharingRisk(cfg.users.find((u) => u.username === 'sharer')!);
    expect(after3.flagged).toBe(true);
    expect(after3.level).toBe('flagged');
    expect(after3.deviceCount).toBe(3);

    // Simultaneous heartbeats from Device A & Device B within 10s -> flags live_multi + 'concurrent' audit
    let liveMap: Record<string, LiveDeviceEntry[]> = {};
    const t0 = 1_700_000_000_000;
    const ping1 = recordSessionPingPure(cfg, liveMap, 'sharer', 'share-2026', devA, t0);
    expect(ping1.result.ok).toBe(true);
    expect(ping1.result.liveCount).toBe(1);
    liveMap = ping1.updatedLiveMap;

    const ping2 = recordSessionPingPure(cfg, liveMap, 'sharer', 'share-2026', devB, t0 + 10_000);
    expect(ping2.result.ok).toBe(true);
    expect(ping2.result.liveCount).toBe(2);
    expect(ping2.updatedConfig).not.toBeNull();
    cfg = ping2.updatedConfig!;
    liveMap = ping2.updatedLiveMap;

    const liveRisk = evaluateSharingRisk(
      cfg.users.find((u) => u.username === 'sharer')!,
      liveMap.sharer
    );
    expect(liveRisk.flagged).toBe(true);
    expect(liveRisk.level).toBe('live_multi');
    expect(cfg.audit?.[0]?.event).toBe('concurrent');

    // Enable 1-Device-at-a-Time -> older device (devA, while latest was devC) gets kicked!
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setUserSingleSession', {
      username: 'sharer',
      singleSession: true,
    });
    const kicked = recordSessionPingPure(cfg, liveMap, 'sharer', 'share-2026', devA, t0 + 20_000);
    expect(kicked.result.ok).toBe(false);
    expect(kicked.result.kicked).toBe(true);

    // Latest device (devC) AND a 2nd browser tab on the SAME device (same deviceId, different sessionId) stay allowed!
    const stillValid = recordSessionPingPure(cfg, liveMap, 'sharer', 'share-2026', devC, t0 + 25_000);
    expect(stillValid.result.ok).toBe(true);
    const sameDeviceSecondTab = recordSessionPingPure(
      cfg,
      liveMap,
      'sharer',
      'share-2026',
      { ...devC, sessionId: 'ses_3_tab2' },
      t0 + 26_000
    );
    expect(sameDeviceSecondTab.result.ok).toBe(true);

    // Blocking guest revokes even the latest active session on next ping
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'toggleUser', {
      username: 'sharer',
    });
    const revoked = recordSessionPingPure(cfg, liveMap, 'sharer', 'share-2026', devC, t0 + 30_000);
    expect(revoked.result.ok).toBe(false);
    expect(revoked.result.revoked).toBe(true);

    // Clear recorded devices resets count and alerts cleanly
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'clearUserDevices', {
      username: 'sharer',
    });
    const cleared = cfg.users.find((u) => u.username === 'sharer')!;
    expect(cleared.devices).toEqual([]);
    expect(cleared.concurrentAlerts).toBe(0);
  });

  it('parses Google Sheets URLs/IDs, updates monitoring alert settings, and records device location', () => {
    expect(
      extractSpreadsheetId('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit#gid=0')
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    expect(extractSpreadsheetId('1AbCdEfGhIjKlMnOpQrStUvWxYz123456')).toBe(
      '1AbCdEfGhIjKlMnOpQrStUvWxYz123456'
    );
    expect(extractSpreadsheetId('not valid!')).toBe('');

    let cfg = createDefaultAccessConfig(TEST_ADMIN_USER, TEST_ADMIN_CODE);
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setMonitoringSettings', {
      alertOnSharing: true,
      alertEmail: 'owner@example.com',
      logSheetId: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit',
    });
    expect(cfg.alertOnSharing).toBe(true);
    expect(cfg.alertEmail).toBe('owner@example.com');
    expect(cfg.logSheetId).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    expect(cfg.logSheetUrl).toBe('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit');

    // Invalid alert email rejected
    expect(() =>
      applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setMonitoringSettings', {
        alertEmail: 'bad-email',
      })
    ).toThrow('valid alert email');

    // Unlink sheet cleanly
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'setMonitoringSettings', {
      logSheetId: '',
    });
    expect(cfg.logSheetId).toBeUndefined();

    // Device location is saved on login
    cfg = applyAdminActionPure(cfg, TEST_ADMIN_USER, TEST_ADMIN_CODE, 'addUser', {
      username: 'locuser',
      name: 'Engr. Cebu',
      code: 'loc-2026',
    });
    const login = verifyCredentialsPure('locuser', 'loc-2026', cfg, {
      deviceId: 'dev_loc1',
      deviceLabel: 'Windows · Chrome · 1920×1080',
      sessionId: 'ses_loc1',
      location: 'Cebu City, PH · PLDT',
    });
    expect(login.result.ok).toBe(true);
    const rec = login.updatedConfig?.users.find((u) => u.username === 'locuser');
    expect(rec?.devices?.[0]?.location).toBe('Cebu City, PH · PLDT');
    expect(login.updatedConfig?.audit?.[0]?.location).toBe('Cebu City, PH · PLDT');
  });
});
