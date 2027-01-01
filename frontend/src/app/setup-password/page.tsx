"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_POLICY_HINT,
  apiSetupPassword,
  checkPasswordLocally,
  errorMessage,
} from "@/lib/api";
import { VSOFT_LOGO_URL } from "@/lib/constants";

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#BA8835] focus-visible:outline-offset-2";
const INPUT_CLASS = `h-[44px] w-full min-w-0 rounded-[8px] border border-[#7F8BA3] bg-white pl-10 pr-11 text-[14px] text-[#0C1B42] placeholder:text-[#6B7287] transition ${FOCUS_RING}`;

function SetupPasswordForm() {
  const params = useSearchParams();
  // Read the one-time invite token once, then strip it from the address bar/history.
  const [token] = useState(() => (params.get("token") || "").trim());
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.search.includes("token=")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError("");
    if (!token) return setError("This link is not valid. Ask AVMLabs for a new invite link.");
    const policy = checkPasswordLocally(password);
    if (policy) return setError(policy);
    if (password !== confirm) return setError("The two passwords do not match.");
    setLoading(true);
    try {
      const res = await apiSetupPassword(token, password);
      setDone(res?.message || "Password set. Please sign in.");
      setPassword("");
      setConfirm("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex w-full max-w-[460px] flex-col gap-3 rounded-[10px] border border-[#EEF0F3] bg-white px-6 py-7 shadow-[0_16px_40px_rgba(12,27,66,0.07)] sm:px-9"
    >
      <div className="flex justify-center pb-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={VSOFT_LOGO_URL} alt="AVM Labs — Wellness Laboratory" style={{ width: 152, height: "auto" }} />
      </div>
      <div className="text-center">
        <h1 className="text-[26px] font-bold tracking-[-0.5px] text-[#0C1B42]">Set your password</h1>
        <p className="mt-1 text-[14px] text-[#4F5870]">Choose the password for your VMart account.</p>
      </div>

      {done ? (
        <>
          <p role="status" className="rounded-[8px] border border-[#1E3A6D]/20 bg-[#F1F2F6] px-3 py-2 text-[13px] font-medium text-[#0C1B42]">
            {done}
          </p>
          <Link
            href="/"
            className={`flex h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#1E3A6D] px-5 text-[14.5px] font-semibold text-white hover:bg-[#162C54] ${FOCUS_RING}`}
          >
            <span>Go to sign in</span>
            <ArrowRight className="h-[17px] w-[17px]" />
          </Link>
        </>
      ) : (
        <>
          {[
            { id: "setup-password", label: "New password", value: password, set: setPassword, ph: `At least ${PASSWORD_MIN_LENGTH} characters` },
            { id: "setup-confirm", label: "Confirm new password", value: confirm, set: setConfirm, ph: "Type the password again" },
          ].map((f) => (
            <div key={f.id} className="flex flex-col gap-1">
              <label htmlFor={f.id} className="text-[13px] font-semibold text-[#0C1B42]">
                {f.label}
              </label>
              <div className="relative flex items-center">
                <Lock aria-hidden="true" className="pointer-events-none absolute left-3.5 h-[17px] w-[17px] text-[#6B7287]" />
                <input
                  id={f.id}
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  maxLength={128}
                  value={f.value}
                  onChange={(e) => {
                    f.set(e.target.value);
                    setError("");
                  }}
                  placeholder={f.ph}
                  className={INPUT_CLASS}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? "Hide password" : "Show password"}
                  className={`absolute right-1.5 grid h-9 w-9 place-items-center rounded-[6px] text-[#5F6678] hover:bg-[#F1F2F6] cursor-pointer ${FOCUS_RING}`}
                >
                  {show ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
                </button>
              </div>
            </div>
          ))}
          <p className="text-[12px] text-[#5F6678]">{PASSWORD_POLICY_HINT}</p>
          {!token && (
            <p role="alert" className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-medium text-[#b3202c]">
              This link has no invite token. Ask AVMLabs for a new invite link.
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-medium text-[#b3202c]">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={loading || !token}
            className={`flex h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#1E3A6D] px-5 text-[14.5px] font-semibold text-white hover:bg-[#162C54] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}
          >
            <span>{loading ? "Saving..." : "Set password"}</span>
            {!loading && <ArrowRight className="h-[17px] w-[17px]" />}
          </button>
        </>
      )}
    </form>
  );
}

export default function SetupPasswordPage() {
  return (
    <main
      style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }}
      className="flex min-h-[100dvh] items-center justify-center bg-[#FAFAF8] px-4 py-8 text-[#0C1B42]"
    >
      <Suspense fallback={<div className="min-h-[200px]" />}>
        <SetupPasswordForm />
      </Suspense>
    </main>
  );
}
