/**
 * Packages the Vite `--mode gas` bundle (`dist-gas/app.js` + `dist-gas/app.css`)
 * into a standalone, server-gated Google Apps Script Web App inside `gas/`.
 *
 * Keeps your existing `E:\AI-Workspace\PERSONAL\gas-construction-estimator` untouched.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_GAS = path.join(ROOT, 'dist-gas');
const GAS_OUT = path.join(ROOT, 'gas');
const ENV_PATH = path.join(ROOT, '.env');

function parseDotEnv(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

const dotEnv = parseDotEnv(ENV_PATH);
const adminUser = String(
  process.env.KILIFE_ADMIN_USER ?? dotEnv.KILIFE_ADMIN_USER ?? ''
).trim();
const adminCode = String(
  process.env.KILIFE_ADMIN_CODE ?? dotEnv.KILIFE_ADMIN_CODE ?? ''
).trim();

if (adminUser.length < 2 || adminCode.length < 4) {
  console.error(
    '[build-gas] Missing Admin credentials in .env!\n' +
    'Please open E:\\AI-Workspace\\PH-CSA-Estimator\\.env and set:\n' +
    '  KILIFE_ADMIN_USER=<your-username>   (min 2 characters)\n' +
    '  KILIFE_ADMIN_CODE=<your-password>   (min 4 characters)\n' +
    'Then re-run `npm run build:gas`.'
  );
  process.exit(1);
}


// --- Admin password protection ---------------------------------------------
// The real admin password is NEVER written into Code.gs. We store only a
// salted, iterated SHA-256 hash. Login re-hashes the typed code and compares.
const ADMIN_HASH_ITER = 8000;
const adminSalt = crypto.randomBytes(16).toString('hex');
function _nodeSha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}
function _nodeHashCode(code, salt) {
  let h = _nodeSha256Hex(salt + ':' + code);
  for (let i = 0; i < ADMIN_HASH_ITER; i++) h = _nodeSha256Hex(h);
  return h;
}
const adminCodeHash = _nodeHashCode(adminCode, adminSalt);
// Change-detection fingerprint: deterministic per password, but still hardened (no cheap oracle).
const envSeedSig = _nodeHashCode(adminCode, 'kilife-env-seed-v2').slice(0, 24);

const CHUNK_CHAR_SIZE = 220_000; // ~220 KB base64 per HtmlService chunk (fast & safe under GAS limits)

const jsPath = path.join(DIST_GAS, 'app.js');
const cssPath = path.join(DIST_GAS, 'app.css');

if (!fs.existsSync(jsPath)) {
  console.error('Missing dist-gas/app.js — run `vite build --mode gas` first.');
  process.exit(1);
}

const jsBytes = fs.readFileSync(jsPath);
const cssBytes = fs.existsSync(cssPath) ? fs.readFileSync(cssPath) : Buffer.alloc(0);

const jsB64 = jsBytes.toString('base64');
const cssB64 = cssBytes.toString('base64');

const chunks = [];
for (let offset = 0; offset < jsB64.length; offset += CHUNK_CHAR_SIZE) {
  chunks.push(jsB64.slice(offset, offset + CHUNK_CHAR_SIZE));
}

fs.mkdirSync(GAS_OUT, { recursive: true });

// Remove stale Payload_*.html chunks from previous builds
for (const f of fs.readdirSync(GAS_OUT)) {
  if (/^Payload_\d+\.html$/i.test(f)) {
    fs.unlinkSync(path.join(GAS_OUT, f));
  }
}

fs.writeFileSync(path.join(GAS_OUT, 'StylePayload.html'), cssB64, 'utf8');
chunks.forEach((chunk, i) => {
  fs.writeFileSync(path.join(GAS_OUT, `Payload_${i}.html`), chunk, 'utf8');
});

const appsscriptJson = {
  timeZone: 'Asia/Manila',
  dependencies: {},
  exceptionLogging: 'STACKDRIVER',
  runtimeVersion: 'V8',
  webapp: {
    executeAs: 'USER_DEPLOYING',
    access: 'ANYONE_ANONYMOUS',
  },
};
fs.writeFileSync(
  path.join(GAS_OUT, 'appsscript.json'),
  JSON.stringify(appsscriptJson, null, 2) + '\n',
  'utf8'
);

const codeGs = `/**
 * KiLIFE V2 Estimator — Google Apps Script Web App
 * Server-Side User + Access Code Control & Owner Admin Panel
 * Separate PropertiesService store from KiLIFE V1.
 */

const STORE_KEY = 'KILIFE_V2_ACCESS_CONFIG_V1';
const USER_KEY_PREFIX = 'KILIFE_V2_USER_';
const AUDIT_KEY = 'KILIFE_V2_LOGIN_AUDIT_V1';
const AUDIT_KEY_2 = 'KILIFE_V2_LOGIN_AUDIT_V2';
const AUDIT_MAX = 90;
const LOCK_KEY = 'KILIFE_V2_LOCKOUT_V1';
const LOCK_MAX_FAILS = 7;      // failed attempts allowed before a cooldown
const LOCK_WINDOW_MS = 600000; // 10 minute cooldown
const DEFAULT_ADMIN_USER = ${JSON.stringify(adminUser)};
const DEFAULT_ADMIN_SALT = ${JSON.stringify(adminSalt)};
const DEFAULT_ADMIN_CODE_HASH = ${JSON.stringify(adminCodeHash)};
const ADMIN_HASH_ITER = ${ADMIN_HASH_ITER};
const ENV_SEED_SIG = ${JSON.stringify(envSeedSig)};
const PAYLOAD_CHUNK_COUNT = ${chunks.length};
const ALL_MODULES = ['calculators', 'plans', 'boq', 'bom', 'cutting', 'nscp', 'prices'];

function _normalizeModules(raw) {
  if (raw === null || raw === undefined || !Array.isArray(raw)) {
    return ALL_MODULES.slice();
  }
  var clean = ALL_MODULES.filter(function(m) {
    return raw.indexOf(m) !== -1;
  });
  return clean.length > 0 ? clean : ['calculators'];
}

// Salted, iterated SHA-256 so the real admin password is never stored in plaintext.
function _sha256Hex(str) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
  var hex = '';
  for (var j = 0; j < bytes.length; j++) {
    var b = (bytes[j] + 256) % 256;
    var h = b.toString(16);
    if (h.length < 2) h = '0' + h;
    hex += h;
  }
  return hex;
}
function _hashCode(code, salt) {
  var h = _sha256Hex(String(salt || '') + ':' + String(code || ''));
  for (var i = 0; i < ADMIN_HASH_ITER; i++) h = _sha256Hex(h);
  return h;
}
function _randSalt() {
  var seed = String(Math.random()) + ':' + new Date().getTime() + ':' + Utilities.getUuid();
  return _sha256Hex(seed).slice(0, 32);
}
function _constEq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= (a.charCodeAt(i) ^ b.charCodeAt(i));
  return diff === 0;
}
function _safeOwnerEmail() {
  try {
    return String(Session.getEffectiveUser().getEmail() || '').trim();
  } catch (e) {
    return '';
  }
}

function _extractSheetId(rawInput) {
  var s = String(rawInput || '').trim();
  if (!s) return '';
  var m = s.match(/\\/spreadsheets\\/d\\/([a-zA-Z0-9-_]{15,})/);
  if (m && m[1]) return m[1];
  if (/^[a-zA-Z0-9-_]{15,}$/.test(s)) return s;
  return '';
}

// Strip the admin hash/salt before anything is returned to the browser.
function _publicConfig(cfg) {
  return {
    adminUser: cfg.adminUser,
    requireCode: cfg.requireCode,
    users: cfg.users || [],
    audit: _getAudit(),
    liveDevicesByUser: _getAllLiveDevices(cfg.users || []),
    alertOnSharing: cfg.alertOnSharing !== false,
    alertEmail: cfg.alertEmail || '',
    ownerEmail: _safeOwnerEmail(),
    logSheetId: cfg.logSheetId || '',
    logSheetUrl: cfg.logSheetUrl || (cfg.logSheetId ? ('https://docs.google.com/spreadsheets/d/' + cfg.logSheetId + '/edit') : ''),
    storageMode: 'sharded'
  };
}
function _getAudit() {
  try {
    var props = PropertiesService.getScriptProperties();
    var out = [];
    var r1 = props.getProperty(AUDIT_KEY);
    if (r1) {
      var p1 = JSON.parse(r1);
      if (Array.isArray(p1)) out = out.concat(p1);
    }
    var r2 = props.getProperty(AUDIT_KEY_2);
    if (r2) {
      var p2 = JSON.parse(r2);
      if (Array.isArray(p2)) out = out.concat(p2);
    }
    return out;
  } catch (e) { return []; }
}
// Safe chunked audit writer: guarantees every PropertiesService key stays well below Google's 9 KB cap.
function _saveAuditList(log) {
  try {
    var props = PropertiesService.getScriptProperties();
    var c1 = [];
    var c2 = [];
    var size1 = 2;
    var size2 = 2;
    for (var i = 0; i < log.length && i < AUDIT_MAX; i++) {
      var item = log[i];
      var itemLen = JSON.stringify(item).length + 1;
      if (c1.length < 45 && size1 + itemLen <= 7800) {
        c1.push(item);
        size1 += itemLen;
      } else if (c2.length < 45 && size2 + itemLen <= 7800) {
        c2.push(item);
        size2 += itemLen;
      } else {
        break;
      }
    }
    props.setProperty(AUDIT_KEY, JSON.stringify(c1));
    if (c2.length > 0) {
      props.setProperty(AUDIT_KEY_2, JSON.stringify(c2));
    } else {
      props.deleteProperty(AUDIT_KEY_2);
    }
  } catch (e) {}
}
function _appendAuditEntry(entry) {
  var log = _getAudit();
  log.unshift(entry);
  if (log.length > AUDIT_MAX) log = log.slice(0, AUDIT_MAX);
  _saveAuditList(log);
}
// Append one login (or denied attempt) to the rolling audit log (and Google Sheet if linked).
function _recordAudit(cfg, typedUser, res, deviceLabel, locationTag) {
  var u = String(typedUser || '').trim();
  if (!res.ok && !u) return; // ignore the silent empty auto-login probe on page open
  var ts = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
  var entry = {
    ts: ts,
    username: res.ok ? (res.username || u) : u,
    name: res.ok ? (res.name || res.username || u) : '',
    role: res.ok ? (res.role || 'guest') : '',
    event: res.ok ? 'login' : 'denied'
  };
  if (deviceLabel) entry.device = String(deviceLabel).slice(0, 80);
  if (locationTag) entry.location = String(locationTag).slice(0, 72);
  _appendAuditEntry(entry);
  _appendSheetLog(
    cfg,
    [
      ts,
      entry.event.toUpperCase(),
      entry.username,
      entry.name,
      entry.role || '-',
      entry.device || '-',
      res.ok ? 1 : 0,
      entry.location || '-',
      res.ok ? 'Sign-in verified' : (res.error || 'Denied')
    ],
    null
  );
}

