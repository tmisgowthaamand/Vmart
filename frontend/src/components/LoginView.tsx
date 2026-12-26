"use client";

import React, { useEffect, useState } from "react";
import { ROLES_META } from "@/lib/constants";
import { apiRequest, apiSendOtp } from "@/lib/api";
import { useVMart } from "@/lib/store";
import { UserRole } from "@/types/vmart";
import { BrandLogo, TubeRack } from "./SharedUI";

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
    <div className="grid min-h-screen grid-cols-1 md:grid-cols-[1.1fr_1fr]">
      {/* Left Brand Panel */}
      <section className="flex flex-col gap-5 overflow-hidden bg-[var(--main)] p-6 text-white md:p-14">
        <div>
          <BrandLogo />
        </div>
        <h1 className="max-w-[16ch] text-[clamp(34px,4.2vw,48px)] font-semibold leading-[1.08] tracking-[-0.025em]">
          VMart, the one-stop store for labs
        </h1>
        <p className="max-w-[44ch] text-[16px] leading-relaxed text-white/85">
          Order every material your lab needs, and send the tests you do not run to an
          outlab.
        </p>
        <div className="hidden md:block mt-auto">
          <TubeRack decorative />
        </div>
      </section>

      {/* Right Sign-In Panel */}
      <section className="flex flex-col justify-center bg-[var(--canvas)] p-6 md:p-14">
        <form onSubmit={handleLogin} className="mx-auto grid w-full max-w-[460px] gap-3.5">
          <h2 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Sign in
          </h2>

          {(Object.entries(ROLES_META) as [UserRole, { title: string; subtitle: string }][]).map(
            ([key, meta]) => {
              const pressed = role === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => selectRole(key)}
                  aria-pressed={pressed}
                  className={`block w-full rounded-[10px] border px-4 py-3 text-left transition cursor-pointer ${
                    pressed
                      ? "border-[var(--main)] bg-white ring-1 ring-[var(--main)] shadow-xs"
                      : "border-[var(--line)] bg-white hover:border-[var(--main)]/40"
                  }`}
                >
                  <b className="block text-[16px] font-semibold text-[var(--ink)]">
                    {meta.title} login
                  </b>
                  <span className="text-[13.5px] text-[var(--soft)]">{meta.subtitle}</span>
                </button>
              );
            }
          )}

          {role !== "admin" && (
            <label className="grid gap-1 text-sm font-semibold">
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
                className="min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-base font-normal"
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
            <label className={`grid gap-1 text-sm font-semibold ${otpMode && !otpSent ? "sm:col-span-2" : ""}`}>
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
                className="min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-base font-normal"
              />
            </label>
            {otpMode ? (
              otpSent && (
                <label className="grid gap-1 text-sm font-semibold">
                  6-digit OTP
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="Enter OTP"
                    className="min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-base font-normal tracking-widest"
                  />
                </label>
              )
            ) : (
              <label className="grid gap-1 text-sm font-semibold">
                Password
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-base font-normal"
                />
              </label>
            )}
          </div>

          {infoMsg && (
            <p className="rounded-lg border border-[var(--main)]/25 bg-[var(--tint)] px-3 py-2 text-xs font-medium text-[var(--ink)]">
              {infoMsg}
            </p>
          )}

          {errorMsg && (
            <p className="rounded-lg border border-[var(--bad)]/30 bg-[var(--bad)]/5 px-3 py-2 text-xs font-medium text-[var(--bad)]">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !userId.trim() || (otpMode ? (otpSent && otpCode.trim().length < 6) : !password)}
            className="min-h-[46px] w-full rounded-lg bg-[var(--sun)] px-4 py-2.5 text-base font-bold text-[var(--onsun)] hover:brightness-95 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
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
            className="text-center text-xs font-semibold text-[var(--main)] hover:underline cursor-pointer"
          >
            {otpMode ? "Sign in with password instead" : "Sign in with SMS OTP"}
          </button>
        </form>
      </section>
    </div>
  );
}
