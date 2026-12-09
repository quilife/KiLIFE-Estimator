import { AuditMonitor } from './AuditMonitor';
import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  KeyRound,
  Link2,
  Lock,
  Mail,
  Monitor,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ACCESS_PRESETS,
  ALL_APP_MODULES,
  APP_MODULE_META,
  adminUpdateAccess,
  evaluateSharingRisk,
  generateAccessCode,
  isFullModuleAccess,
  normalizeAllowedModules,
  type AccessConfig,
  type AccessSession,
  type AdminAccessAction,
  type AppModuleId,
} from '../utils/accessService';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_DEFAULT } from '../utils/applePhysics';
import { AppleSwitch } from './ApplePrimitives';

interface ModuleAccessPickerProps {
  value: AppModuleId[];
  onChange: (next: AppModuleId[]) => void;
  disabled?: boolean;
  onPreventEmpty?: () => void;
}

const ModuleAccessPicker: React.FC<ModuleAccessPickerProps> = ({
  value,
  onChange,
  disabled,
  onPreventEmpty,
}) => {
  const selectedSet = new Set<AppModuleId>(value);

  const matchesPreset = (presetMods: readonly AppModuleId[]) =>
    presetMods.length === value.length && presetMods.every((m) => selectedSet.has(m));

  const toggleModule = (mod: AppModuleId) => {
    if (disabled) return;
    if (selectedSet.has(mod)) {
      if (value.length <= 1) {
        onPreventEmpty?.();
        return;
      }
      onChange(ALL_APP_MODULES.filter((m) => m !== mod && selectedSet.has(m)));
    } else {
      onChange(ALL_APP_MODULES.filter((m) => m === mod || selectedSet.has(m)));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-semibold text-[#86868B]">
          Presets:
        </span>
        {ACCESS_PRESETS.map((preset) => {
          const active = matchesPreset(preset.modules);
          return (
            <button
              key={preset.id}
              type="button"
              disabled={disabled}
              onClick={() => onChange([...preset.modules])}
              className={`btn-press rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                active
                  ? 'bg-[#1D1D1F] text-white'
                  : 'bg-white text-[#515154] ring-1 ring-black/[0.08] hover:bg-[#EEF5FF] hover:text-[#0071E3]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {ALL_APP_MODULES.map((mod) => {
          const checked = selectedSet.has(mod);
          const meta = APP_MODULE_META[mod];
          return (
            <button
              key={mod}
              type="button"
              disabled={disabled}
              onClick={() => toggleModule(mod)}
              title={meta.description}
              aria-pressed={checked}
              className={`btn-press inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                checked
                  ? 'bg-[#EEF5FF] text-[#005CC5] ring-1 ring-[#0071E3]/30 hover:bg-[#DCEBFF]'
                  : 'bg-white text-[#86868B] ring-1 ring-black/[0.08] hover:bg-[#FAFAFC] hover:text-[#515154]'
              }`}
            >
              <span
                className={`flex h-3.5 w-3.5 items-center justify-center rounded-[4px] ${
                  checked
                    ? 'bg-[#0071E3] text-white'
                    : 'border border-black/20 bg-white text-transparent'
                }`}
              >
                <Check className="h-2.5 w-2.5 stroke-[3]" />
              </span>
              {meta.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface AdminAccessModalProps {
  open: boolean;
  onClose: () => void;
  session: AccessSession;
  initialConfig: AccessConfig | null;
  webAppUrl?: string;
  standalone?: boolean;
  onLock?: () => void;
  onAdminCredentialsUpdated: (newUser: string, newCode: string) => void;
  onConfigSynced: (cfg: AccessConfig) => void;
  onNotify: (msg: string) => void;
}

export const AdminAccessModal: React.FC<AdminAccessModalProps> = ({
  open,
  onClose,
  session,
  initialConfig,
  webAppUrl,
  standalone = false,
  onLock,
  onAdminCredentialsUpdated,
  onConfigSynced,
  onNotify,
}) => {
  const prefersReduced = useReducedMotion();
  const [cfg, setCfg] = useState<AccessConfig | null>(initialConfig);
  const [status, setStatus] = useState<{ kind: 'ok' | 'warn' | 'bad'; text: string }>({
    kind: 'ok',
    text: 'Ready',
  });
  const [busy, setBusy] = useState(false);

  // Add user form
  const [newUser, setNewUser] = useState('');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newCode, setNewCode] = useState('');
  const [sendEmailOnAdd, setSendEmailOnAdd] = useState(true);
  const [newModules, setNewModules] = useState<AppModuleId[]>([...ALL_APP_MODULES]);

  // Inline per-user module permissions editor
  const [editingModulesUser, setEditingModulesUser] = useState<string | null>(null);
  const [draftEditModules, setDraftEditModules] = useState<AppModuleId[]>([...ALL_APP_MODULES]);

  // Inline per-user Gmail credential sender
  const [emailingUser, setEmailingUser] = useState<string | null>(null);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftEmailNote, setDraftEmailNote] = useState('');

  // Inline per-user Device Inspector / Sharing Watch drawer
  const [inspectingDevicesUser, setInspectingDevicesUser] = useState<string | null>(null);

  // Recording & Alerts (Google Sheet + Gmail sharing watchdog)
  const [sheetInput, setSheetInput] = useState(initialConfig?.logSheetId ?? '');
  const [alertEmailInput, setAlertEmailInput] = useState(initialConfig?.alertEmail ?? '');

  // Master admin login rotation form (password hidden by default & never prefilled)
  const [masterUser, setMasterUser] = useState(initialConfig?.adminUser ?? session.username);
  const [masterCode, setMasterCode] = useState('');
  const [showMasterCode, setShowMasterCode] = useState(false);

  // Copied button micro-feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const runAdmin = useCallback(
    async (
      action: AdminAccessAction,
      payload: Record<string, unknown> = {},
      savingLabel = 'Saving…'
    ): Promise<AccessConfig | null> => {
      setBusy(true);
      setStatus({ kind: 'warn', text: savingLabel });
      try {
        const updated = await adminUpdateAccess(session.username, session.code, action, payload);
        setCfg(updated);
        setMasterUser(updated.adminUser);
        setSheetInput(updated.logSheetId ?? '');
        setAlertEmailInput(updated.alertEmail ?? '');
        onConfigSynced(updated);
        setStatus({ kind: 'ok', text: 'Saved' });
        return updated;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error updating access';
        setStatus({ kind: 'bad', text: msg });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [session.username, session.code, onConfigSynced]
  );

  // Refresh latest config every time Admin panel opens
  useEffect(() => {
    if (!open) return;
    setMasterCode('');
    setShowMasterCode(false);
    void runAdmin('get', {}, 'Refreshing…');
  }, [open, runAdmin]);

  // Escape closes modal (disabled in standalone full-page Admin Console mode)
  useEffect(() => {
    if (!open || standalone) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, standalone, onClose]);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = newUser.trim();
    const c = newCode.trim();
    const em = newEmail.trim();
    if (!u || !c) {
      setStatus({ kind: 'bad', text: 'Enter both User and Access Code.' });
      return;
    }
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setStatus({ kind: 'bad', text: 'Enter a valid recipient email address.' });
      return;
    }
    const res = await runAdmin(
      'addUser',
      {
        username: u,
        name: newName.trim() || u,
        email: em,
        code: c,
        allowedModules: newModules,
      },
      'Adding user…'
    );
    if (res) {
      let emailed = false;
      if (em && sendEmailOnAdd && session.runtime !== 'cf') {
        const mailRes = await runAdmin(
          'sendUserEmail',
          { username: u, email: em },
          'Sending email via Gmail…'
        );
        emailed = Boolean(mailRes);
      }
      setNewUser('');
      setNewName('');
      setNewEmail('');
      setNewCode('');
      setNewModules([...ALL_APP_MODULES]);
      onNotify(
        emailed
          ? session.runtime === 'gas'
            ? `Saved "${u}" & emailed credentials to ${em}`
            : `Saved "${u}" & recorded ${em} (email sending runs on the Google Apps Script version only)`
          : `Saved access for "${u}"`
      );
    }
  };

  const openModuleEditor = (username: string, currentModules?: AppModuleId[]) => {
    setEmailingUser(null);
    setInspectingDevicesUser(null);
    if (editingModulesUser === username) {
      setEditingModulesUser(null);
      return;
    }
    setEditingModulesUser(username);
    setDraftEditModules(normalizeAllowedModules(currentModules, 'guest'));
  };

  const openEmailComposer = (username: string, currentEmail?: string) => {
    setEditingModulesUser(null);
    setInspectingDevicesUser(null);
    if (emailingUser === username) {
      setEmailingUser(null);
      return;
    }
    setEmailingUser(username);
    setDraftEmail(currentEmail ?? '');
    setDraftEmailNote('');
  };

  const openDeviceInspector = (username: string) => {
    setEditingModulesUser(null);
    setEmailingUser(null);
    setInspectingDevicesUser((prev) => (prev === username ? null : username));
  };

  const handleSendUserEmail = async (username: string) => {
    const to = draftEmail.trim();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setStatus({ kind: 'bad', text: 'Enter a valid recipient email address.' });
      return;
    }
    const res = await runAdmin(
      'sendUserEmail',
      { username, email: to, note: draftEmailNote.trim() },
      'Sending email via Gmail…'
    );
    if (res) {
      setEmailingUser(null);
      setDraftEmailNote('');
      setStatus({ kind: 'ok', text: `Emailed ${to}` });
      onNotify(
        session.runtime === 'gas'
          ? `Credentials emailed to ${to}`
          : `Saved ${to} (email sending runs on the Google Apps Script version only)`
      );
    }
  };

  const handleSaveUserModules = async (username: string) => {
    const res = await runAdmin(
      'setUserModules',
      { username, allowedModules: draftEditModules },
      'Updating modules…'
    );
    if (res) {
      setEditingModulesUser(null);
      onNotify(`Updated allowed modules for "${username}"`);
    }
  };

  const handleSaveMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextU = masterUser.trim();
    const nextC = masterCode.trim();
    if (nextU.length < 2 || nextC.length < 4) {
      setStatus({
        kind: 'bad',
        text: 'Admin User (min 2 chars) and new Access Code (min 4 chars) are required.',
      });
      return;
    }
    const res = await runAdmin(
      'setAdminCreds',
      { newAdminUser: nextU, newAdminCode: nextC },
      'Updating admin login…'
    );
    if (res) {
      onAdminCredentialsUpdated(res.adminUser, nextC);
      setMasterCode('');
      setShowMasterCode(false);
      setStatus({ kind: 'ok', text: 'Admin login updated!' });
      onNotify(`Updated Admin login (${res.adminUser})`);
    }
  };

  const copyText = (key: string, text: string, toastMsg: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        onNotify(toastMsg);
        window.setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1600);
      })
      .catch(() => {
        onNotify('Could not access clipboard');
      });
  };

  const shareBaseUrl =
    webAppUrl ||
    (typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '');
  const standaloneAdminUrl = shareBaseUrl
    ? `${shareBaseUrl}${shareBaseUrl.includes('?') ? '&' : '?'}admin=1`
    : '';

  const users = cfg?.users ?? [];
  const liveByUser = cfg?.liveDevicesByUser ?? {};
  const flaggedUsers = users
    .map((u) => {
      const live = liveByUser[u.username.toLowerCase()] ?? [];
      return { user: u, live, risk: evaluateSharingRisk(u, live) };
    })
    .filter((entry) => entry.risk.flagged);

  const panelBody = (
    <div className={standalone ? 'space-y-5' : 'space-y-5 overflow-y-auto p-5'}>
              {/* Public / Private Gate Toggle + Live Save Status */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#F5F5F7] px-4 py-3 ring-1 ring-black/[0.05]">
                <div className="flex items-center gap-3">
                  <AppleSwitch
                    checked={cfg ? cfg.requireCode : true}
                    disabled={busy || !cfg}
                    onChange={(requireCode) => {
                      void runAdmin('setRequireCode', { requireCode }, 'Updating gate…');
                    }}
                    ariaLabel="Require User and Access Code to open app"
                  />
                  <div>
                    <div className="text-xs font-semibold text-[#1D1D1F]">
                      Require User &amp; Access Code to open KiLIFE V2
                    </div>
                    <div className="text-[11px] text-[#6E6E73]">
                      Turn off to make the estimator public to anyone with the link.
                    </div>
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    status.kind === 'ok'
                      ? 'bg-[#EDF9F1] text-[#1D8348]'
                      : status.kind === 'warn'
                        ? 'bg-[#FFF4EB] text-[#B85000]'
                        : 'bg-[#FFF0F0] text-[#D70015]'
                  }`}
                >
                  {status.text}
                </span>
              </div>

              {/* Give Someone Access */}
              <section className="space-y-2.5">
                <h4 className="apple-caption flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#6E6E73]">
                  <UserPlus className="h-3.5 w-3.5 text-[#0071E3]" />
                  Give Someone Access
                </h4>
                <form
                  onSubmit={handleAddUser}
                  className="rounded-2xl bg-[#F5F5F7] p-4 ring-1 ring-black/[0.05]"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <label className="flex flex-col gap-1 sm:col-span-4">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        User (Login ID)
                      </span>
                      <input
                        type="text"
                        value={newUser}
                        onChange={(e) => setNewUser(e.target.value)}
                        placeholder="e.g. juan"
                        className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-semibold"
                      />
                    </label>
                    <label className="flex flex-col gap-1 sm:col-span-4">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        Display Name (optional)
                      </span>
                      <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="e.g. Engr. Juan"
                        className="apple-input rounded-xl px-3 py-1.5 text-xs font-medium"
                      />
                    </label>
                    <label className="flex flex-col gap-1 sm:col-span-4">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        Recipient Email (optional)
                      </span>
                      <input
                        type="email"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        placeholder="e.g. juan@company.com"
                        className="apple-input rounded-xl px-3 py-1.5 text-xs font-medium"
                      />
                    </label>
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <label className="flex flex-col gap-1 sm:col-span-7">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        Access Code / Password
                      </span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={newCode}
                          onChange={(e) => setNewCode(e.target.value)}
                          placeholder="e.g. juan-2026"
                          className="apple-input min-w-0 flex-1 rounded-xl px-3 py-1.5 font-mono-num text-xs font-semibold"
                        />
                        <button
                          type="button"
                          onClick={() => setNewCode(generateAccessCode(newUser || newName))}
                          className="btn-press inline-flex shrink-0 items-center gap-1 rounded-xl border border-black/[0.09] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1D1D1F] hover:bg-[#FAFAFC]"
                          title="Generate random access code"
                        >
                          <RefreshCw className="h-3 w-3 text-[#6E6E73]" />
                          Generate
                        </button>
                      </div>
                    </label>
                    {session.runtime !== 'cf' && (<div className="flex items-end sm:col-span-5">
                      <label
                        className={`flex w-full cursor-pointer items-center gap-2 rounded-xl border border-black/[0.07] bg-white/80 px-3 py-2 text-[11px] font-medium ${
                          newEmail.trim() ? 'text-[#1D1D1F]' : 'text-[#86868B]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={sendEmailOnAdd}
                          disabled={!newEmail.trim()}
                          onChange={(e) => setSendEmailOnAdd(e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#0071E3]"
                        />
                        <Mail className="h-3.5 w-3.5 shrink-0 text-[#0071E3]" />
                        <span>Email credentials via my Gmail on save</span>
                      </label>
                    </div>)}
                  </div>
                  <div className="mt-3 rounded-xl border border-black/[0.06] bg-white/80 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#1D1D1F]">
                        Allowed Modules
                      </span>
                      <span className="font-mono-num text-[10px] font-medium text-[#6E6E73]">
                        {isFullModuleAccess(newModules)
                          ? `Full Access (${ALL_APP_MODULES.length}/${ALL_APP_MODULES.length})`
                          : `${newModules.length} of ${ALL_APP_MODULES.length} enabled`}
                      </span>
                    </div>
                    <ModuleAccessPicker
                      value={newModules}
                      onChange={setNewModules}
                      disabled={busy}
                      onPreventEmpty={() =>
                        setStatus({
                          kind: 'warn',
                          text: 'At least one module must remain enabled.',
                        })
                      }
                    />
                  </div>
                  <div className="mt-3 flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="btn-press inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold border border-black/10 bg-white text-[#1D1D1F] hover:bg-black/[0.03] disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Add / Save User
                    </button>
                  </div>
                </form>
              </section>

              {/* People With Access Table */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <h4 className="apple-caption text-[11px] font-semibold text-[#6E6E73]">
                    People With Access ({users.length})
                  </h4>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAdmin('get', {}, 'Refreshing live devices…')}
                    className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#515154] hover:bg-[#EEF5FF] hover:text-[#0071E3] disabled:opacity-45"
                    title="Refresh active devices and login activity"
                  >
                    <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
                    Refresh Live Status
                  </button>
                </div>

                {flaggedUsers.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#D70015]/25 bg-[#FFF2F2] px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs text-[#A30010]">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#D70015]" />
                      <div>
                        <strong className="font-semibold">
                          Account Sharing Watch ({flaggedUsers.length}{' '}
                          {flaggedUsers.length === 1 ? 'account' : 'accounts'} flagged):
                        </strong>{' '}
                        <span className="text-[11px]">
                          Click a flagged user below to inspect their devices, turn on 1-Device-at-a-Time lock, or Block.
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {flaggedUsers.map(({ user, risk }) => (
                        <button
                          key={user.username}
                          type="button"
                          onClick={() => openDeviceInspector(user.username)}
                          className="btn-press inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-mono-num text-[11px] font-bold text-[#D70015] ring-1 ring-[#D70015]/25 hover:bg-[#FFE5E5]"
                          title={risk.reason}
                        >
                          {risk.level === 'live_multi' && (
                            <span className="h-2 w-2 animate-pulse rounded-full bg-[#D70015]" />
                          )}
                          {user.username}
                          <span className="font-sans text-[10px] font-semibold text-[#A30010]">
                            · {risk.level === 'live_multi' ? `${risk.liveCount} live` : `${risk.deviceCount} dev`}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto rounded-2xl border border-black/[0.07] bg-white">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-black/[0.06] bg-[#FAFAFC] text-[10px] font-semibold text-[#86868B]">
                        <th className="px-3.5 py-2.5">User</th>
                        <th className="px-3 py-2.5">Access Code</th>
                        <th className="px-3 py-2.5">Modules</th>
                        <th className="whitespace-nowrap px-3 py-2.5">Devices</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="whitespace-nowrap px-3 py-2.5">Last Active</th>
                        <th className="px-3.5 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {users.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-6 text-center text-xs text-[#86868B]">
                            No guest users added yet. Give someone access above.
                          </td>
                        </tr>
                      ) : (
                        users.map((u) => {
                          const copyCredsKey = `creds:${u.username}`;
                          const copyLinkKey = `link:${u.username}`;
                          const loginText = `KiLIFE V2 Estimator\nUser: ${u.username}\nAccess Code: ${u.code}${shareBaseUrl ? `\nLink: ${shareBaseUrl}?user=${encodeURIComponent(u.username)}&key=${encodeURIComponent(u.code)}` : ''}`;
                          const directUrl = `${shareBaseUrl}?user=${encodeURIComponent(u.username)}&key=${encodeURIComponent(u.code)}`;
                          const userMods = normalizeAllowedModules(u.allowedModules, 'guest');
                          const isFull = isFullModuleAccess(userMods);
                          const isEditingMods = editingModulesUser === u.username;
                          const isEmailing = emailingUser === u.username;
                          const isInspectingDev = inspectingDevicesUser === u.username;
                          const liveDevs = liveByUser[u.username.toLowerCase()] ?? [];
                          const liveDevIds = new Set(liveDevs.map((d) => d.deviceId));
                          const risk = evaluateSharingRisk(u, liveDevs);

                          return (
                            <React.Fragment key={u.username}>
                              <tr
                                className={
                                  isEditingMods || isEmailing || isInspectingDev
                                    ? 'bg-[#F5F9FF]'
                                    : risk.flagged
                                      ? 'bg-[#FFF9F9] hover:bg-[#FFF2F2]'
                                      : 'hover:bg-[#F7F7FA]'
                                }
                              >
                                <td className="max-w-[240px] px-3.5 py-2.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono-num font-bold text-[#1D1D1F]">
                                      {u.username}
                                    </span>
                                    {u.name && u.name.toLowerCase() !== u.username.toLowerCase() && (
                                      <span className="truncate text-[11px] font-medium text-[#6E6E73]">
                                        · {u.name}
                                      </span>
                                    )}
                                  </div>
                                  {(u.email || u.lastEmailedAt) && (
                                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                                      {u.email && (
                                        <span className="truncate font-mono-num text-[#86868B]">
                                          {u.email}
                                        </span>
                                      )}
                                      {u.lastEmailedAt && (
                                        <span className="whitespace-nowrap font-mono-num text-[#1D8348]">
                                          Emailed {u.lastEmailedAt}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <code className="rounded-md bg-[#F2F2F7] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#0071E3]">
                                    {u.code}
                                  </code>
                                </td>
                                <td className="px-3 py-2.5">
                                  <button
                                    type="button"
                                    onClick={() => openModuleEditor(u.username, u.allowedModules)}
                                    className="group flex flex-wrap items-center gap-1 text-left"
                                    title="Click to customize allowed modules for this user"
                                  >
                                    {isFull ? (
                                      <span className="whitespace-nowrap rounded-full bg-[#EDF9F1] px-2.5 py-0.5 text-[10px] font-semibold text-[#1D8348] ring-1 ring-[#1D8348]/20 group-hover:bg-[#D8F3E1]">
                                        Full Access
                                      </span>
                                    ) : (
                                      userMods.map((m) => (
                                        <span
                                          key={m}
                                          className="rounded-full bg-[#EEF5FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#005CC5] ring-1 ring-[#0071E3]/20 group-hover:bg-[#DCEBFF]"
                                        >
                                          {APP_MODULE_META[m].shortLabel}
                                        </span>
                                      ))
                                    )}
                                  </button>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <button
                                    type="button"
                                    onClick={() => openDeviceInspector(u.username)}
                                    title={`${risk.reason} — click to inspect devices`}
                                    className={`btn-press inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
                                      risk.level === 'live_multi'
                                        ? 'bg-[#D70015] text-white shadow-xs hover:bg-[#B80012]'
                                        : risk.level === 'flagged'
                                          ? 'bg-[#FFF0F0] text-[#D70015] ring-1 ring-[#D70015]/30 hover:bg-[#FFE0E0]'
                                          : risk.level === 'watch'
                                            ? 'bg-[#FFF4EB] text-[#B85000] ring-1 ring-[#D95D08]/25 hover:bg-[#FFE8D6]'
                                            : 'bg-[#F2F2F7] text-[#515154] hover:bg-[#EEF5FF] hover:text-[#0071E3]'
                                    }`}
                                  >
                                    {risk.level === 'live_multi' ? (
                                      <>
                                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                                        LIVE ×{risk.liveCount}
                                      </>
                                    ) : risk.level === 'flagged' ? (
                                      <>
                                        <AlertTriangle className="h-3 w-3" />
                                        Shared? ({risk.deviceCount})
                                      </>
                                    ) : (
                                      <>
                                        {risk.liveCount > 0 ? (
                                          <span
                                            className="h-1.5 w-1.5 rounded-full bg-[#34C759]"
                                            title="Online now"
                                          />
                                        ) : (
                                          <Monitor className="h-3 w-3 opacity-70" />
                                        )}
                                        {risk.deviceCount === 0
                                          ? '0'
                                          : `${risk.deviceCount} dev`}
                                      </>
                                    )}
                                  </button>
                                  {u.singleSession && (
                                    <span
                                      className="ml-1 rounded-full bg-[#EEF5FF] px-1.5 py-0.5 text-[9px] font-bold text-[#0071E3]"
                                      title="1 Device at a Time lock enabled"
                                    >
                                      1-SES
                                    </span>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      u.active
                                        ? 'bg-[#EDF9F1] text-[#1D8348]'
                                        : 'bg-[#FFF0F0] text-[#D70015]'
                                    }`}
                                  >
                                    {u.active ? (
                                      <ShieldCheck className="h-3 w-3" />
                                    ) : (
                                      <ShieldAlert className="h-3 w-3" />
                                    )}
                                    {u.active ? 'ACTIVE' : 'BLOCKED'}
                                  </span>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-[11px] text-[#86868B]">
                                  {u.lastSeen || 'Never'}
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={!u.active}
                                      onClick={() => openEmailComposer(u.username, u.email)}
                                      className={`btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40 ${
                                        isEmailing
                                          ? 'bg-[#0071E3] text-white'
                                          : 'bg-[#EEF5FF] text-[#0071E3] hover:bg-[#DCEBFF]'
                                      }`}
                                      title={
                                        u.active
                                          ? 'Email credentials from your Gmail account'
                                          : 'Unblock user before emailing'
                                      }
                                    >
                                      <Mail className="h-3 w-3" />
                                      Email
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openModuleEditor(u.username, u.allowedModules)}
                                      className={`btn-press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                                        isEditingMods
                                          ? 'bg-[#0071E3] text-white'
                                          : 'bg-[#F2F2F7] text-[#1D1D1F] hover:bg-[#EEF5FF] hover:text-[#0071E3]'
                                      }`}
                                      title="Choose which tabs/modules this user can access"
                                    >
                                      <SlidersHorizontal className="h-3 w-3" />
                                      Modules
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        copyText(
                                          copyCredsKey,
                                          loginText,
                                          `Copied login for "${u.username}"`
                                        )
                                      }
                                      className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-[#EEF5FF] hover:text-[#0071E3]"
                                      title="Copy User + Access Code + Link"
                                    >
                                      {copiedKey === copyCredsKey ? (
                                        <Check className="h-3 w-3 text-[#1D8348]" />
                                      ) : (
                                        <Copy className="h-3 w-3" />
                                      )}
                                      {copiedKey === copyCredsKey ? 'Copied' : 'Copy'}
                                    </button>
                                    {shareBaseUrl && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          copyText(
                                            copyLinkKey,
                                            directUrl,
                                            `Copied 1-click access link for "${u.username}"`
                                          )
                                        }
                                        className="btn-press rounded-full bg-[#F2F2F7] p-1.5 text-[#515154] hover:bg-[#EEF5FF] hover:text-[#0071E3]"
                                        title="Copy 1-click magic link (?user=&key=)"
                                      >
                                        {copiedKey === copyLinkKey ? (
                                          <Check className="h-3 w-3 text-[#1D8348]" />
                                        ) : (
                                          <Link2 className="h-3 w-3" />
                                        )}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void runAdmin(
                                          'toggleUser',
                                          { username: u.username },
                                          u.active ? 'Blocking…' : 'Unblocking…'
                                        )
                                      }
                                      className={`btn-press rounded-full px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45 ${
                                        u.active
                                          ? 'bg-[#FFF4EB] text-[#B85000] hover:bg-[#FFE8D6]'
                                          : 'bg-[#EDF9F1] text-[#1D8348] hover:bg-[#D8F3E1]'
                                      }`}
                                    >
                                      {u.active ? 'Block' : 'Unblock'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        if (editingModulesUser === u.username) {
                                          setEditingModulesUser(null);
                                        }
                                        if (emailingUser === u.username) {
                                          setEmailingUser(null);
                                        }
                                        if (inspectingDevicesUser === u.username) {
                                          setInspectingDevicesUser(null);
                                        }
                                        void runAdmin(
                                          'removeUser',
                                          { username: u.username },
                                          'Removing…'
                                        ).then((ok) => {
                                          if (ok) onNotify(`Removed user "${u.username}"`);
                                        });
                                      }}
                                      className="btn-press rounded-full p-1.5 text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015] disabled:opacity-45"
                                      title="Remove user"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {isInspectingDev && (
                                <tr className="bg-[#F5F9FF]">
                                  <td colSpan={7} className="px-4 py-3">
                                    <div className="space-y-3 rounded-xl border border-[#0071E3]/20 bg-white p-3.5">
                                      <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#1D1D1F]">
                                            <Monitor className="h-3.5 w-3.5 text-[#0071E3]" />
                                            <span>
                                              Devices &amp; Sharing Check for{' '}
                                              <span className="font-mono-num text-[#0071E3]">
                                                {u.username}
                                              </span>
                                            </span>
                                            {risk.flagged && (
                                              <span className="rounded-full bg-[#FFF0F0] px-2 py-0.5 text-[10px] font-bold text-[#D70015] ring-1 ring-[#D70015]/25">
                                                {risk.reason}
                                              </span>
                                            )}
                                          </div>
                                          <div className="mt-0.5 text-[11px] text-[#6E6E73]">
                                            Tracks every browser/device that signs into this account and detects simultaneous multi-device use.
                                          </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-3">
                                          <div className="flex items-center gap-2 rounded-xl bg-[#F5F5F7] px-2.5 py-1.5">
                                            <AppleSwitch
                                              checked={Boolean(u.singleSession)}
                                              disabled={busy}
                                              onChange={(singleSession) =>
                                                void runAdmin(
                                                  'setUserSingleSession',
                                                  { username: u.username, singleSession },
                                                  'Updating session lock…'
                                                ).then((ok) => {
                                                  if (ok) {
                                                    onNotify(
                                                      singleSession
                                                        ? `Enabled 1-Device-at-a-Time lock for "${u.username}"`
                                                        : `Disabled 1-Device-at-a-Time lock for "${u.username}"`
                                                    );
                                                  }
                                                })
                                              }
                                              ariaLabel="Enforce 1 active device at a time"
                                            />
                                            <span className="text-[11px] font-semibold text-[#1D1D1F]">
                                              1 Device at a Time
                                            </span>
                                          </div>
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                              void runAdmin(
                                                'clearUserDevices',
                                                { username: u.username },
                                                'Resetting devices…'
                                              ).then((ok) => {
                                                if (ok) {
                                                  onNotify(
                                                    `Reset tracked devices & alerts for "${u.username}"`
                                                  );
                                                }
                                              })
                                            }
                                            className="btn-press inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F] disabled:opacity-45"
                                            title="Clear recorded devices and sharing alert counter"
                                          >
                                            <RotateCcw className="h-3 w-3" />
                                            Reset Devices
                                          </button>
                                        </div>
                                      </div>

                                      {(u.devices?.length ?? 0) === 0 ? (
                                        <p className="rounded-xl bg-[#F5F5F7] px-3.5 py-3 text-xs text-[#6E6E73]">
                                          No devices recorded yet — devices appear automatically on their next sign-in.
                                        </p>
                                      ) : (
                                        <div className="overflow-hidden rounded-xl border border-black/[0.06]">
                                          <table className="w-full border-collapse text-left text-[11px]">
                                            <thead>
                                              <tr className="border-b border-black/[0.05] bg-[#FAFAFC] text-[10px] font-semibold text-[#86868B]">
                                                <th className="px-3 py-1.5">Device / Browser</th>
                                                <th className="px-3 py-1.5">Network / City</th>
                                                <th className="px-3 py-1.5">Device ID</th>
                                                <th className="px-3 py-1.5">First Seen</th>
                                                <th className="px-3 py-1.5">Last Seen</th>
                                                <th className="px-3 py-1.5 text-right">Logins</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-black/[0.05]">
                                              {(u.devices ?? []).map((d) => {
                                                const isOnline = liveDevIds.has(d.id);
                                                return (
                                                  <tr key={d.id} className="bg-white">
                                                    <td className="px-3 py-2 font-semibold text-[#1D1D1F]">
                                                      <div className="flex items-center gap-1.5">
                                                        {isOnline && (
                                                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-1.5 py-0.5 text-[9px] font-bold text-[#1D8348]">
                                                            <span className="h-1.5 w-1.5 rounded-full bg-[#34C759]" />
                                                            Online
                                                          </span>
                                                        )}
                                                        <span>{d.label}</span>
                                                      </div>
                                                    </td>
                                                    <td className="px-3 py-2 font-mono-num text-[10px] text-[#515154]">
                                                      {d.location || '—'}
                                                    </td>
                                                    <td className="px-3 py-2 font-mono-num text-[10px] text-[#86868B]">
                                                      {d.id}
                                                    </td>
                                                    <td className="px-3 py-2 font-mono-num text-[#6E6E73]">
                                                      {d.firstSeen}
                                                    </td>
                                                    <td className="px-3 py-2 font-mono-num text-[#1D1D1F]">
                                                      {d.lastSeen}
                                                    </td>
                                                    <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#0071E3]">
                                                      {d.logins}
                                                    </td>
                                                  </tr>
                                                );
                                              })}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}

                                      <div className="flex items-center justify-between text-[10.5px] text-[#6E6E73]">
                                        <span>
                                          Note: Clearing browser site data or using Incognito generates a new Device ID. Simultaneous <strong>LIVE ×2+</strong> is the strongest proof of active sharing.
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setInspectingDevicesUser(null)}
                                          className="btn-press ml-3 shrink-0 rounded-full border border-black/[0.09] bg-white px-3 py-1 text-[11px] font-semibold text-[#515154] hover:bg-[#F5F5F7]"
                                        >
                                          Close
                                        </button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                              {isEmailing && (
                                <tr className="bg-[#F5F9FF]">
                                  <td colSpan={7} className="px-4 py-3">
                                    <div className="space-y-3 rounded-xl border border-[#0071E3]/20 bg-white p-3.5">
                                      <div>
                                        <div className="text-xs font-semibold text-[#1D1D1F]">
                                          Email Credentials to{' '}
                                          <span className="font-mono-num text-[#0071E3]">
                                            {u.name || u.username}
                                          </span>
                                        </div>
                                        <div className="text-[11px] text-[#6E6E73]">
                                          Sent from your Google account with their User, Access Code, allowed modules, and 1-click sign-in link.
                                        </div>
                                      </div>
                                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                                        <label className="flex flex-col gap-1 sm:col-span-5">
                                          <span className="text-[11px] font-medium text-[#6E6E73]">
                                            Recipient Email
                                          </span>
                                          <input
                                            type="email"
                                            value={draftEmail}
                                            onChange={(e) => setDraftEmail(e.target.value)}
                                            placeholder="name@company.com"
                                            className="apple-input rounded-xl px-3 py-1.5 text-xs font-medium"
                                          />
                                        </label>
                                        <label className="flex flex-col gap-1 sm:col-span-7">
                                          <span className="text-[11px] font-medium text-[#6E6E73]">
                                            Optional Note
                                          </span>
                                          <input
                                            type="text"
                                            value={draftEmailNote}
                                            onChange={(e) => setDraftEmailNote(e.target.value)}
                                            placeholder="e.g. Here is your personal access to KiLIFE V2 Estimator."
                                            className="apple-input rounded-xl px-3 py-1.5 text-xs"
                                          />
                                        </label>
                                      </div>
                                      <div className="flex justify-end gap-2 pt-0.5">
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => setEmailingUser(null)}
                                          className="btn-press rounded-full border border-black/[0.09] bg-white px-3 py-1 text-[11px] font-semibold text-[#515154] hover:bg-[#F5F5F7]"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleSendUserEmail(u.username)}
                                          className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-3.5 py-1 text-[11px] font-semibold text-white shadow-[0_2px_6px_rgba(0,113,227,0.28)] hover:bg-[#0062C4] disabled:opacity-45"
                                        >
                                          <Send className="h-3 w-3" />
                                          Send via Gmail
                                        </button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                              {isEditingMods && (
                                <tr className="bg-[#F5F9FF]">
                                  <td colSpan={7} className="px-4 py-3">
                                    <div className="space-y-3 rounded-xl border border-[#0071E3]/20 bg-white p-3.5">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div>
                                          <div className="text-xs font-semibold text-[#1D1D1F]">
                                            Allowed Modules for{' '}
                                            <span className="font-mono-num text-[#0071E3]">
                                              {u.username}
                                            </span>
                                          </div>
                                          <div className="text-[11px] text-[#6E6E73]">
                                            Restricted tabs stay hidden when this user opens KiLIFE V2 (takes effect on their next load or sign-in).
                                          </div>
                                        </div>
                                        <span className="font-mono-num text-[10px] font-semibold text-[#6E6E73]">
                                          {draftEditModules.length}/{ALL_APP_MODULES.length} enabled
                                        </span>
                                      </div>
                                      <ModuleAccessPicker
                                        value={draftEditModules}
                                        onChange={setDraftEditModules}
                                        disabled={busy}
                                        onPreventEmpty={() =>
                                          setStatus({
                                            kind: 'warn',
                                            text: 'At least one module must remain enabled.',
                                          })
                                        }
                                      />
                                      <div className="flex justify-end gap-2 pt-1">
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => setEditingModulesUser(null)}
                                          className="btn-press rounded-full border border-black/[0.09] bg-white px-3 py-1 text-[11px] font-semibold text-[#515154] hover:bg-[#F5F5F7]"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleSaveUserModules(u.username)}
                                          className="btn-press rounded-full bg-[#0071E3] px-3.5 py-1 text-[11px] font-semibold text-white shadow-[0_2px_6px_rgba(0,113,227,0.28)] hover:bg-[#0062C4] disabled:opacity-45"
                                        >
                                          Save Permissions
                                        </button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Recording & Alerts (Google Sheet Log + Gmail Sharing Watchdog) */}
              {session.runtime !== 'cf' && (<section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <h4 className="apple-caption flex items-center gap-1.5 text-[11px] font-semibold text-[#6E6E73]">
                    <Bell className="h-3.5 w-3.5 text-[#0071E3]" />
                    Recording &amp; Alerts
                    {cfg?.storageMode === 'sharded' && (
                      <span className="rounded-full bg-[#EDF9F1] px-2 py-0.5 text-[9.5px] font-semibold normal-case text-[#1D8348]">
                        Sharded Storage · Scale-Proof
                      </span>
                    )}
                  </h4>
                  <button
                    type="button"
                    disabled={busy || !cfg}
                    onClick={() => {
                      void runAdmin('testMonitoringAlert', {}, 'Testing alert & Sheet…').then((res) => {
                        if (res) onNotify('Monitoring test verified!');
                      });
                    }}
                    className="btn-press rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-[#E5E5EA] disabled:opacity-45"
                  >
                    Test Alert &amp; Sheet
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* Permanent Google Sheet Log */}
                  <div className="rounded-2xl bg-[#F5F5F7] p-3.5 ring-1 ring-black/[0.05]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1D1D1F]">
                        <FileSpreadsheet className="h-3.5 w-3.5 text-[#1D8348]" />
                        Permanent Google Sheet Log
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          cfg?.logSheetId
                            ? 'bg-[#EDF9F1] text-[#1D8348]'
                            : 'bg-black/[0.06] text-[#6E6E73]'
                        }`}
                      >
                        {cfg?.logSheetId ? 'Connected' : 'Not linked'}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#6E6E73]">
                      Logs every login, City/ISP tag, and <strong>Sharing Flags</strong> row permanently to your private Google Sheet.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {cfg?.logSheetId ? (
                        <>
                          <a
                            href={
                              cfg.logSheetUrl ||
                              `https://docs.google.com/spreadsheets/d/${cfg.logSheetId}/edit`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-press inline-flex items-center gap-1 rounded-full bg-[#EDF9F1] px-3 py-1 text-[11px] font-semibold text-[#1D8348] hover:bg-[#DCF4E4]"
                          >
                            Open Google Sheet
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              void runAdmin(
                                'setMonitoringSettings',
                                { logSheetId: '' },
                                'Unlinking Sheet…'
                              ).then((res) => {
                                if (res) onNotify('Unlinked Google Sheet');
                              });
                            }}
                            className="btn-press rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#515154] ring-1 ring-black/[0.08] hover:bg-[#FAFAFC] disabled:opacity-45"
                          >
                            Unlink
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            void runAdmin('createLogSheet', {}, 'Creating private Google Sheet…').then(
                              (res) => {
                                if (res) onNotify('Created & linked private Google Sheet!');
                              }
                            );
                          }}
                          className="btn-press inline-flex items-center gap-1 rounded-full bg-[#0071E3] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0062C4] disabled:opacity-45"
                        >
                          + Create Private Log Sheet
                        </button>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={sheetInput}
                        onChange={(e) => setSheetInput(e.target.value)}
                        placeholder="Or paste Google Sheet URL / ID"
                        className="apple-input min-w-0 flex-1 rounded-xl px-2.5 py-1 font-mono-num text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={busy || !sheetInput.trim()}
                        onClick={() => {
                          void runAdmin(
                            'setMonitoringSettings',
                            { logSheetId: sheetInput.trim() },
                            'Linking Sheet…'
                          ).then((res) => {
                            if (res) onNotify('Linked Google Sheet log!');
                          });
                        }}
                        className="btn-press shrink-0 rounded-full border border-black/[0.1] bg-white px-3 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-[#FAFAFC] disabled:opacity-45"
                      >
                        Link
                      </button>
                    </div>
                  </div>

                  {/* Instant Gmail Sharing Alerts */}
                  <div className="rounded-2xl bg-[#F5F5F7] p-3.5 ring-1 ring-black/[0.05]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1D1D1F]">
                        <Mail className="h-3.5 w-3.5 text-[#0071E3]" />
                        Instant Gmail Sharing Alerts
                      </div>
                      <AppleSwitch
                        checked={cfg ? cfg.alertOnSharing !== false : true}
                        disabled={busy || !cfg}
                        onChange={(alertOnSharing) => {
                          void runAdmin(
                            'setMonitoringSettings',
                            { alertOnSharing },
                            'Updating alerts…'
                          ).then((res) => {
                            if (res) {
                              onNotify(
                                alertOnSharing
                                  ? 'Gmail sharing alerts enabled'
                                  : 'Gmail sharing alerts paused'
                              );
                            }
                          });
                        }}
                        ariaLabel="Email me when account sharing is detected"
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-[#6E6E73]">
                      Emails you automatically on <strong>LIVE ×2+</strong> simultaneous use or <strong>3+ distinct devices</strong> (max 1 email/user/hour).
                    </p>
                    <div className="mt-2.5 flex items-center gap-1.5">
                      <input
                        type="email"
                        value={alertEmailInput}
                        onChange={(e) => setAlertEmailInput(e.target.value)}
                        placeholder={
                          cfg?.ownerEmail
                            ? `Default: ${cfg.ownerEmail}`
                            : 'Optional alert email (defaults to owner Gmail)'
                        }
                        className="apple-input min-w-0 flex-1 rounded-xl px-2.5 py-1 text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void runAdmin(
                            'setMonitoringSettings',
                            { alertEmail: alertEmailInput.trim() },
                            'Saving alert email…'
                          ).then((res) => {
                            if (res) {
                              onNotify(
                                alertEmailInput.trim()
                                  ? `Sharing alerts will email ${alertEmailInput.trim()}`
                                  : 'Sharing alerts set to owner Gmail'
                              );
                            }
                          });
                        }}
                        className="btn-press shrink-0 rounded-full border border-black/[0.1] bg-white px-3 py-1 text-[11px] font-semibold text-[#1D1D1F] hover:bg-[#FAFAFC] disabled:opacity-45"
                      >
                        Save
                      </button>
                    </div>
                    <p className="mt-2 text-[10px] text-[#86868B]">
                      One-time GAS setup: run{' '}
                      <code className="font-mono-num font-semibold text-[#1D1D1F]">
                        authorizeMonitoring()
                      </code>{' '}
                      in Apps Script Editor to approve Gmail + Google Sheets on your account.
                    </p>
                  </div>
                </div>
              </section>)}

              {/* Login Activity (audit trail) — Cloudflare gets the full Audit Monitor */}
              {session.runtime === 'cf' ? (
                <AuditMonitor adminUser={session.username} adminCode={session.code} usernames={(cfg?.users ?? []).map((u) => u.username)} />
              ) : (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h4 className="apple-caption flex items-center gap-1.5 text-[11px] font-semibold text-[#6E6E73]">
                    <History className="h-3.5 w-3.5 text-[#0071E3]" />
                    Login Activity
                  </h4>
                  {(cfg?.audit?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAdmin('clearAudit', {}, 'Clearing log…')}
                      className="btn-press rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#86868B] hover:bg-[#FF3B30]/10 hover:text-[#D70015] disabled:opacity-45"
                    >
                      Clear log
                    </button>
                  )}
                </div>
                <div className="max-h-56 overflow-auto rounded-2xl bg-[#F5F5F7] ring-1 ring-black/[0.05]">
                  {(cfg?.audit?.length ?? 0) === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-[#86868B]">
                      No logins recorded yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-black/[0.06]">
                      {(cfg?.audit ?? []).map((a, i) => (
                        <li key={i} className="flex items-center justify-between gap-2 px-3.5 py-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1D1D1F]">
                              <span className="truncate">{a.name || a.username}</span>
                              {a.role === 'admin' && (
                                <span className="rounded-full bg-[#EEF5FF] px-1.5 py-0.5 text-[9px] font-semibold text-[#0071E3]">
                                  Admin
                                </span>
                              )}
                              {a.event === 'denied' && (
                                <span className="rounded-full bg-[#FFF4EB] px-1.5 py-0.5 text-[9px] font-semibold text-[#B85000]">
                                  Denied
                                </span>
                              )}
                              {a.event === 'emailed' && (
                                <span className="rounded-full bg-[#EDF9F1] px-1.5 py-0.5 text-[9px] font-semibold text-[#1D8348]">
                                  Emailed
                                </span>
                              )}
                              {a.event === 'concurrent' && (
                                <span className="rounded-full bg-[#D70015] px-1.5 py-0.5 text-[9px] font-bold text-white">
                                  Multi-Device
                                </span>
                              )}
                              {a.event === 'kicked' && (
                                <span className="rounded-full bg-[#FFF0F0] px-1.5 py-0.5 text-[9px] font-bold text-[#D70015]">
                                  Kicked
                                </span>
                              )}
                            </div>
                            <div className="truncate font-mono-num text-[10px] text-[#86868B]">
                              {a.username}
                              {a.device ? ` · ${a.device}` : ''}
                              {a.location ? ` · ${a.location}` : ''}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1 font-mono-num text-[10px] text-[#6E6E73]">
                            <Clock className="h-3 w-3" />
                            {a.ts}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
              )}

              {/* Owner Admin Credentials */}
              <section className="space-y-2.5">
                <h4 className="apple-caption flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#6E6E73]">
                  <KeyRound className="h-3.5 w-3.5 text-[#D95D08]" />
                  Owner Admin Login
                </h4>
                {session.runtime === 'cf' ? (
                  <div className="rounded-2xl bg-[#F5F5F7] p-4 text-[12px] leading-relaxed text-[#424245] ring-1 ring-black/[0.05]">
                    On Cloudflare, your admin login is stored as a Cloudflare secret, not in the app or the database, so it can&apos;t be changed here.
                    To change it, run <strong>Deploy to Cloudflare.bat</strong> and answer <strong>Y</strong> when it asks to reset the admin login.
                  </div>
                ) : (
                <form
                  onSubmit={handleSaveMaster}
                  className="rounded-2xl bg-[#F5F5F7] p-4 ring-1 ring-black/[0.05]"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <label className="flex flex-col gap-1 sm:col-span-4">
                      <span className="text-[11px] font-medium text-[#6E6E73]">Admin User</span>
                      <input
                        type="text"
                        value={masterUser}
                        onChange={(e) => setMasterUser(e.target.value)}
                        className="apple-input rounded-xl px-3 py-1.5 font-mono-num text-xs font-semibold"
                      />
                    </label>
                    <label className="flex flex-col gap-1 sm:col-span-5">
                      <span className="text-[11px] font-medium text-[#6E6E73]">
                        New Admin Access Code
                      </span>
                      <div className="relative flex items-center">
                        <input
                          type={showMasterCode ? 'text' : 'password'}
                          value={masterCode}
                          onChange={(e) => setMasterCode(e.target.value)}
                          placeholder="Enter new code to rotate"
                          className="apple-input w-full rounded-xl py-1.5 pl-3 pr-8 font-mono-num text-xs font-semibold"
                        />
                        <button
                          type="button"
                          onClick={() => setShowMasterCode((v) => !v)}
                          aria-label={showMasterCode ? 'Hide code' : 'Show code'}
                          className="absolute right-1.5 rounded p-1 text-[#86868B] hover:text-[#1D1D1F]"
                        >
                          {showMasterCode ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </label>
                    <div className="flex items-end sm:col-span-3">
                      <button
                        type="submit"
                        disabled={busy}
                        className="btn-press w-full rounded-full border border-black/[0.1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D1D1F] shadow-2xs hover:bg-[#FAFAFC] disabled:opacity-45"
                      >
                        Update Admin
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-[#6E6E73]">
                    Only this Owner Admin login sees the <strong>Access</strong> button in the header. Passwords are stored server-side as salted 8,000-round SHA-256 hashes — never shown in plaintext.
                    {session.runtime === 'local' && (
                      <>
                        {' '}
                        To enforce access across other users&apos; browsers, build with{' '}
                        <code className="font-mono-num font-semibold text-[#1D1D1F]">
                          npm run build:gas
                        </code>{' '}
                        and deploy the <code className="font-mono-num">gas/</code> folder to Google Apps Script.
                      </>
                    )}
                  </p>
                </form>
                )}
              </section>
            </div>
  );

  if (standalone) {
    if (!open) return null;
    return (
      <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F]">
        <header className="sticky top-0 z-30 border-b border-black/[0.07] bg-white/85 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1220px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-b from-[#0077ED] to-[#005CC5] text-white shadow-[0_3px_10px_rgba(0,113,227,0.3)]">
                <Shield className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="apple-title text-[16px] font-bold text-[#1D1D1F]">
                    KiLIFE V2
                  </h1>
                  <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[10px] font-semibold text-[#0071E3]">
                    Admin Console
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      session.runtime !== 'local'
                        ? 'bg-[#EDF9F1] text-[#1D8348]'
                        : 'bg-[#FFF4EB] text-[#B85000]'
                    }`}
                  >
                    {session.runtime === 'gas'
                      ? 'Google Apps Script · Server-Side'
                      : session.runtime === 'cf'
                        ? 'Cloudflare · Server-Side'
                        : 'Local Preview · Browser Storage'}
                  </span>
                </div>
                <p className="text-[11px] text-[#6E6E73]">
                  Standalone access &amp; sharing monitor — no estimator loaded.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void runAdmin('get', {}, 'Refreshing live status…').then((res) => {
                    if (res) onNotify('Live status refreshed');
                  });
                }}
                className="btn-press inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-semibold text-[#1D1D1F] hover:bg-black/[0.09] disabled:opacity-45"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                Refresh Live
              </button>
              {shareBaseUrl && (
                <a
                  href={shareBaseUrl}
                  className="btn-press inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-semibold text-[#1D1D1F] hover:bg-[#FAFAFC]"
                >
                  Open Estimator
                  <ExternalLink className="h-3.5 w-3.5 text-[#6E6E73]" />
                </a>
              )}
              {onLock && (
                <button
                  type="button"
                  onClick={onLock}
                  className="btn-press inline-flex items-center gap-1.5 rounded-full bg-[#FFF4EB] px-3 py-1.5 text-xs font-semibold text-[#B85000] hover:bg-[#FFE6D1]"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Lock
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1220px] px-4 py-5 sm:px-6">
          <div className="rounded-[24px] bg-white p-5 shadow-[0_12px_36px_-12px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
            {panelBody}
          </div>
        </main>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="KiLIFE V2 Access Control Admin Panel"
          className="no-print fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={onClose}
            className="fixed inset-0 bg-black/35 backdrop-blur-[4px]"
          />

          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 36, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 36, scale: 0.985 }}
            transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_DEFAULT}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 flex max-h-[92vh] w-full max-w-[1220px] flex-col overflow-hidden rounded-t-[24px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.3),0_0_0_1px_rgba(0,0,0,0.06)] sm:rounded-[24px]"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Shield className="h-4 w-4 text-[#0071E3]" />
                  <h3 className="apple-title text-[18px] font-semibold text-[#1D1D1F]">
                    Access Control (Admin Panel)
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      session.runtime !== 'local'
                        ? 'bg-[#EDF9F1] text-[#1D8348]'
                        : 'bg-[#FFF4EB] text-[#B85000]'
                    }`}
                  >
                    {session.runtime === 'gas'
                      ? 'Google Apps Script · Server-Side'
                      : session.runtime === 'cf'
                        ? 'Cloudflare · Server-Side'
                        : 'Local Preview · Browser Storage'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#6E6E73]">
                  Create User + Access Code credentials for clients or engineers, or block/remove them anytime.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {standaloneAdminUrl && (
                  <a
                    href={standaloneAdminUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open lightweight standalone Admin Console (?admin=1) — bookmark this for instant access"
                    className="btn-press hidden items-center gap-1 rounded-full border border-black/[0.09] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0071E3] hover:bg-[#EEF5FF] sm:inline-flex"
                  >
                    Standalone Console
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close access control"
                  className="btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[#6E6E73] hover:bg-black/[0.1] hover:text-[#1D1D1F]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            {panelBody}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