// --- Permanent Google Sheet Logger (unlimited history outside PropertiesService) ---
function _ensureSheetTabs(ss) {
  var actSheet = ss.getSheetByName('Activity Log');
  if (!actSheet) {
    var first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0 && first.getName() === 'Sheet1') {
      actSheet = first;
      actSheet.setName('Activity Log');
    } else {
      actSheet = ss.insertSheet('Activity Log');
    }
  }
  if (actSheet.getLastRow() === 0) {
    var actHeaders = ['Timestamp (PHT)', 'Event', 'Username', 'Display Name', 'Role', 'Device', 'Live Count', 'Location / Network', 'Details'];
    actSheet.appendRow(actHeaders);
    actSheet.setFrozenRows(1);
    actSheet.getRange(1, 1, 1, actHeaders.length)
      .setFontWeight('bold')
      .setBackground('#1D1D1F')
      .setFontColor('#FFFFFF');
    actSheet.setColumnWidths(1, actHeaders.length, 155);
  }

  var flagSheet = ss.getSheetByName('Sharing Flags');
  if (!flagSheet) {
    flagSheet = ss.insertSheet('Sharing Flags');
  }
  if (flagSheet.getLastRow() === 0) {
    var flagHeaders = ['Timestamp (PHT)', 'Flag Type', 'Username', 'Display Name', 'Devices Involved', 'Total Alerts', 'Location / Network', 'Status / Action'];
    flagSheet.appendRow(flagHeaders);
    flagSheet.setFrozenRows(1);
    flagSheet.getRange(1, 1, 1, flagHeaders.length)
      .setFontWeight('bold')
      .setBackground('#C4161C')
      .setFontColor('#FFFFFF');
    flagSheet.setColumnWidths(1, flagHeaders.length, 165);
  }
  return { actSheet: actSheet, flagSheet: flagSheet };
}

function _appendSheetLog(cfg, activityRow, flagRow, throwOnError) {
  if (!cfg || !cfg.logSheetId) return false;
  try {
    var ss = SpreadsheetApp.openById(cfg.logSheetId);
    var tabs = _ensureSheetTabs(ss);
    if (activityRow) {
      tabs.actSheet.appendRow(activityRow);
    }
    if (flagRow) {
      tabs.flagSheet.appendRow(flagRow);
      var lastRow = tabs.flagSheet.getLastRow();
      tabs.flagSheet.getRange(lastRow, 1, 1, flagRow.length).setBackground('#FFF2F2');
    }
    return true;
  } catch (err) {
    if (throwOnError) {
      var msg = err && err.message ? String(err.message) : String(err || 'Sheet write failed');
      if (/permission|authoriz|scope|SpreadsheetApp/i.test(msg)) {
        throw new Error('Google Sheets needs one-time approval: open Apps Script Editor, run authorizeMonitoring(), and click Allow.');
      }
      throw new Error('Google Sheet log failed: ' + msg);
    }
    return false;
  }
}

function _createPrivateLogSheet() {
  try {
    var ss = SpreadsheetApp.create('KiLIFE V2 — Access & Sharing Log');
    _ensureSheetTabs(ss);
    return { id: ss.getId(), url: ss.getUrl() };
  } catch (err) {
    var msg = err && err.message ? String(err.message) : String(err || 'Sheet creation failed');
    if (/permission|authoriz|scope|SpreadsheetApp/i.test(msg)) {
      throw new Error('Google Sheets needs one-time approval: open Apps Script Editor, run authorizeMonitoring(), and click Allow.');
    }
    throw new Error('Could not create Google Sheet: ' + msg);
  }
}

// --- Multi-device tracking & live concurrent session detection ---
const LIVE_PREFIX = 'KILIFE_V2_LIVE_';
const CONC_PREFIX = 'KILIFE_V2_CONC_';
const ALERTMAIL_PREFIX = 'KILIFE_V2_ALERTMAIL_';
const LIVE_WINDOW_MS = 180000; // 3 minutes

function _recordDeviceOnUser(user, deviceId, deviceLabel, sessionId, locationTag) {
  var devId = String(deviceId || '').trim().slice(0, 64);
  if (!devId) return { isNewDevice: false, deviceCount: Array.isArray(user.devices) ? user.devices.length : 0 };
  var label = String(deviceLabel || 'Unknown Browser').trim().slice(0, 80);
  var loc = String(locationTag || '').trim().slice(0, 72);
  var stamp = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm');
  var list = Array.isArray(user.devices) ? user.devices.slice() : [];
  var idx = -1;
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === devId) { idx = i; break; }
  }
  var isNewDevice = false;
  if (idx >= 0) {
    var ex = list[idx];
    ex.label = label || ex.label;
    if (loc) ex.location = loc;
    ex.lastSeen = stamp;
    ex.logins = (ex.logins || 0) + 1;
    list.splice(idx, 1);
    list.unshift(ex);
  } else {
    isNewDevice = true;
    var rec = { id: devId, label: label, firstSeen: stamp, lastSeen: stamp, logins: 1 };
    if (loc) rec.location = loc;
    list.unshift(rec);
  }
  if (list.length > 12) list = list.slice(0, 12);
  user.devices = list;
  user.activeDeviceId = devId;
  if (sessionId) user.activeSessionId = String(sessionId).slice(0, 64);
  return { isNewDevice: isNewDevice, deviceCount: list.length };
}

function _backfillDeviceLocation(user, deviceId, locationTag) {
  var devId = String(deviceId || '').trim();
  var loc = String(locationTag || '').trim().slice(0, 72);
  if (!devId || !loc || !Array.isArray(user.devices)) return false;
  for (var i = 0; i < user.devices.length; i++) {
    if (user.devices[i] && user.devices[i].id === devId) {
      if (user.devices[i].location !== loc) {
        user.devices[i].location = loc;
        return true;
      }
      return false;
    }
  }
  return false;
}

function _upsertLiveDevice(username, deviceId, deviceLabel, locationTag) {
  var key = String(username || '').trim().toLowerCase();
  var devId = String(deviceId || '').trim().slice(0, 64);
  if (!key || !devId) return [];
  var cacheKey = LIVE_PREFIX + key;
  var now = new Date().getTime();
  var stamp = Utilities.formatDate(new Date(), 'Asia/Manila', 'HH:mm:ss');
  var loc = String(locationTag || '').trim().slice(0, 72);
  var arr = [];
  try {
    var cache = CacheService.getScriptCache();
    var raw = cache.get(cacheKey);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        arr = parsed.filter(function(e) { return e && e.seenMs && (now - e.seenMs) <= LIVE_WINDOW_MS; });
      }
    }
    var found = -1;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].deviceId === devId) { found = i; break; }
    }
    var prevLoc = (found >= 0 && arr[found].location) ? arr[found].location : '';
    var entry = {
      deviceId: devId,
      label: String(deviceLabel || 'Unknown Browser').trim().slice(0, 80),
      seenAt: stamp,
      seenMs: now
    };
    if (loc || prevLoc) entry.location = loc || prevLoc;
    if (found >= 0) arr[found] = entry;
    else arr.unshift(entry);
    if (arr.length > 10) arr = arr.slice(0, 10);
    cache.put(cacheKey, JSON.stringify(arr), 240);
  } catch (e) {}
  return arr;
}

function _getAllLiveDevices(users) {
  var out = {};
  if (!Array.isArray(users) || users.length === 0) return out;
  var now = new Date().getTime();
  try {
    var keys = users.map(function(u) { return LIVE_PREFIX + String(u.username || '').toLowerCase(); });
    var rawMap = CacheService.getScriptCache().getAll(keys) || {};
    users.forEach(function(u) {
      var uname = String(u.username || '').toLowerCase();
      var raw = rawMap[LIVE_PREFIX + uname];
      if (!raw) return;
      try {
        var parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        var alive = parsed.filter(function(e) { return e && e.seenMs && (now - e.seenMs) <= LIVE_WINDOW_MS; });
        if (alive.length > 0) out[uname] = alive;
      } catch (e) {}
    });
  } catch (e) {}
  return out;
}

