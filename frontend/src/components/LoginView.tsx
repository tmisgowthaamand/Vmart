"use client";

import React, { useEffect, useState } from "react";
import { ROLES_META } from "@/lib/constants";
import { apiRequest, apiSendOtp } from "@/lib/api";
import { useVMart } from "@/lib/store";
import { UserRole } from "@/types/vmart";
import {
  Building2,
  CheckCircle2,
  FlaskConical,
  Lock,
  Microscope,
  Package,
  ReceiptText,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { BrandLogo } from "./SharedUI";

interface LoginAccountOption {
  userCode: string;
  displayName: string;
}

function getDemoPassword() {
  return process.env.NEXT_PUBLIC_DEMO_PASSWORD || "";
}

function getDemoAdminUser() {
  return process.env.NEXT_PUBLIC_DEMO_ADMIN_USER || "";
}

const ROLE_ICONS: Record<UserRole, React.ReactNode> = {
  admin: <ShieldCheck className="h-5 w-5" />,
  client: <Building2 className="h-5 w-5" />,
  outlab: <Microscope className="h-5 w-5" />,
};

export function LoginView() {
  const { signInWithApi, verifyOtpWithApi } = useVMart();
  const [role, setRole] = useState<UserRole>("admin");
  const [labAccounts, setLabAccounts] = useState<LoginAccountOption[]>([]);
  const [outlabAccounts, setOutlabAccounts] = useState<LoginAccountOption[]>([]);
  const [selectedLabCode, setSelectedLabCode] = useState("");
  const [selectedOutlabCode, setSelectedOutlabCode] = useState("");
  const [userId, setUserId] = useState(getDemoAdminUser());
  const [password, setPassword] = useState(getDemoPassword());
  const [otpMode, setOtpMode] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<LoginAccountOption[]>("/auth/accounts?role=Lab"),
      apiRequest<LoginAccountOption[]>("/auth/accounts?role=Outlab"),
    ])
      .then(([labs, outlabs]) => {
        if (!active) return;
        setLabAccounts(labs);
        setOutlabAccounts(outlabs);
        if (labs.length) setSelectedLabCode(labs[0].userCode);
        if (outlabs.length) setSelectedOutlabCode(outlabs[0].userCode);
      })
      .catch(() => {
        // Keep dropdown empty if API is temporarily unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  const selectRole = (nextRole: UserRole) => {
    setRole(nextRole);
    setErrorMsg("");
    setInfoMsg("");
    setOtpSent(false);
    setOtpCode("");
    if (nextRole === "admin") {
      setUserId(getDemoAdminUser());
    } else if (nextRole === "client") {
      setUserId(selectedLabCode || labAccounts[0]?.userCode || "");
    } else {
      setUserId(selectedOutlabCode || outlabAccounts[0]?.userCode || "");
    }
    setPassword(getDemoPassword());
  };

  const activeAccounts = role === "client" ? labAccounts : outlabAccounts;
  const activeSelectedCode = role === "client" ? selectedLabCode : selectedOutlabCode;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !userId.trim()) return;
    if (otpMode) {
      if (!otpSent) {
        setLoading(true);
        setErrorMsg("");
        setInfoMsg("");
        try {
          const res = await apiSendOtp(userId.trim());
          setOtpSent(true);
          setInfoMsg(res.message || "OTP sent to your registered mobile.");
        } catch (err: any) {
          setErrorMsg(err?.message || "Could not send OTP.");
        } finally {
          setLoading(false);
        }
        return;
      }
      if (!otpCode.trim()) return;
      setLoading(true);
      setErrorMsg("");
      const res = await verifyOtpWithApi(userId.trim(), otpCode.trim());
      setLoading(false);
      if (!res.ok) setErrorMsg(res.error || "Invalid OTP.");
      return;
    }
    if (!password) return;
    setLoading(true);
    setErrorMsg("");
    const res = await signInWithApi(userId.trim(), password);
    setLoading(false);
    if (!res.ok) setErrorMsg(res.error || "Sign in failed.");
  };

  return (
    <div className="grid min-h-[100dvh] grid-cols-1 lg:grid-cols-[1.12fr_1fr]">
      {/* Left Brand Hero Panel */}
      <section className="relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#231043] via-[#4c2a85] to-[#6336ab] px-5 py-6 text-white sm:px-8 sm:py-8 lg:px-12 lg:py-9">
        {/* Subtle ambient dot-grid & radial glow */}
        <div className="vmart-hero-grid pointer-events-none absolute inset-0 opacity-50" />
        <div className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#f5b718]/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-[#8b5cf6]/30 blur-3xl" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo className="shadow-lg border-white/20" />
            <div className="border-l border-white/25 pl-3">
              <b className="block text-xl font-bold tracking-tight">VMart</b>
              <span className="text-[11px] font-medium uppercase tracking-widest text-white/70">
                AVMLabs B2B Platform
              </span>
            </div>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-[#f5b718]" />
            India Diagnostic Network
          </span>
        </div>

        <div className="relative z-10 my-5 lg:my-0">
          <h1 className="max-w-[16ch] text-[clamp(26px,3.4vw,42px)] font-bold leading-[1.12] tracking-[-0.03em]">
            The modern supply & referral hub for labs.
          </h1>
          <p className="mt-3 max-w-[46ch] text-[14.5px] leading-relaxed text-white/80 sm:text-[15px]">
            Procure diagnostic reagents, equipment, and consumables — and seamlessly route specialized tests to accredited Outlab partners with GST-ready billing.
          </p>

          <div className="mt-6 hidden gap-3 sm:grid sm:grid-cols-3 lg:grid-cols-3">
            <div className="rounded-xl border border-white/15 bg-white/[0.08] p-3.5 backdrop-blur-sm">
              <Package className="h-5 w-5 text-[#f5b718]" />
              <b className="mt-2 block text-[13.5px] font-semibold">Lab Materials</b>
              <p className="mt-1 text-[11.5px] leading-relaxed text-white/75">
                Tubes, kits, reagents, QC & analysers in one catalog.
              </p>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/[0.08] p-3.5 backdrop-blur-sm">
              <FlaskConical className="h-5 w-5 text-[#f5b718]" />
              <b className="mt-2 block text-[13.5px] font-semibold">Outlab Routing</b>
              <p className="mt-1 text-[11.5px] leading-relaxed text-white/75">
                Sample tracking & expiring signed report downloads.
              </p>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/[0.08] p-3.5 backdrop-blur-sm">
              <ReceiptText className="h-5 w-5 text-[#f5b718]" />
              <b className="mt-2 block text-[13.5px] font-semibold">GST & Credit</b>
              <p className="mt-1 text-[11.5px] leading-relaxed text-white/75">
                Automated CGST/SGST/IGST PDF invoices & credit limits.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 hidden flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/15 pt-4 text-xs text-white/75 sm:flex">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#f5b718]" />
            Role-isolated API
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#f5b718]" />
            Encrypted PostgreSQL
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Smartphone className="h-3.5 w-3.5 text-[#f5b718]" />
            SMS OTP Secured
          </span>
        </div>
      </section>

      {/* Right Sign-In Card Panel */}
      <section className="flex min-w-0 flex-col items-center justify-center bg-[var(--canvas)] px-3 py-5 pb-[max(20px,env(safe-area-inset-bottom))] sm:px-8 lg:px-10 lg:py-8">
        <form
          onSubmit={handleLogin}
          className="w-full min-w-0 max-w-[440px] overflow-hidden rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_16px_40px_-20px_rgba(15,23,42,0.14)] sm:p-7"
        >
          <div className="mb-4">
            <h2 className="text-[22px] font-bold tracking-tight text-[var(--ink)] sm:text-[24px]">
              Sign in to VMart
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[var(--soft)]">
              Select your portal to continue securely.
            </p>
          </div>

          <div className="grid min-w-0 gap-2.5">
            {(Object.entries(ROLES_META) as [UserRole, { title: string; subtitle: string }][]).map(
              ([key, meta]) => {
                const pressed = role === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => selectRole(key)}
                    aria-pressed={pressed}
                    className={`flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl border px-3 py-2.5 text-left transition cursor-pointer sm:gap-3.5 sm:px-4 sm:py-3 ${
                      pressed
                        ? "border-[var(--main)] bg-[var(--tint)] ring-1 ring-[var(--main)]/20"
                        : "border-[var(--line)] bg-white hover:border-[#cbd5e1] hover:bg-[#f8fafc]"
                    }`}
                  >
                    <span
                      className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg transition sm:h-10 sm:w-10 ${
                        pressed
                          ? "bg-[var(--main)] text-white shadow-sm"
                          : "bg-[#f1f5f9] text-[#475569]"
                      }`}
                    >
                      {ROLE_ICONS[key]}
                    </span>
                    <span className="min-w-0 flex-1 overflow-hidden">
                      <b className="block text-[14px] font-semibold text-[var(--ink)] sm:text-[14.5px]">
                        {meta.title} login
                      </b>
                      <span className="block text-[12px] leading-snug text-[var(--soft)] sm:text-[12.5px]">
                        {meta.subtitle}
                      </span>
                    </span>
                    {pressed && (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--main)]" />
                    )}
                  </button>
                );
              }
            )}
          </div>

          <div className="mt-5 grid gap-3.5">
            {role !== "admin" && (
              <label className="grid gap-1.5 text-[13px] font-semibold text-[#334155]">
                {role === "client" ? "Lab account" : "Outlab account"}
                <select
                  value={activeSelectedCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    if (role === "client") setSelectedLabCode(code);
                    else setSelectedOutlabCode(code);
                    setUserId(code);
                    setOtpSent(false);
                    setOtpCode("");
                    setInfoMsg("");
                    setErrorMsg("");
                  }}
                  className="h-11 w-full rounded-xl border border-[var(--line)] bg-[#f8fafc] px-3.5 text-sm font-medium text-[var(--ink)] transition focus:bg-white"
                >
                  {activeAccounts.length === 0 ? (
                    <option value="">Loading accounts...</option>
                  ) : (
                    activeAccounts.map((acc) => (
                      <option key={acc.userCode} value={acc.userCode}>
                        {acc.displayName}
                      </option>
                    ))
                  )}
                </select>
              </label>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={`grid gap-1.5 text-[13px] font-semibold text-[#334155] ${otpMode && !otpSent ? "sm:col-span-2" : ""}`}>
                User ID
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={userId}
                  onChange={(e) => {
                    setUserId(e.target.value);
                    setOtpSent(false);
                  }}
                  placeholder="Enter user ID"
                  className="h-11 w-full rounded-xl border border-[var(--line)] bg-[#f8fafc] px-3.5 text-sm font-normal text-[var(--ink)] transition focus:bg-white"
                />
              </label>
              {otpMode ? (
                otpSent && (
                  <label className="grid gap-1.5 text-[13px] font-semibold text-[#334155]">
                    6-digit OTP
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                      placeholder="••••••"
                      className="h-11 w-full rounded-xl border border-[var(--line)] bg-[#f8fafc] px-3.5 text-sm font-semibold tracking-[0.25em] text-[var(--ink)] transition focus:bg-white"
                    />
                  </label>
                )
              ) : (
                <label className="grid gap-1.5 text-[13px] font-semibold text-[#334155]">
                  Password
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="h-11 w-full rounded-xl border border-[var(--line)] bg-[#f8fafc] px-3.5 text-sm font-normal text-[var(--ink)] transition focus:bg-white"
                  />
                </label>
              )}
            </div>

            {infoMsg && (
              <p className="rounded-xl border border-[var(--main)]/20 bg-[var(--tint)] px-3.5 py-2.5 text-xs font-medium text-[var(--main)]">
                {infoMsg}
              </p>
            )}

            {errorMsg && (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[var(--bad)]">
                {errorMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || !userId.trim() || (otpMode ? (otpSent && otpCode.trim().length < 6) : !password)}
              className="mt-1 h-11 w-full rounded-xl bg-[var(--sun)] px-4 text-sm font-bold text-[var(--onsun)] shadow-sm transition hover:brightness-95 active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading
                ? otpMode
                  ? otpSent
                    ? "Verifying..."
                    : "Sending OTP..."
                  : "Signing in..."
                : otpMode
                  ? otpSent
                    ? `Verify OTP & sign in as ${ROLES_META[role].title}`
                    : "Send SMS OTP"
                  : `Sign in as ${ROLES_META[role].title}`}
            </button>

            <button
              type="button"
              onClick={() => {
                setOtpMode((v) => !v);
                setOtpSent(false);
                setOtpCode("");
                setInfoMsg("");
                setErrorMsg("");
              }}
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--main)] hover:underline cursor-pointer pt-1"
            >
              <Smartphone className="h-3.5 w-3.5" />
              {otpMode ? "Sign in with password instead" : "Sign in with SMS OTP"}
            </button>
          </div>
        </form>

        <p className="mt-4 text-center text-[11.5px] text-[var(--soft)]">
          Protected with role-based access, audit logs & 15-min idle timeout
        </p>
      </section>
    </div>
  );
}
