import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Flag, History, Loader2, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { fetchAuditLog, type AuditLogResult, type AuditLogRow } from '../utils/accessService';

const EVENT_META: Record<AuditLogRow['event'], { label: string; cls: string }> = {
  login: { label: 'Login', cls: 'bg-[#EDF9F1] text-[#1D8348]' },
  login_admin: { label: 'Admin login', cls: 'bg-[#EEF5FF] text-[#0071E3]' },
  denied: { label: 'Failed login', cls: 'bg-[#FFF4EB] text-[#B85000]' },
  locked_out: { label: 'Locked out', cls: 'bg-[#D70015] text-white' },
  admin_change: { label: 'Admin change', cls: 'bg-black/[0.06] text-[#1D1D1F]' },
  admin_denied: { label: 'Wrong admin login', cls: 'bg-[#FFF0F0] text-[#D70015]' },
  concurrent: { label: 'Multi-device', cls: 'bg-[#D70015] text-white' },
  kicked: { label: 'Signed out', cls: 'bg-[#FFF0F0] text-[#D70015]' },
  revoked: { label: 'Access ended', cls: 'bg-[#FFF0F0] text-[#D70015]' },
};

const RANGES = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'all', label: 'All time' },
] as const;
type Range = (typeof RANGES)[number]['value'];

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function rangeFrom(r: Range): number {
  if (r === 'today') return startOfToday();
  if (r === '7d') return Date.now() - 7 * 86400000;
  if (r === '30d') return Date.now() - 30 * 86400000;
  return 0;
}

const fmtTime = (ts: number) =>
  new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }).format(new Date(ts));

function toCsv(rows: AuditLogRow[]): string {
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['Time (Manila)', 'Event', 'User', 'Role', 'Detail', 'Location', 'Device', 'IP'];
  const body = rows.map((r) =>
    [new Date(r.ts).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }), EVENT_META[r.event]?.label ?? r.event, r.username, r.role, r.detail, r.location, r.device, r.ip].map(cell).join(',')
  );
  return [head.join(','), ...body].join('\r\n');
}