function _sendSharingAlertMail(cfg, user, flagType, devicesSummary, liveCount, locationSummary, bypassThrottle, throwOnError) {
  if (!bypassThrottle && cfg.alertOnSharing === false) return false;
  var recipient = String(cfg.alertEmail || _safeOwnerEmail() || '').trim();
  if (!recipient || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(recipient)) {
    if (throwOnError) throw new Error('Set an Alert Email or run authorizeMonitoring() so your Gmail address is detected.');
    return false;
  }
  var key = String(user.username || 'unknown').toLowerCase();
  var mailThrottleKey = ALERTMAIL_PREFIX + key;
  if (!bypassThrottle) {
    try {
      var cache = CacheService.getScriptCache();
      if (cache.get(mailThrottleKey) === '1') return false;
      cache.put(mailThrottleKey, '1', 3600); // max 1 alert email per user per hour
    } catch (e) {}
  }
  var ts = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
  var baseUrl = _safeWebAppUrl();
  var adminUrl = baseUrl ? (baseUrl + '?admin=1') : '';
  var sheetUrl = cfg.logSheetUrl || (cfg.logSheetId ? ('https://docs.google.com/spreadsheets/d/' + cfg.logSheetId + '/edit') : '');
  var subject = '[KiLIFE V2 Alert] ' + flagType + ' — ' + user.username;
  var plain = [
    'KiLIFE V2 — Account Sharing Watch Alert',
    '',
    'Flag Type:  ' + flagType,
    'User:       ' + user.username + (user.name && user.name !== user.username ? ' (' + user.name + ')' : ''),
    'Time (PHT): ' + ts,
    'Live Now:   ' + liveCount + ' device(s)',
    'Devices:    ' + (devicesSummary || '-'),
    'Location:   ' + (locationSummary || 'Unknown'),
    'Total Flags:' + ' ' + (user.concurrentAlerts || 0),
    '',
    adminUrl ? ('Open Admin Console: ' + adminUrl) : '',
    sheetUrl ? ('Open Google Sheet Log: ' + sheetUrl) : ''
  ].filter(Boolean).join('\\n');

  var html =
    '<div style="background:#F5F5F7;padding:24px 14px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Inter,Arial,sans-serif;color:#1D1D1F;">' +
    '  <div style="max-width:540px;margin:0 auto;background:#FFFFFF;border-radius:20px;padding:24px;border:1px solid rgba(215,0,21,0.22);">' +
    '    <div style="display:inline-block;background:#D70015;color:#FFFFFF;font-weight:700;font-size:11px;padding:4px 10px;border-radius:999px;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:12px;">⚠ ' + _escHtml(flagType) + '</div>' +
    '    <h2 style="margin:0 0 6px;font-size:18px;font-weight:700;color:#1D1D1F;">Possible Account Sharing Detected</h2>' +
    '    <p style="margin:0 0 16px;font-size:13px;color:#515154;">Account <strong>' + _escHtml(user.username) + '</strong>' +
          (user.name && user.name !== user.username ? ' (' + _escHtml(user.name) + ')' : '') + ' triggered Sharing Watch at <strong>' + _escHtml(ts) + ' PHT</strong>.</p>' +
    '    <div style="background:#FFF5F5;border-radius:14px;padding:14px 16px;border:1px solid rgba(215,0,21,0.14);margin-bottom:18px;">' +
    '      <table style="width:100%;border-collapse:collapse;font-size:12.5px;">' +
    '        <tr><td style="padding:4px 0;color:#6E6E73;width:110px;">Live Devices</td><td style="padding:4px 0;font-weight:700;color:#D70015;">' + _escHtml(String(liveCount)) + '</td></tr>' +
    '        <tr><td style="padding:4px 0;color:#6E6E73;">Devices</td><td style="padding:4px 0;font-family:monospace;color:#1D1D1F;">' + _escHtml(devicesSummary || '-') + '</td></tr>' +
    '        <tr><td style="padding:4px 0;color:#6E6E73;">Network / City</td><td style="padding:4px 0;font-family:monospace;color:#1D1D1F;">' + _escHtml(locationSummary || 'Not reported') + '</td></tr>' +
    '        <tr><td style="padding:4px 0;color:#6E6E73;">Total Overlaps</td><td style="padding:4px 0;font-weight:700;color:#1D1D1F;">' + _escHtml(String(user.concurrentAlerts || 0)) + '</td></tr>' +
    '      </table>' +
    '    </div>' +
    '    <div style="display:flex;gap:10px;flex-wrap:wrap;">' +
          (adminUrl ? '<a href="' + _escHtml(adminUrl) + '" style="display:inline-block;background:#0071E3;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:999px;">Open Admin Console</a>' : '') +
          (sheetUrl ? '<a href="' + _escHtml(sheetUrl) + '" style="display:inline-block;background:#EDF9F1;color:#1D8348;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:999px;border:1px solid rgba(29,131,72,0.2);">Open Google Sheet Log</a>' : '') +
    '    </div>' +
    '  </div>' +
    '</div>';

  try {
    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      body: plain,
      htmlBody: html,
      name: 'KiLIFE V2 Watchdog'
    });
    return true;
  } catch (err) {
    if (throwOnError) {
      var rawMsg = err && err.message ? String(err.message) : String(err || 'Alert email failed');
      if (/permission|authoriz|scope|MailApp/i.test(rawMsg)) {
        throw new Error('Gmail alerts need one-time approval: open Apps Script Editor, run authorizeMonitoring(), and click Allow.');
      }
      throw new Error('Alert email failed: ' + rawMsg);
    }
    return false;
  }
}

function _flagConcurrentUseIfNeeded(cfg, user, liveArr) {
  if (!liveArr || liveArr.length < 2) return false;
  var key = String(user.username || '').toLowerCase();
  var throttleKey = CONC_PREFIX + key;
  try {
    var cache = CacheService.getScriptCache();
    if (cache.get(throttleKey) === '1') return false;
    cache.put(throttleKey, '1', 600); // record at most once every 10 minutes per user
  } catch (e) {}
  var stamp = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm');
  var fullTs = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
  user.concurrentAlerts = (user.concurrentAlerts || 0) + 1;
  user.lastConcurrentAt = stamp;
  _saveSingleUser(user);

  var devicesText = liveArr.map(function(d) {
    return d.label + (d.location ? ' (' + d.location + ')' : '');
  }).join(' + ').slice(0, 180);
  var locText = liveArr.map(function(d) { return d.location || ''; }).filter(Boolean).join(' vs ').slice(0, 120);

  _appendAuditEntry({
    ts: fullTs,
    username: user.username,
    name: (user.name || user.username) + ' (' + liveArr.length + ' devices live)',
    role: 'guest',
    event: 'concurrent',
    device: devicesText,
    location: locText || undefined
  });
  _appendSheetLog(
    cfg,
    [fullTs, 'MULTI-DEVICE', user.username, user.name || user.username, 'guest', devicesText, liveArr.length, locText || '-', 'Simultaneous active devices detected'],
    [fullTs, 'LIVE x' + liveArr.length + ' SIMULTANEOUS', user.username, user.name || user.username, devicesText, user.concurrentAlerts, locText || '-', user.singleSession ? '1-Session Lock ON' : 'Review / Consider 1-Session or Block']
  );
  _sendSharingAlertMail(cfg, user, 'LIVE ×' + liveArr.length + ' Simultaneous Devices', devicesText, liveArr.length, locText, false, false);
  return true;
}

function _flagMultiDeviceCountIfNeeded(cfg, user, deviceCount, deviceLabel, locationTag) {
  if (deviceCount < 3) return false;
  var fullTs = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
  var devicesText = (user.devices || []).slice(0, 5).map(function(d) {
    return d.label + (d.location ? ' (' + d.location + ')' : '');
  }).join(' | ').slice(0, 220);
  var locText = locationTag || (user.devices || []).map(function(d) { return d.location || ''; }).filter(Boolean).slice(0, 3).join(' | ');
  _appendSheetLog(
    cfg,
    [fullTs, 'NEW-DEVICE #' + deviceCount, user.username, user.name || user.username, 'guest', deviceLabel || '-', 1, locText || '-', deviceCount + ' distinct devices recorded'],
    [fullTs, deviceCount + ' DISTINCT DEVICES', user.username, user.name || user.username, devicesText, user.concurrentAlerts || 0, locText || '-', 'Review device list']
  );
  _sendSharingAlertMail(cfg, user, deviceCount + ' Distinct Devices Recorded', devicesText, 1, locText, false, false);
  return true;
}

// --- Brute-force lockout: after LOCK_MAX_FAILS failed tries, block that user for LOCK_WINDOW_MS ---
function _lockMap() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(LOCK_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) { return {}; }
}
function _saveLockMap(m) {
  try { PropertiesService.getScriptProperties().setProperty(LOCK_KEY, JSON.stringify(m)); } catch (e) {}
}
function _checkLock(username) {
  var key = String(username || '').trim().toLowerCase();
  if (!key) return { locked: false };
  var e = _lockMap()[key];
  var now = new Date().getTime();
  if (e && e.lockedUntil && e.lockedUntil > now) {
    var mins = Math.ceil((e.lockedUntil - now) / 60000);
    return { locked: true, message: 'Too many failed attempts. Try again in ' + mins + ' minute' + (mins === 1 ? '' : 's') + '.' };
  }
  return { locked: false };
}
function _registerFail(username) {
  var key = String(username || '').trim().toLowerCase();
  if (!key) return;
  var m = _lockMap();
  var now = new Date().getTime();
  var e = m[key] || { fails: 0, lockedUntil: 0 };
  if (e.lockedUntil && e.lockedUntil <= now) e = { fails: 0, lockedUntil: 0 };
  e.fails = (e.fails || 0) + 1;
  if (e.fails >= LOCK_MAX_FAILS) { e.lockedUntil = now + LOCK_WINDOW_MS; e.fails = 0; }
  m[key] = e;
  _saveLockMap(m);
}
function _clearFails(username) {
  var key = String(username || '').trim().toLowerCase();
  if (!key) return;
  var m = _lockMap();
  if (m[key]) { delete m[key]; _saveLockMap(m); }
}

