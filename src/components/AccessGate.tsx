import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Compass, Eye, EyeOff, Lock, Shield, ShieldCheck } from 'lucide-react';
import { ENV_ADMIN_USER, isCfRuntime } from '../utils/accessService';
import { APPLE_REDUCED_TRANSITION, APPLE_SPRING_DEFAULT } from '../utils/applePhysics';

interface AccessGateProps {
  initialUser?: string;
  initialCode?: string;
  checking?: boolean;
  error?: string;
  isGas: boolean;
  adminOnly?: boolean;
  estimatorUrl?: string;
  onSubmit: (username: string, code: string) => void;
}

export const AccessGate: React.FC<AccessGateProps> = ({
  initialUser = '',
  initialCode = '',
  checking = false,
  error = '',
  isGas,
  adminOnly = false,
  estimatorUrl,
  onSubmit,
}) => {
  const prefersReduced = useReducedMotion();
  const [username, setUsername] = useState(initialUser);
  const [code, setCode] = useState(initialCode);
  const [showCode, setShowCode] = useState(false);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (checking) return;
    onSubmit(username.trim(), code.trim());
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5F5F7] px-4 py-8 text-[#1D1D1F]">
      <motion.div
        initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_DEFAULT}
        className="w-full max-w-[410px] rounded-[26px] bg-white p-6 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.16),0_0_0_1px_rgba(0,0,0,0.06)] sm:p-7"
      >
        {/* Brand Header */}
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-b from-[#0077ED] to-[#005CC5] text-white shadow-[0_4px_12px_rgba(0,113,227,0.34),inset_0_1px_0_rgba(255,255,255,0.28)]">
            {adminOnly ? <Shield className="h-5 w-5" /> : <Compass className="h-5 w-5" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="apple-title text-[20px] font-bold text-[#1D1D1F]">
                KiLIFE V2
              </h1>
              <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[10px] font-semibold text-[#0071E3]">
                {adminOnly ? 'Admin Console' : 'Estimator'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#6E6E73]">
              {adminOnly
                ? 'Owner-only user management & sharing monitor.'
                : 'Enter your User and Access Code to open the estimator.'}
            </p>
          </div>
        </div>

        {/* Credentials Form */}
        <form onSubmit={handleFormSubmit} className="mt-6 space-y-3.5">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[#1D1D1F]">User</span>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter your username"
              autoComplete="username"
              autoFocus
              disabled={checking}
              className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm font-medium"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[#1D1D1F]">Access Code</span>
            <div className="relative flex items-center">
              <input
                type={showCode ? 'text' : 'password'}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter your access code"
                autoComplete="current-password"
                disabled={checking}
                className="apple-input w-full rounded-xl py-2.5 pl-3.5 pr-10 font-mono-num text-sm font-medium"
              />
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                aria-label={showCode ? 'Hide access code' : 'Show access code'}
                className="btn-press absolute right-2 rounded-lg p-1.5 text-[#86868B] hover:bg-black/[0.05] hover:text-[#1D1D1F]"
              >
                {showCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </label>

          {/* Status / Error Line */}
          <div className="min-h-[20px] text-xs font-medium">
            {checking ? (
              <span className="text-[#6E6E73]">Verifying credentials…</span>
            ) : error ? (
              <span className="text-[#D70015]">{error}</span>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={checking}
            className="btn-press inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0071E3] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_4px_14px_rgba(0,113,227,0.34)] transition-colors hover:bg-[#0062C4] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <Lock className="h-4 w-4" />
            {checking ? 'Verifying…' : adminOnly ? 'Open Admin Console' : 'Unlock Estimator'}
          </button>
        </form>

        {/* Local Dev Preview Hint (only when running on your own PC; hidden on Google Apps Script and Cloudflare) */}
        {!isGas && !isCfRuntime() && (
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#F5F5F7] px-3 py-2.5 text-[11px] text-[#515154]">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0071E3]" />
            <div>
              {ENV_ADMIN_USER ? (
                <>
                  <strong className="text-[#1D1D1F]">Local Dev Preview:</strong> Sign in with your{' '}
                  <code className="font-mono-num font-semibold text-[#0071E3]">.env</code> Admin
                  login (<code className="font-mono-num font-semibold text-[#1D1D1F]">{ENV_ADMIN_USER}</code>).
                </>
              ) : (
                <>
                  <strong className="text-[#1D1D1F]">Local Dev Preview:</strong> Set{' '}
                  <code className="font-mono-num font-semibold text-[#0071E3]">KILIFE_ADMIN_USER</code>{' '}
                  and{' '}
                  <code className="font-mono-num font-semibold text-[#0071E3]">KILIFE_ADMIN_CODE</code>{' '}
                  in <code className="font-mono-num">.env</code> to configure your Admin login.
                </>
              )}
            </div>
          </div>
        )}

        <p className="mt-5 border-t border-black/[0.06] pt-3.5 text-center text-[11px] text-[#86868B]">
          {adminOnly ? (
            <>
              Guest logins cannot open this console.
              {estimatorUrl && (
                <>
                  <br />
                  <a
                    href={estimatorUrl}
                    className="font-semibold text-[#0071E3] hover:underline"
                  >
                    Open Full Estimator →
                  </a>
                </>
              )}
            </>
          ) : (
            <>
              KiLIFE V2 Estimator · Created by Nikko Quilay.
              <br />
              Request a User &amp; Access Code from the owner if you don&apos;t have one.
            </>
          )}
        </p>
      </motion.div>
    </div>
  );
};