export const AuditMonitor: React.FC<{ adminUser: string; adminCode: string; usernames: string[] }> = ({ adminUser, adminCode, usernames }) => {
  const [event, setEvent] = useState('');
  const [user, setUser] = useState('');
  const [range, setRange] = useState<Range>('7d');
  const [q, setQ] = useState('');
  const [qLive, setQLive] = useState('');
  const [data, setData] = useState<AuditLogResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(0);
  const reqId = useRef(0);

  const filters = useCallback(() => ({ event, user, from: rangeFrom(range), q: qLive, dayStart: startOfToday() }), [event, user, range, qLive]);

  const load = useCallback(
    async (more = false) => {
      const id = ++reqId.current;
      setBusy(true);
      setError('');
      try {
        const before = more && data?.rows.length ? data.rows[data.rows.length - 1].id : undefined;
        const res = await fetchAuditLog(adminUser, adminCode, filters(), { limit: 100, before });
        if (id !== reqId.current) return;
        setData((prev) => (more && prev ? { ...res, rows: [...prev.rows, ...res.rows] } : res));
        setUpdatedAt(Date.now());
      } catch (e) {
        if (id === reqId.current) setError(e instanceof Error ? e.message : 'Could not load the activity log');
      } finally {
        if (id === reqId.current) setBusy(false);
      }
    },
    [adminUser, adminCode, filters, data]
  );

  // Reload when filters change (search waits until you stop typing)
  useEffect(() => {
    const t = window.setTimeout(() => setQLive(q.trim()), 350);
    return () => window.clearTimeout(t);
  }, [q]);
  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, user, range, qLive, adminUser, adminCode]);
  useEffect(() => {
    if (!auto) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(false);
    }, 30000);
    return () => window.clearInterval(t);
  }, [auto, load]);

  const exportCsv = async () => {
    try {
      setBusy(true);
      const res = await fetchAuditLog(adminUser, adminCode, filters(), { limit: 5000 });
      const blob = new Blob(['﻿', toCsv(res.rows)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `kilife-estimator-activity-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  const s = data?.summary;
  const tiles: { label: string; value: number | undefined; alert?: boolean }[] = [
    { label: 'Logins today', value: s?.loginsToday },
    { label: 'Failed today', value: s?.failedToday, alert: (s?.failedToday ?? 0) > 0 },
    { label: 'Lockouts (24h)', value: s?.lockouts24h, alert: (s?.lockouts24h ?? 0) > 0 },
    { label: 'Flagged accounts', value: s?.flaggedUsers, alert: (s?.flaggedUsers ?? 0) > 0 },
    { label: 'Suspicious IPs (24h)', value: s?.suspiciousIps, alert: (s?.suspiciousIps ?? 0) > 0 },
    { label: 'Multi-device (7d)', value: s?.flags7d, alert: (s?.flags7d ?? 0) > 0 },
    { label: 'People online now', value: s?.onlineUsers },
  ];
  const flagUsers = data?.flags?.users ?? [];
  const flagIps = data?.flags?.ips ?? [];

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h4 className="flex items-center gap-1.5 text-[13px] font-medium text-[#1D1D1F]">
          <History className="h-4 w-4 text-[#6E6E73]" /> Audit monitor
          <span className="text-[11px] font-normal text-[#86868B]">
            Every login, failed attempt and admin change, kept for 12 months
          </span>
        </h4>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-[#6E6E73]">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="h-3.5 w-3.5 accent-[#0071E3]" />
            Auto-refresh
          </label>
          <button type="button" onClick={() => void load(false)} disabled={busy} className="btn-press inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1D1D1F] disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button type="button" onClick={() => void exportCsv()} disabled={busy} className="btn-press inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1D1D1F] disabled:opacity-50">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl bg-[#F5F5F7] px-3 py-2.5 ring-1 ring-black/[0.05]">
            <div className="text-[11px] text-[#6E6E73]">{t.label}</div>
            <div className={`font-mono-num text-[20px] font-semibold ${t.alert ? 'text-[#D70015]' : 'text-[#1D1D1F]'}`}>{t.value ?? '–'}</div>
          </div>
        ))}
      </div>

      {(flagUsers.length > 0 || flagIps.length > 0) && (
        <div className="space-y-2 rounded-2xl border border-[#D70015]/20 bg-[#FFF8F8] p-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#1D1D1F]">
            <Flag className="h-3.5 w-3.5 text-[#D70015]" /> Needs a look
            <span className="font-normal text-[#86868B]">Click a name or IP to see its activity</span>
          </div>
          <ul className="space-y-1.5">
            {flagUsers.map((u) => (
              <li key={u.username} className="flex flex-wrap items-start gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-black/[0.05]">
                <span className={`mt-0.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${u.level === 'flag' ? 'bg-[#D70015] text-white' : 'bg-[#FFF4EB] text-[#B85000]'}`}>
                  {u.level === 'flag' ? 'Flagged' : 'Watch'}
                </span>
                <button type="button" onClick={() => { setUser(u.username); setEvent(''); setRange('30d'); }} className="mt-0.5 text-[12px] font-semibold text-[#0071E3] hover:underline">
                  {u.username}
                </button>
                <span className="min-w-0 flex-1 text-[12px] text-[#424245]">{u.reasons.join(' · ')}</span>
                <span className="font-mono-num text-[11px] text-[#86868B]">last {fmtTime(u.lastSeen)}</span>
              </li>
            ))}
            {flagIps.map((x) => (
              <li key={x.ip} className="flex flex-wrap items-start gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-black/[0.05]">
                <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-[#1D1D1F] px-2 py-0.5 text-[10.5px] font-medium text-white">
                  <ShieldAlert className="h-3 w-3" /> Suspicious IP
                </span>
                <button type="button" onClick={() => { setQ(x.ip); setUser(''); setEvent('failed'); setRange('today'); }} className="mt-0.5 font-mono-num text-[12px] font-semibold text-[#0071E3] hover:underline">
                  {x.ip}
                </button>
                <span className="min-w-0 flex-1 text-[12px] text-[#424245]">
                  {x.fails} failed logins in 24 hours trying {x.usernames.length} usernames ({x.usernames.join(', ')}){x.location ? ` · ${x.location}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] leading-relaxed text-[#86868B]">
            Flagged: 2+ cities in 24 hours, 2+ countries in 30 days, or 8+ networks in 7 days. Watch: 5–7 networks in 7 days (phones on mobile data change networks often).
            If someone is sharing their login, change their access code or use Block in the list above.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select value={event} onChange={(e) => setEvent(e.target.value)} className="apple-input rounded-lg px-2.5 py-1.5 text-xs" aria-label="Event type">
          <option value="">All events</option>
          <option value="logins">Logins</option>
          <option value="failed">Failed logins & lockouts</option>
          <option value="admin">Admin changes</option>
          <option value="flags">Sharing flags</option>
        </select>
        <select value={user} onChange={(e) => setUser(e.target.value)} className="apple-input rounded-lg px-2.5 py-1.5 text-xs" aria-label="User">
          <option value="">Everyone</option>
          {[adminUser, ...usernames].filter((v, i, a) => v && a.indexOf(v) === i).map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
        <select value={range} onChange={(e) => setRange(e.target.value as Range)} className="apple-input rounded-lg px-2.5 py-1.5 text-xs" aria-label="Date range">
          {RANGES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-black/[0.04] px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-[#86868B]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search user, detail, place, device or IP" className="w-full bg-transparent text-xs outline-none" aria-label="Search activity" />
        </label>
      </div>

      {error && <p className="rounded-lg bg-[#FFF0F0] px-3 py-2 text-xs text-[#D70015]">{error}</p>}

      <div className="max-h-[420px] overflow-auto rounded-2xl ring-1 ring-black/[0.06]">
        <table className="w-full min-w-[720px] text-left text-[12px]">
          <thead className="sticky top-0 bg-[#F5F5F7] text-[11px] text-[#6E6E73]">
            <tr>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-2 py-2 font-medium">Event</th>
              <th className="px-2 py-2 font-medium">User</th>
              <th className="px-2 py-2 font-medium">Detail</th>
              <th className="px-2 py-2 font-medium">Where</th>
              <th className="px-2 py-2 font-medium">Device</th>
              <th className="px-3 py-2 font-medium">IP</th>
            </tr>
          </thead>
          <tbody>
            {data && data.rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#86868B]">
                  No activity for these filters.
                </td>
              </tr>
            )}
            {!data && busy && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#86868B]">
                  <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                </td>
              </tr>
            )}
            {data?.rows.map((r) => {
              const m = EVENT_META[r.event] ?? { label: r.event, cls: 'bg-black/[0.06] text-[#1D1D1F]' };
              return (
                <tr key={r.id} className="border-t border-black/[0.05] align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-mono-num text-[#6E6E73]">{fmtTime(r.ts)}</td>
                  <td className="px-2 py-2">
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-medium ${m.cls}`}>{m.label}</span>
                  </td>
                  <td className="px-2 py-2 font-medium text-[#1D1D1F]">{r.username || '—'}</td>
                  <td className="px-2 py-2 text-[#424245]">{r.detail}</td>
                  <td className="px-2 py-2 text-[#6E6E73]">{r.location || '—'}</td>
                  <td className="max-w-[180px] truncate px-2 py-2 text-[#6E6E73]" title={r.device}>{r.device || '—'}</td>
                  <td className="px-3 py-2 font-mono-num text-[11px] text-[#86868B]">{r.ip}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between px-1 text-[11px] text-[#86868B]">
        <span>{updatedAt ? `Updated ${fmtTime(updatedAt)}${auto ? ' · refreshes every 30 seconds' : ''}` : ''}</span>
        {data?.hasMore && (
          <button type="button" onClick={() => void load(true)} disabled={busy} className="btn-press rounded-lg border border-black/10 bg-white px-3 py-1.5 text-[11px] font-medium text-[#1D1D1F] disabled:opacity-50">
            Load older entries
          </button>
        )}
      </div>
    </section>
  );
};