function _userPropKey(username) {
  return USER_KEY_PREFIX + String(username || '').trim().toLowerCase();
}

function _saveSingleUser(user) {
  if (!user || !user.username) return;
  try {
    PropertiesService.getScriptProperties().setProperty(
      _userPropKey(user.username),
      JSON.stringify(user)
    );
  } catch (e) {}
}

function _getConfig() {
  const props = PropertiesService.getScriptProperties();
  const allProps = props.getProperties() || {};
  const raw = allProps[STORE_KEY];
  let cfg = null;
  if (raw) {
    try { cfg = JSON.parse(raw); } catch (e) {}
  }
  let needsSave = false;
  if (!cfg) {
    cfg = {
      adminUser: DEFAULT_ADMIN_USER,
      adminSalt: DEFAULT_ADMIN_SALT,
      adminCodeHash: DEFAULT_ADMIN_CODE_HASH,
      envSeedSig: ENV_SEED_SIG,
      requireCode: true,
      alertOnSharing: true,
      alertEmail: '',
      logSheetId: '',
      logSheetUrl: '',
      userIndex: [],
      users: []
    };
    needsSave = true;
  } else {
    if (!cfg.adminCodeHash) {
      // Migrate a legacy plaintext config to the hashed scheme, keeping existing guest users
      cfg.adminSalt = DEFAULT_ADMIN_SALT;
      cfg.adminCodeHash = DEFAULT_ADMIN_CODE_HASH;
      cfg.adminUser = cfg.adminUser || DEFAULT_ADMIN_USER;
      cfg.envSeedSig = ENV_SEED_SIG;
      delete cfg.adminCode;
      needsSave = true;
    } else if (cfg.envSeedSig !== ENV_SEED_SIG) {
      // Admin password in .env changed on redeploy — reset admin login, keep guest users
      cfg.adminUser = DEFAULT_ADMIN_USER;
      cfg.adminSalt = DEFAULT_ADMIN_SALT;
      cfg.adminCodeHash = DEFAULT_ADMIN_CODE_HASH;
      cfg.envSeedSig = ENV_SEED_SIG;
      delete cfg.adminCode;
      needsSave = true;
    }
    if (!cfg.adminUser) { cfg.adminUser = DEFAULT_ADMIN_USER; needsSave = true; }
    if (cfg.alertOnSharing === undefined) { cfg.alertOnSharing = true; }
  }

  // Automatic one-time migration from legacy single-key cfg.users[] -> per-user sharded keys
  if (Array.isArray(cfg.users) && cfg.users.length > 0 && !Array.isArray(cfg.userIndex)) {
    var migrated = cfg.users.map(function(u) {
      if (!u.username) {
        u.username = String(u.name || u.code || 'user').toLowerCase().replace(/[^a-z0-9._-]+/g, '');
      }
      return u;
    });
    cfg.users = migrated;
    cfg.userIndex = migrated.map(function(u) { return String(u.username || '').toLowerCase(); });
    _saveConfig(cfg);
    return cfg;
  }

  // Reconstruct cfg.users from per-user sharded keys (single batch read already done via getProperties)
  var shardedMap = {};
  Object.keys(allProps).forEach(function(k) {
    if (k.indexOf(USER_KEY_PREFIX) === 0) {
      try {
        var u = JSON.parse(allProps[k]);
        if (u && u.username) {
          shardedMap[String(u.username).toLowerCase()] = u;
        }
      } catch (e) {}
    }
  });

  var ordered = [];
  var seen = {};
  var indexList = Array.isArray(cfg.userIndex) ? cfg.userIndex : [];
  indexList.forEach(function(uname) {
    var lk = String(uname || '').toLowerCase();
    if (lk && shardedMap[lk] && !seen[lk]) {
      ordered.push(shardedMap[lk]);
      seen[lk] = true;
    }
  });
  Object.keys(shardedMap).forEach(function(lk) {
    if (!seen[lk]) {
      ordered.push(shardedMap[lk]);
      seen[lk] = true;
      needsSave = true;
    }
  });
  cfg.users = ordered;
  cfg.userIndex = ordered.map(function(u) { return String(u.username || '').toLowerCase(); });

  if (needsSave) {
    _saveConfig(cfg);
  }
  return cfg;
}

function _saveConfig(cfg) {
  const props = PropertiesService.getScriptProperties();
  const users = Array.isArray(cfg.users) ? cfg.users : [];
  const indexList = [];
  const keepKeys = {};
  const batch = {};

  users.forEach(function(u) {
    if (!u || !u.username) return;
    var lk = String(u.username).toLowerCase();
    var propKey = USER_KEY_PREFIX + lk;
    indexList.push(lk);
    keepKeys[propKey] = true;
    batch[propKey] = JSON.stringify(u);
  });

  var master = {
    adminUser: cfg.adminUser,
    adminSalt: cfg.adminSalt,
    adminCodeHash: cfg.adminCodeHash,
    envSeedSig: cfg.envSeedSig,
    requireCode: cfg.requireCode !== false,
    alertOnSharing: cfg.alertOnSharing !== false,
    alertEmail: cfg.alertEmail || '',
    logSheetId: cfg.logSheetId || '',
    logSheetUrl: cfg.logSheetUrl || '',
    userIndex: indexList
  };
  batch[STORE_KEY] = JSON.stringify(master);
  props.setProperties(batch, false);

  // Clean up any removed user shard keys
  try {
    var existingKeys = props.getKeys();
    for (var i = 0; i < existingKeys.length; i++) {
      var k = existingKeys[i];
      if (k.indexOf(USER_KEY_PREFIX) === 0 && !keepKeys[k]) {
        props.deleteProperty(k);
      }
    }
  } catch (e) {}
}

function _verifyCredentials(username, code, cfg, recordLastSeen, deviceId, deviceLabel, sessionId, locationTag) {
  const cleanUser = String(username || '').trim();
  const cleanCode = String(code || '').trim();

  if (!cfg.requireCode) {
    if (cleanUser.toLowerCase() === cfg.adminUser.toLowerCase() && _constEq(_hashCode(cleanCode, cfg.adminSalt), cfg.adminCodeHash)) {
      return { ok: true, role: 'admin', name: cfg.adminUser + ' (Admin)', username: cfg.adminUser, allowedModules: ALL_MODULES.slice() };
    }
    return { ok: true, role: 'guest', name: cleanUser || 'Visitor', username: cleanUser || 'visitor', allowedModules: ALL_MODULES.slice() };
  }

  if (!cleanUser || !cleanCode) {
    return { ok: false, error: 'Please enter both your User and Access Code.' };
  }

  if (cleanUser.toLowerCase() === cfg.adminUser.toLowerCase() && _constEq(_hashCode(cleanCode, cfg.adminSalt), cfg.adminCodeHash)) {
    return { ok: true, role: 'admin', name: cfg.adminUser + ' (Admin)', username: cfg.adminUser, allowedModules: ALL_MODULES.slice() };
  }

  const idx = (cfg.users || []).findIndex(function(u) {
    return (
      String(u.username || '').toLowerCase() === cleanUser.toLowerCase() ||
      String(u.name || '').toLowerCase() === cleanUser.toLowerCase()
    );
  });
  if (idx === -1) {
    return { ok: false, error: 'Invalid User or Access Code.' };
  }
  const user = cfg.users[idx];
  if (!_constEq(user.code, cleanCode)) {
    return { ok: false, error: 'Invalid User or Access Code.' };
  }
  if (!user.active) {
    return { ok: false, error: 'Your access has been revoked by the owner.' };
  }
  if (recordLastSeen) {
    user.lastSeen = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm');
    var devRes = _recordDeviceOnUser(user, deviceId, deviceLabel, sessionId, locationTag);
    _saveSingleUser(user);
    var liveArr = _upsertLiveDevice(user.username, deviceId, deviceLabel, locationTag);
    _flagConcurrentUseIfNeeded(cfg, user, liveArr);
    if (devRes.isNewDevice && devRes.deviceCount >= 3) {
      _flagMultiDeviceCountIfNeeded(cfg, user, devRes.deviceCount, deviceLabel, locationTag);
    }
  }
  return {
    ok: true,
    role: 'guest',
    name: user.name || user.username,
    username: user.username,
    code: user.code,
    allowedModules: _normalizeModules(user.allowedModules)
  };
}

function _safeWebAppUrl() {
  try {
    return ScriptApp.getService().getUrl() || '';
  } catch (e) {
    return '';
  }
}

function doGet(e) {
  const isAdminPanel = !!(e && e.parameter && (
    String(e.parameter.admin || '').toLowerCase() === '1' ||
    String(e.parameter.admin || '').toLowerCase() === 'true' ||
    String(e.parameter.panel || '').toLowerCase() === 'admin'
  ));
  if (isAdminPanel) {
    const adminTpl = HtmlService.createTemplateFromFile('Admin');
    adminTpl.webAppUrl = _safeWebAppUrl();
    return adminTpl.evaluate()
      .setTitle('KiLIFE V2 — Admin Control Center')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  }
  const tpl = HtmlService.createTemplateFromFile('Index');
  tpl.urlUser = (e && e.parameter && e.parameter.user) ? String(e.parameter.user).trim() : '';
  tpl.urlKey = (e && e.parameter && e.parameter.key) ? String(e.parameter.key).trim() : '';
  tpl.webAppUrl = _safeWebAppUrl();
  return tpl.evaluate()
    .setTitle('KiLIFE V2 — Construction Cost Estimator')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/**
 * Initial gate check: validates credentials on Google's server and returns
 * CSS payload + JS chunk count ONLY when authorized.
 */
function verifyAndLoadEstimator(username, code, deviceId, deviceLabel, sessionId, locationTag) {
  const cfg = _getConfig();
  const lock = _checkLock(username);
  if (lock.locked) {
    return { ok: false, error: lock.message, requireCode: cfg.requireCode, lockedOut: true };
  }
  const res = _verifyCredentials(username, code, cfg, true, deviceId, deviceLabel, sessionId, locationTag);
  _recordAudit(cfg, username, res, deviceLabel, locationTag);
  const attempted = String(username || '').trim() && String(code || '').trim();
  if (res.ok) { _clearFails(username); } else if (attempted) { _registerFail(username); }
  if (!res.ok) {
    return { ok: false, error: res.error, requireCode: cfg.requireCode };
  }
  const cssB64 = HtmlService.createHtmlOutputFromFile('StylePayload').getContent().trim();
  // Issue a short-lived (120s) server-side token so fetching the 10 JS chunks
  // doesn't re-run 8,000 SHA-256 rounds on every chunk RPC.
  var loadToken = '';
  try {
    loadToken = _sha256Hex(Utilities.getUuid() + ':' + _randSalt() + ':' + new Date().getTime());
    CacheService.getScriptCache().put('KILIFE_V2_LOAD_' + loadToken, '1', 120);
  } catch (e) {
    loadToken = '';
  }
  return {
    ok: true,
    role: res.role,
    name: res.name,
    username: res.username,
    requireCode: cfg.requireCode,
    allowedModules: res.allowedModules || ALL_MODULES.slice(),
    cssB64: cssB64,
    chunkCount: PAYLOAD_CHUNK_COUNT,
    loadToken: loadToken,
    webAppUrl: _safeWebAppUrl(),
    adminData: res.role === 'admin' ? _publicConfig(cfg) : null
  };
}

/**
 * Serves an individual Base64 JS chunk ONLY after verifying a valid short-lived
 * server loadToken (or falling back to full credential verification).
 */
function getEstimatorChunk(username, code, index, loadToken) {
  var authorized = false;
  if (loadToken && typeof loadToken === 'string' && loadToken.length >= 32) {
    try {
      authorized = CacheService.getScriptCache().get('KILIFE_V2_LOAD_' + loadToken) === '1';
    } catch (e) {}
  }
  if (!authorized) {
    const cfg = _getConfig();
    const res = _verifyCredentials(username, code, cfg, false);
    if (!res.ok) {
      throw new Error(res.error || 'Unauthorized');
    }
  }
  const idx = Math.floor(Number(index));
  if (isNaN(idx) || idx < 0 || idx >= PAYLOAD_CHUNK_COUNT) {
    throw new Error('Invalid chunk index');
  }
  return HtmlService.createHtmlOutputFromFile('Payload_' + idx).getContent().trim();
}

/**
 * Fast re-verification when unlocking after clicking Lock inside the loaded app.
 */
function verifyAccessOnly(username, code, deviceId, deviceLabel, sessionId, locationTag) {
  const cfg = _getConfig();
  const lock = _checkLock(username);
  if (lock.locked) {
    return { ok: false, error: lock.message, requireCode: cfg.requireCode, lockedOut: true };
  }
  const res = _verifyCredentials(username, code, cfg, true, deviceId, deviceLabel, sessionId, locationTag);
  _recordAudit(cfg, username, res, deviceLabel, locationTag);
  const attempted = String(username || '').trim() && String(code || '').trim();
  if (res.ok) { _clearFails(username); } else if (attempted) { _registerFail(username); }
  if (!res.ok) {
    return { ok: false, error: res.error, requireCode: cfg.requireCode };
  }
  return {
    ok: true,
    role: res.role,
    name: res.name,
    username: res.username,
    requireCode: cfg.requireCode,
    allowedModules: res.allowedModules || ALL_MODULES.slice(),
    adminData: res.role === 'admin' ? _publicConfig(cfg) : null
  };
}

/**
 * Lightweight guest session heartbeat (~15ms, no SHA-256).
 * Tracks live active devices, flags simultaneous multi-device use,
 * auto-locks blocked guests, and enforces optional singleSession mode.
 */
function pingSession(username, code, deviceId, deviceLabel, sessionId, locationTag) {
  const cfg = _getConfig();
  if (!cfg.requireCode) return { ok: true, liveCount: 1 };
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  const idx = (cfg.users || []).findIndex(function(u) {
    return String(u.username || '').toLowerCase() === cleanUser;
  });
  if (idx === -1) {
    return { ok: false, revoked: true, error: 'Your access was removed by the owner.' };
  }
  const user = cfg.users[idx];
  if (!_constEq(user.code, cleanCode) || !user.active) {
    return { ok: false, revoked: true, error: 'Your access has been revoked by the owner.' };
  }
  if (locationTag && _backfillDeviceLocation(user, deviceId, locationTag)) {
    _saveSingleUser(user);
  }
  const liveArr = _upsertLiveDevice(user.username, deviceId, deviceLabel, locationTag);
  _flagConcurrentUseIfNeeded(cfg, user, liveArr);

  var singleDeviceMismatch = user.activeDeviceId && deviceId
    ? String(user.activeDeviceId) !== String(deviceId)
    : !!(user.activeSessionId && sessionId && String(user.activeSessionId) !== String(sessionId));

  if (user.singleSession && singleDeviceMismatch) {
    var kickTs = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
    _appendAuditEntry({
      ts: kickTs,
      username: user.username,
      name: (user.name || user.username) + ' (auto-locked)',
      role: 'guest',
      event: 'kicked',
      device: String(deviceLabel || '').slice(0, 80),
      location: String(locationTag || '').slice(0, 72) || undefined
    });
    _appendSheetLog(
      cfg,
      [kickTs, 'KICKED', user.username, user.name || user.username, 'guest', deviceLabel || '-', liveArr.length, locationTag || '-', 'Older device locked by 1-Session policy'],
      null
    );
    return {
      ok: false,
      kicked: true,
      error: 'This account was opened on another device. Only 1 active session is allowed.',
      liveCount: liveArr.length
    };
  }
  return { ok: true, liveCount: liveArr.length };
}

function _escHtml(str) {
  return String(str || '').replace(/[&<>"']/g, function(ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
  });
}

function _recordEmailAudit(cfg, username, displayName, toEmail) {
  var ts = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
  var entry = {
    ts: ts,
    username: username,
    name: (displayName || username) + ' → ' + toEmail,
    role: 'guest',
    event: 'emailed'
  };
  _appendAuditEntry(entry);
  _appendSheetLog(
    cfg,
    [ts, 'EMAILED', username, displayName || username, 'guest', '-', 0, '-', 'Sent credentials to ' + toEmail],
    null
  );
}

function _moduleLabelsText(mods) {
  var normalized = _normalizeModules(mods);
  if (normalized.length === ALL_MODULES.length) {
    return 'Full Access (All 7 Modules)';
  }
  var map = {
    calculators: 'Calculators',
    plans: 'Plans Studio',
    boq: 'Project BOQ',
    bom: 'Material BOM',
    cutting: 'Cutting List',
    nscp: 'NSCP Check',
    prices: 'Price Book'
  };
  return normalized.map(function(m) { return map[m] || m; }).join(', ');
}

function _sendCredentialsMail(userObj, toEmail, customNote) {
  var webAppUrl = _safeWebAppUrl();
  var magicUrl = webAppUrl
    ? webAppUrl + '?user=' + encodeURIComponent(userObj.username) + '&key=' + encodeURIComponent(userObj.code)
    : '';
  var recipientName = userObj.name || userObj.username;
  var modulesText = _moduleLabelsText(userObj.allowedModules);
  var note = String(customNote || '').trim();

  var plainLines = [
    'Hi ' + recipientName + ',',
    '',
    note || 'You have been granted access to KiLIFE V2 — Philippine Construction Cost Estimator.',
    '',
    'Your Sign-In Credentials:',
    '  User:        ' + userObj.username,
    '  Access Code: ' + userObj.code,
    '  Modules:     ' + modulesText,
    ''
  ];
  if (magicUrl) {
    plainLines.push('1-Click Sign-In Link:');
    plainLines.push(magicUrl);
    plainLines.push('');
    plainLines.push('Or open directly: ' + webAppUrl);
    plainLines.push('');
  }
  plainLines.push('Your projects and uploaded PDF plans stay 100% local in your browser (export .kilife.json anytime to save or transfer).');
  plainLines.push('Please keep your access code private.');

  var htmlBody =
    '<div style="background:#F5F5F7;padding:28px 16px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Inter,Arial,sans-serif;color:#1D1D1F;">' +
    '  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:20px;padding:28px;border:1px solid rgba(0,0,0,0.08);">' +
    '    <div style="display:flex;align-items:center;gap:10px;margin-bottom:18px;">' +
    '      <div style="display:inline-block;background:#0071E3;color:#FFFFFF;font-weight:700;font-size:13px;padding:6px 12px;border-radius:10px;letter-spacing:-0.01em;">KiLIFE V2 Estimator</div>' +
    '    </div>' +
    '    <h2 style="margin:0 0 8px;font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#1D1D1F;">Hi ' + _escHtml(recipientName) + ',</h2>' +
    '    <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#515154;">' +
           _escHtml(note || 'You have been granted access to KiLIFE V2 — Philippine Construction Cost Estimator (Buildings & DPWH Roads).') +
    '    </p>' +
    '    <div style="background:#F5F5F7;border-radius:14px;padding:16px 18px;margin-bottom:20px;border:1px solid rgba(0,0,0,0.06);">' +
    '      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#86868B;margin-bottom:10px;">Your Access Credentials</div>' +
    '      <table style="width:100%;border-collapse:collapse;font-size:13px;">' +
    '        <tr><td style="padding:5px 0;color:#6E6E73;width:110px;">User</td><td style="padding:5px 0;font-family:monospace;font-weight:700;color:#1D1D1F;">' + _escHtml(userObj.username) + '</td></tr>' +
    '        <tr><td style="padding:5px 0;color:#6E6E73;">Access Code</td><td style="padding:5px 0;"><span style="display:inline-block;background:#FFFFFF;border:1px solid rgba(0,0,0,0.08);border-radius:7px;padding:3px 9px;font-family:monospace;font-weight:700;color:#0071E3;">' + _escHtml(userObj.code) + '</span></td></tr>' +
    '        <tr><td style="padding:5px 0;color:#6E6E73;">Allowed Modules</td><td style="padding:5px 0;color:#1D1D1F;font-weight:500;">' + _escHtml(modulesText) + '</td></tr>' +
    '      </table>' +
    '    </div>' +
    (magicUrl
      ? '    <div style="text-align:center;margin:22px 0 14px;">' +
        '      <a href="' + _escHtml(magicUrl) + '" style="display:inline-block;background:#0071E3;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;padding:11px 24px;border-radius:999px;">Open KiLIFE V2 Estimator</a>' +
        '    </div>' +
        '    <p style="margin:0 0 18px;text-align:center;font-size:11px;color:#86868B;word-break:break-all;">Direct link: <a href="' + _escHtml(webAppUrl) + '" style="color:#0071E3;text-decoration:none;">' + _escHtml(webAppUrl) + '</a></p>'
      : '') +
    '    <div style="border-top:1px solid rgba(0,0,0,0.07);padding-top:14px;font-size:11px;line-height:1.5;color:#86868B;">' +
    '      All projects and PDF plans stay 100% private in your local browser (save/resume anytime with .kilife.json). Please keep your access code private.' +
    '    </div>' +
    '  </div>' +
    '</div>';

  try {
    MailApp.sendEmail({
      to: toEmail,
      subject: 'Your KiLIFE V2 Estimator Access Credentials',
      body: plainLines.join('\\n'),
      htmlBody: htmlBody,
      name: 'KiLIFE V2 Estimator'
    });
  } catch (err) {
    var rawMsg = err && err.message ? String(err.message) : String(err || 'Failed to send email');
    if (/permission|authoriz|scope|MailApp/i.test(rawMsg)) {
      throw new Error('Gmail sending needs one-time approval: open Apps Script Editor, run authorizeEmailSending(), and click Allow.');
    }
    throw new Error('Email send failed: ' + rawMsg);
  }
}

/**
 * One-time helper: run this once inside the Apps Script Editor to approve
 * Gmail sending (MailApp) + Google Sheets logging (SpreadsheetApp) on your account.
 */
function authorizeMonitoring() {
  var quota = MailApp.getRemainingDailyQuota();
  var ownerEmail = _safeOwnerEmail();
  var activeCheck = SpreadsheetApp.getActive();
  Logger.log('Monitoring authorized! Owner: ' + ownerEmail + ', Remaining daily Gmail quota: ' + quota + ', ActiveSheet: ' + (activeCheck ? activeCheck.getName() : 'none'));
  return { ok: true, ownerEmail: ownerEmail, remainingDailyQuota: quota };
}

/**
 * Legacy alias kept for convenience: authorizes Gmail sending.
 */
function authorizeEmailSending() {
  return authorizeMonitoring();
}

/**
 * Owner Admin CRUD: get, addUser, sendUserEmail, setUserModules, toggleUser, removeUser, setRequireCode, clearAudit, setAdminCreds
 */
function adminUpdateAccess(adminUser, adminCode, action, payload) {
  const cfg = _getConfig();
  const lock = _checkLock(adminUser);
  if (lock.locked) {
    throw new Error(lock.message);
  }
  if (
    String(adminUser || '').trim().toLowerCase() !== cfg.adminUser.toLowerCase() ||
    !_constEq(_hashCode(String(adminCode || '').trim(), cfg.adminSalt), cfg.adminCodeHash)
  ) {
    if (String(adminUser || '').trim() && String(adminCode || '').trim()) {
      _registerFail(adminUser);
      _recordAudit(cfg, adminUser, { ok: false, error: 'Unauthorized admin credentials.' }, 'Admin Console', '');
    }
    throw new Error('Unauthorized admin credentials.');
  }
  _clearFails(adminUser);
  payload = payload || {};
  if (action === 'get') {
    return _publicConfig(cfg);
  } else if (action === 'addUser') {
    const username = String(payload.username || '').trim().replace(/\\s+/g, '');
    const name = String(payload.name || '').trim() || username;
    const email = String(payload.email || '').trim();
    const code = String(payload.code || '').trim();
    if (!username || !code) throw new Error('User and Access Code are both required.');
    if (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
      throw new Error('Please enter a valid recipient email address.');
    }
    if (username.toLowerCase() === cfg.adminUser.toLowerCase()) {
      throw new Error('Cannot use the admin username for a guest.');
    }
    const existing = cfg.users.find(function(u) {
      return String(u.username || '').toLowerCase() === username.toLowerCase();
    });
    const parsedModules = Array.isArray(payload.allowedModules)
      ? _normalizeModules(payload.allowedModules)
      : null;
    if (existing) {
      existing.name = name;
      existing.code = code;
      existing.active = true;
      if (email) existing.email = email;
      if (parsedModules) existing.allowedModules = parsedModules;
    } else {
      const newRec = {
        username: username,
        name: name,
        code: code,
        active: true,
        createdAt: Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm'),
        lastSeen: '',
        allowedModules: parsedModules || ALL_MODULES.slice()
      };
      if (email) newRec.email = email;
      cfg.users.unshift(newRec);
    }
  } else if (action === 'sendUserEmail') {
    const emailTarget = String(payload.username || '').trim().toLowerCase();
    const uEmail = cfg.users.find(function(x) { return String(x.username || '').toLowerCase() === emailTarget; });
    if (!uEmail) throw new Error('User not found.');
    if (!uEmail.active) throw new Error('Unblock this user before emailing credentials.');
    const resolvedEmail = String(payload.email || uEmail.email || '').trim();
    if (!resolvedEmail || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(resolvedEmail)) {
      throw new Error('Please enter a valid recipient email address.');
    }
    _sendCredentialsMail(uEmail, resolvedEmail, payload.note || '');
    uEmail.email = resolvedEmail;
    uEmail.lastEmailedAt = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm');
    _recordEmailAudit(cfg, uEmail.username, uEmail.name, resolvedEmail);
  } else if (action === 'setUserModules') {
    const target = String(payload.username || '').trim().toLowerCase();
    const u = cfg.users.find(function(x) { return String(x.username || '').toLowerCase() === target; });
    if (!u) throw new Error('User not found.');
    u.allowedModules = _normalizeModules(payload.allowedModules);
  } else if (action === 'clearUserDevices') {
    const target = String(payload.username || '').trim().toLowerCase();
    const u = cfg.users.find(function(x) { return String(x.username || '').toLowerCase() === target; });
    if (!u) throw new Error('User not found.');
    u.devices = [];
    u.concurrentAlerts = 0;
    delete u.lastConcurrentAt;
    delete u.activeDeviceId;
    delete u.activeSessionId;
    try { CacheService.getScriptCache().remove(LIVE_PREFIX + u.username.toLowerCase()); } catch (e) {}
  } else if (action === 'setUserSingleSession') {
    const target = String(payload.username || '').trim().toLowerCase();
    const u = cfg.users.find(function(x) { return String(x.username || '').toLowerCase() === target; });
    if (!u) throw new Error('User not found.');
    u.singleSession = !!payload.singleSession;
  } else if (action === 'setMonitoringSettings') {
    if ('alertOnSharing' in payload) {
      cfg.alertOnSharing = !!payload.alertOnSharing;
    }
    if ('alertEmail' in payload) {
      var ae = String(payload.alertEmail || '').trim();
      if (ae && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(ae)) {
        throw new Error('Please enter a valid alert email address.');
      }
      cfg.alertEmail = ae;
    }
    if ('logSheetId' in payload) {
      var rawSid = String(payload.logSheetId || '').trim();
      if (!rawSid) {
        cfg.logSheetId = '';
        cfg.logSheetUrl = '';
      } else {
        var sid = _extractSheetId(rawSid);
        if (!sid) throw new Error('Paste a valid Google Sheets URL or Spreadsheet ID.');
        // Verify we can open & initialize tabs right away
        var tmpCfg = { logSheetId: sid };
        _appendSheetLog(
          tmpCfg,
          [Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss'), 'LINKED', cfg.adminUser, cfg.adminUser + ' (Admin)', 'admin', 'Admin Console', 0, '-', 'Connected Google Sheet log'],
          null,
          true
        );
        cfg.logSheetId = sid;
        cfg.logSheetUrl = 'https://docs.google.com/spreadsheets/d/' + sid + '/edit';
      }
    }
  } else if (action === 'createLogSheet') {
    var created = _createPrivateLogSheet();
    cfg.logSheetId = created.id;
    cfg.logSheetUrl = created.url;
    _appendSheetLog(
      cfg,
      [Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss'), 'CREATED', cfg.adminUser, cfg.adminUser + ' (Admin)', 'admin', 'Admin Console', 0, '-', 'Private KiLIFE V2 Activity & Sharing Log initialized'],
      null,
      false
    );
  } else if (action === 'testMonitoringAlert') {
    var testTs = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd HH:mm:ss');
    var testUser = { username: 'test-alert', name: 'Test Sharing Watch', concurrentAlerts: 1 };
    if (cfg.logSheetId) {
      _appendSheetLog(
        cfg,
        [testTs, 'TEST', cfg.adminUser, 'Admin Test', 'admin', 'Admin Console', 0, '-', 'Test log row verified'],
        [testTs, 'TEST ALERT', 'test-alert', 'Test Sharing Watch', 'Windows · Chrome + Android · Chrome', 1, 'Manila, PH', 'Verified OK'],
        true
      );
    }
    if (cfg.alertOnSharing !== false) {
      _sendSharingAlertMail(
        cfg,
        testUser,
        'TEST ALERT — Watchdog Active',
        'Windows · Chrome (Test PC) + Android · Chrome (Test Phone)',
        2,
        'Manila, PH (Test)',
        true,
        true
      );
    }
    _appendAuditEntry({
      ts: testTs,
      username: cfg.adminUser,
      name: 'Monitoring Test Verified',
      role: 'admin',
      event: 'login',
      device: 'Admin Console'
    });
  } else if (action === 'toggleUser') {
    const target = String(payload.username || '').trim().toLowerCase();
    const u = cfg.users.find(function(x) { return String(x.username || '').toLowerCase() === target; });
    if (u) u.active = !u.active;
  } else if (action === 'removeUser') {
    const target = String(payload.username || '').trim().toLowerCase();
    cfg.users = cfg.users.filter(function(x) { return String(x.username || '').toLowerCase() !== target; });
  } else if (action === 'setRequireCode') {
    cfg.requireCode = !!payload.requireCode;
  } else if (action === 'clearAudit') {
    try {
      var pAud = PropertiesService.getScriptProperties();
      pAud.deleteProperty(AUDIT_KEY);
      pAud.deleteProperty(AUDIT_KEY_2);
    } catch (e) {}
  } else if (action === 'setAdminCreds') {
    const nextUser = String(payload.newAdminUser || '').trim();
    const nextCode = String(payload.newAdminCode || '').trim();
    if (nextUser.length < 2) throw new Error('Admin user must be at least 2 characters.');
    if (nextCode.length < 4) throw new Error('Admin code must be at least 4 characters.');
    cfg.adminUser = nextUser;
    cfg.adminSalt = _randSalt();
    cfg.adminCodeHash = _hashCode(nextCode, cfg.adminSalt);
    delete cfg.adminCode;
  }
  _saveConfig(cfg);
  return _publicConfig(cfg);
}
`;

fs.writeFileSync(path.join(GAS_OUT, 'Code.gs'), codeGs, 'utf8');

const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#F5F5F7" />
  <title>KiLIFE V2 — Construction Cost Estimator</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400;14..32,500;14..32,600;14..32,700&family=JetBrains+Mono:wght@400;500;600&display=swap"
    rel="stylesheet"
  />
  <style id="kilife-shell-gate-style">
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #F5F5F7;
      color: #1D1D1F;
      font-family: -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    #gas-gate {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
    }
    .gate-card {
      width: 100%;
      max-width: 410px;
      background: #FFFFFF;
      border-radius: 26px;
      padding: 28px;
      box-shadow: 0 24px 60px -14px rgba(0,0,0,0.16), 0 0 0 1px rgba(0,0,0,0.06);
    }
    .brand-row { display: flex; align-items: center; gap: 14px; }
    .brand-icon {
      width: 44px; height: 44px; border-radius: 14px; flex-shrink: 0;
      background: linear-gradient(180deg, #0077ED 0%, #005CC5 100%);
      color: #fff; display: flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 12px rgba(0,113,227,0.34), inset 0 1px 0 rgba(255,255,255,0.28);
    }
    .title-row { display: flex; align-items: center; gap: 8px; }
    .title-row h1 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
    .badge {
      background: #EEF5FF; color: #0071E3; border-radius: 999px;
      padding: 2px 8px; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
    }
    .sub { margin: 3px 0 0; font-size: 12px; color: #6E6E73; }
    form { margin-top: 22px; display: flex; flex-direction: column; gap: 14px; }
    label { display: flex; flex-direction: column; gap: 6px; }
    label span { font-size: 12px; font-weight: 600; color: #1D1D1F; }
    input[type="text"], input[type="password"] {
      width: 100%; border-radius: 12px; border: 1px solid rgba(0,0,0,0.13);
      background: #fff; padding: 10px 14px; font-size: 14px; color: #1D1D1F;
      outline: none; transition: border-color .15s, box-shadow .15s;
    }
    input:focus { border-color: #0071E3; box-shadow: 0 0 0 3px rgba(0,113,227,0.16); }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .chk { flex-direction: row; align-items: center; gap: 6px; font-size: 12px; color: #515154; cursor: pointer; }
    .chk input { width: auto; }
    #gas-status { min-height: 18px; font-size: 12px; font-weight: 500; color: #6E6E73; }
    #gas-status.err { color: #D70015; }
    button[type="submit"] {
      border: 0; border-radius: 999px; background: #0071E3; color: #fff;
      font-size: 14px; font-weight: 600; padding: 11px 20px; cursor: pointer;
      box-shadow: 0 4px 14px rgba(0,113,227,0.34); transition: background .15s, opacity .15s;
    }
    button[type="submit"]:hover { background: #0062C4; }
    button[type="submit"]:disabled { opacity: 0.55; cursor: not-allowed; }
    .foot {
      margin: 20px 0 0; padding-top: 14px; border-top: 1px solid rgba(0,0,0,0.06);
      text-align: center; font-size: 11px; color: #86868B; line-height: 1.5;
    }
  </style>
</head>
<body>
  <div id="gas-gate">
    <div class="gate-card">
      <div class="brand-row">
        <div class="brand-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>
          </svg>
        </div>
        <div>
          <div class="title-row">
            <h1>KiLIFE V2</h1>
            <span class="badge">Estimator</span>
          </div>
          <p class="sub">Enter your User and Access Code to open the estimator.</p>
        </div>
      </div>

      <form id="gas-gate-form">
        <label>
          <span>User</span>
          <input id="gas-user" type="text" placeholder="Enter your username" autocomplete="username" />
        </label>
        <label>
          <span>Access Code</span>
          <input id="gas-code" type="password" placeholder="Enter your access code" autocomplete="current-password" />
        </label>
        <div class="row-between">
          <label class="chk">
            <input id="gas-show" type="checkbox" />
            <span>Show code</span>
          </label>
        </div>
        <div id="gas-status">Checking access…</div>
        <button id="gas-submit" type="submit">Unlock Estimator</button>
      </form>

      <p class="foot">
        KiLIFE V2 Estimator · Created by Nikko Quilay.<br />
        Request a User &amp; Access Code from the owner if you don't have one.
      </p>
    </div>
  </div>

  <div id="root"></div>

  <script>
    (function() {
      var URL_USER = <?!= JSON.stringify(String(urlUser || '')).replace(/</g, '\\\\u003c') ?>;
      var URL_KEY = <?!= JSON.stringify(String(urlKey || '')).replace(/</g, '\\\\u003c') ?>;
      var WEB_APP_URL = <?!= JSON.stringify(String(webAppUrl || '')).replace(/</g, '\\\\u003c') ?>;
      var LS_USER_KEY = 'kilife.v2.access.user.v1';
      var LS_CODE_KEY = 'kilife.v2.access.code.v1';
      var LS_DEV_KEY = 'kilife.v2.device.id.v1';
      var SS_LOC_KEY = 'kilife.v2.device.loc.v1';

      var sLS = {
        get: function(k) { try { return window.localStorage.getItem(k) || ''; } catch (e) { return ''; } },
        set: function(k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
      };
      var sSS = {
        get: function(k) { try { return window.sessionStorage.getItem(k) || ''; } catch (e) { return ''; } },
        set: function(k, v) { try { window.sessionStorage.setItem(k, v); } catch (e) {} }
      };

      // Non-blocking approximate City + ISP lookup (cached per session, 1.2s cap, silent if blocked)
      (function warmLoc() {
        if (sSS.get(SS_LOC_KEY) || typeof fetch !== 'function') return;
        try {
          var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          var timer = ctrl ? setTimeout(function() { ctrl.abort(); }, 1200) : 0;
          fetch('https://ipwho.is/', ctrl ? { signal: ctrl.signal } : {})
            .then(function(r) { return r.ok ? r.json() : null; })
            .then(function(d) {
              if (!d || d.success === false) return;
              var place = [d.city, d.country_code].filter(Boolean).join(', ');
              var rawIsp = String((d.connection && (d.connection.isp || d.connection.org)) || '').trim();
              var isp = rawIsp.replace(/\\s+(Inc\\.?|Corp\\.?|Corporation|Ltd\\.?|Co\\.?)$/i, '').slice(0, 28);
              var tag = [place, isp].filter(Boolean).join(' · ').slice(0, 72);
              if (tag) sSS.set(SS_LOC_KEY, tag);
            })
            .catch(function() {})
            .finally(function() { if (timer) clearTimeout(timer); });
        } catch (e) {}
      })();

      function randTok(prefix) {
        var chars = 'abcdefghjkmnpqrstuvwxyz23456789';
        var out = '';
        for (var i = 0; i < 10; i++) out += chars[Math.floor(Math.random() * chars.length)];
        return prefix + '_' + out;
      }

      var DEVICE_ID = sLS.get(LS_DEV_KEY);
      if (!DEVICE_ID) {
        DEVICE_ID = randTok('dev');
        sLS.set(LS_DEV_KEY, DEVICE_ID);
      }
      var TAB_SESSION_ID = randTok('ses');
      var DEVICE_LABEL = (function() {
        var ua = String(navigator.userAgent || '');
        var os = /Windows/i.test(ua) ? 'Windows' : /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Android/i.test(ua) ? 'Android' : /Mac OS X|Macintosh/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : 'Other OS';
        var br = /Edg\\//i.test(ua) ? 'Edge' : /OPR\\//i.test(ua) ? 'Opera' : /Chrome\\//i.test(ua) ? 'Chrome' : /Firefox\\//i.test(ua) ? 'Firefox' : /Safari\\//i.test(ua) ? 'Safari' : 'Browser';
        var sw = screen && screen.width ? screen.width : 0;
        var sh = screen && screen.height ? screen.height : 0;
        return (sw && sh) ? (os + ' · ' + br + ' · ' + sw + '×' + sh) : (os + ' · ' + br);
      })();

      var gateEl = document.getElementById('gas-gate');
      var formEl = document.getElementById('gas-gate-form');
      var userEl = document.getElementById('gas-user');
      var codeEl = document.getElementById('gas-code');
      var showEl = document.getElementById('gas-show');
      var statusEl = document.getElementById('gas-status');
      var submitEl = document.getElementById('gas-submit');

      showEl.addEventListener('change', function() {
        codeEl.type = showEl.checked ? 'text' : 'password';
      });

      function decodeB64Utf8(b64) {
        var bin = atob(b64);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8').decode(bytes);
      }

      function fetchChunk(u, c, idx, loadToken) {
        return new Promise(function(resolve, reject) {
          google.script.run
            .withSuccessHandler(resolve)
            .withFailureHandler(reject)
            .getEstimatorChunk(u, c, idx, loadToken || '');
        });
      }

      function showFatalError(msg) {
        var rootEl = document.getElementById('root');
        if (!rootEl || rootEl.childElementCount > 0) return;
        rootEl.innerHTML =
          '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#F5F5F7;font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif;">' +
          '<div style="max-width:460px;width:100%;background:#fff;border-radius:20px;padding:24px;box-shadow:0 16px 40px rgba(0,0,0,0.12);border:1px solid rgba(0,0,0,0.08);">' +
          '<h2 style="margin:0 0 8px;font-size:16px;color:#D70015;">KiLIFE V2 failed to start</h2>' +
          '<p style="margin:0 0 12px;font-size:12px;color:#515154;">Please copy this error or reload the page:</p>' +
          '<pre style="margin:0 0 14px;padding:10px;border-radius:10px;background:#F5F5F7;font-size:11px;white-space:pre-wrap;word-break:break-word;">' +
          String(msg || 'Unknown startup error').replace(/[<>&]/g, function(ch) { return ({'<':'&lt;','>':'&gt;','&':'&amp;'})[ch]; }) +
          '</pre>' +
          '<button onclick="window.location.reload()" style="border:0;border-radius:999px;background:#0071E3;color:#fff;padding:8px 16px;font-size:12px;font-weight:600;cursor:pointer;">Reload</button>' +
          '</div></div>';
      }

      window.addEventListener('error', function(ev) {
        showFatalError(ev && (ev.message || (ev.error && ev.error.stack)) ? (ev.message + (ev.error && ev.error.stack ? '\\n' + ev.error.stack : '')) : 'Script error');
      });
      window.addEventListener('unhandledrejection', function(ev) {
        var r = ev && ev.reason;
        showFatalError(r && r.stack ? r.stack : String(r || 'Unhandled promise rejection'));
      });

      function mountApp(res, usedUser, usedCode, allJsB64) {
        var decodedCss = res.cssB64 ? decodeB64Utf8(res.cssB64) : '';
        var decodedJs = decodeB64Utf8(allJsB64);

        if (decodedCss) {
          var styleEl = document.createElement('style');
          styleEl.textContent = decodedCss;
          document.head.appendChild(styleEl);
        }
        window.__KILIFE_V2_BOOT__ = {
          mode: 'gas',
          session: {
            username: res.username || usedUser,
            code: usedCode,
            name: res.name || res.username || 'Visitor',
            role: res.role || 'guest',
            allowedModules: Array.isArray(res.allowedModules) ? res.allowedModules : null,
            sessionId: TAB_SESSION_ID
          },
          requireCode: res.requireCode !== false,
          adminData: res.adminData || null,
          webAppUrl: res.webAppUrl || WEB_APP_URL || ''
        };

        var shellStyle = document.getElementById('kilife-shell-gate-style');
        if (shellStyle) shellStyle.remove();
        gateEl.remove();

        var scriptEl = document.createElement('script');
        scriptEl.textContent = decodedJs;
        document.body.appendChild(scriptEl);
      }

      function tryUnlock(u, c, isAuto) {
        submitEl.disabled = true;
        statusEl.className = '';
        statusEl.textContent = isAuto ? 'Verifying access…' : 'Checking credentials…';

        google.script.run
          .withSuccessHandler(function(res) {
            if (!res || !res.ok) {
              submitEl.disabled = false;
              statusEl.className = 'err';
              statusEl.textContent =
                isAuto && !u && !c ? '' : (res && res.error ? res.error : 'Access denied.');
              return;
            }
            if (u && c) {
              sLS.set(LS_USER_KEY, u);
              sLS.set(LS_CODE_KEY, c);
            }
            var total = res.chunkCount || 0;
            var loadToken = res.loadToken || '';
            var loaded = 0;
            statusEl.className = '';
            statusEl.textContent = 'Authorized! Loading KiLIFE V2 (0/' + total + ')…';

            var promises = [];
            for (var i = 0; i < total; i++) {
              (function(idx) {
                promises.push(
                  fetchChunk(u, c, idx, loadToken).then(function(chunk) {
                    loaded++;
                    statusEl.textContent = 'Authorized! Loading KiLIFE V2 (' + loaded + '/' + total + ')…';
                    return chunk;
                  })
                );
              })(i);
            }

            Promise.all(promises)
              .then(function(parts) {
                mountApp(res, u, c, parts.join(''));
              })
              .catch(function(err) {
                submitEl.disabled = false;
                statusEl.className = 'err';
                statusEl.textContent = 'Failed loading app bundle: ' + (err && err.message ? err.message : err);
              });
          })
          .withFailureHandler(function(err) {
            submitEl.disabled = false;
            statusEl.className = 'err';
            statusEl.textContent = 'Server error: ' + (err && err.message ? err.message : err);
          })
          .verifyAndLoadEstimator(u, c, DEVICE_ID, DEVICE_LABEL, TAB_SESSION_ID, sSS.get(SS_LOC_KEY) || '');
      }

      formEl.addEventListener('submit', function(e) {
        e.preventDefault();
        tryUnlock(userEl.value.trim(), codeEl.value.trim(), false);
      });

      function stripMagicLinkParams() {
        try {
          if (window.google && google.script && google.script.history && typeof google.script.history.replace === 'function') {
            google.script.history.replace(null, {}, '');
          }
        } catch (e) {}
        try {
          if (window.history && typeof window.history.replaceState === 'function') {
            var sp = new URLSearchParams(window.location.search || '');
            if (sp.has('user') || sp.has('key')) {
              sp.delete('user');
              sp.delete('key');
              var qs = sp.toString();
              var nextUrl = window.location.pathname + (qs ? ('?' + qs) : '') + (window.location.hash || '');
              window.history.replaceState(null, '', nextUrl);
            }
          }
        } catch (e) {}
      }

      var initUser = URL_USER || sLS.get(LS_USER_KEY);
      var initCode = URL_KEY || sLS.get(LS_CODE_KEY);
      if (URL_USER || URL_KEY) {
        stripMagicLinkParams();
      }
      if (initUser) userEl.value = initUser;
      if (initCode) codeEl.value = initCode;
      tryUnlock(initUser, initCode, true);
    })();
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(GAS_OUT, 'Index.html'), indexHtml, 'utf8');

const adminTemplatePath = path.join(__dirname, 'admin-console.html');
if (!fs.existsSync(adminTemplatePath)) {
  console.error('[build-gas] Missing scripts/admin-console.html!');
  process.exit(1);
}
fs.copyFileSync(adminTemplatePath, path.join(GAS_OUT, 'Admin.html'));

const deployMd = `# Deploy KiLIFE V2 to Google Apps Script (Separate Deployment)

This folder (\`gas/\`) is generated automatically by \`npm run build:gas\` and is **100% separate** from your older \`gas-construction-estimator\` script.

## First-Time Deployment with \`clasp\`

\`\`\`powershell
cd E:\\AI-Workspace\\PH-CSA-Estimator\\gas
clasp create --type webapp --title "KiLIFE V2 Estimator" --rootDir .
clasp push --force
clasp deploy --description "KiLIFE V2 initial release"
\`\`\`

> Copy the deployed Web App URL from \`clasp deployments\` (or open in browser via \`clasp open\` → **Deploy → Manage deployments** → ensure **Execute as: Me** and **Who has access: Anyone**).

## Updating Later After Edits

\`\`\`powershell
cd E:\\AI-Workspace\\PH-CSA-Estimator
npm run build:gas
cd gas
clasp push --force
clasp deploy -i <YOUR_DEPLOYMENT_ID> --description "Update KiLIFE V2"
\`\`\`

## Owner Admin Credentials

- Configured privately from \`.env\` (\`KILIFE_ADMIN_USER\` and \`KILIFE_ADMIN_CODE\`) at build time — never committed to git.
- Sign in as Admin and click **Access** in the top header to add users, generate passwords, copy 1-click links (\`?user=...&key=...\`), block/unblock users, or rotate your Admin password.
`;

fs.writeFileSync(path.join(GAS_OUT, 'DEPLOY-GAS.md'), deployMd, 'utf8');
fs.writeFileSync(
  path.join(GAS_OUT, '.claspignore'),
  'DEPLOY-GAS.md\n*.md\n',
  'utf8'
);

console.log(
  `[build-gas] Generated gas/ successfully: CSS=${Math.round(cssBytes.length / 1024)}KB, JS=${Math.round(jsBytes.length / 1024)}KB across ${chunks.length} Base64 chunks.`
);
