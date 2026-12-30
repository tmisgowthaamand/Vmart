"use client";

import React, { useState } from "react";
import { apiSendOtp } from "@/lib/api";
import { useVMart } from "@/lib/store";
import { UserRole } from "@/types/vmart";
import {
  Activity,
  ArrowRight,
  Beaker,
  Building2,
  Eye,
  EyeOff,
  FlaskConical,
  Lock,
  Microscope,
  MonitorCheck,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Snowflake,
  Tag,
  TestTubeDiagonal,
  User,
} from "lucide-react";

const ROLE_ORDER: {
  key: UserRole;
  label: string;
  helper: string;
  icon: React.ReactNode;
}[] = [
  {
    key: "admin",
    label: "Admin",
    helper: "AVMLabs team: materials, prices, labs and outlabs",
    icon: <ShieldCheck className="h-[18px] w-[18px] shrink-0" />,
  },
  {
    key: "client",
    label: "Lab",
    helper: "AVMLabs B2B clients and labs added by Admin",
    icon: <Building2 className="h-[18px] w-[18px] shrink-0" />,
  },
  {
    key: "outlab",
    label: "Outlab",
    helper: "Partner labs that test the outsourced samples",
    icon: <Microscope className="h-[18px] w-[18px] shrink-0" />,
  },
];

const INFO_TILES: {
  label: string;
  icon: React.ReactNode;
  tone: "navy" | "gold";
}[] = [
  {
    label: "Blood collection",
    icon: <TestTubeDiagonal className="h-7 w-7" strokeWidth={1.6} />,
    tone: "navy",
  },
  {
    label: "Reagents and kits",
    icon: <FlaskConical className="h-7 w-7" strokeWidth={1.6} />,
    tone: "gold",
  },
  {
    label: "Analysers and equipment",
    icon: <MonitorCheck className="h-7 w-7" strokeWidth={1.6} />,
    tone: "navy",
  },
  {
    label: "Rapid tests",
    icon: <Activity className="h-7 w-7" strokeWidth={1.6} />,
    tone: "gold",
  },
  {
    label: "Controls and calibrators",
    icon: <SlidersHorizontal className="h-7 w-7" strokeWidth={1.6} />,
    tone: "navy",
  },
  {
    label: "Microbiology",
    icon: <Microscope className="h-7 w-7" strokeWidth={1.6} />,
    tone: "gold",
  },
  {
    label: "Plastics and glassware",
    icon: <Beaker className="h-7 w-7" strokeWidth={1.6} />,
    tone: "navy",
  },
  {
    label: "PPE and safety",
    icon: <ShieldCheck className="h-7 w-7" strokeWidth={1.6} />,
    tone: "gold",
  },
  {
    label: "Cold chain and transport",
    icon: <Snowflake className="h-7 w-7" strokeWidth={1.6} />,
    tone: "navy",
  },
  {
    label: "Waste, labels, stationery",
    icon: <Tag className="h-7 w-7" strokeWidth={1.6} />,
    tone: "gold",
  },
];

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#BA8835] focus-visible:outline-offset-2";

export function LoginView() {
  const { signInWithApi, verifyOtpWithApi } = useVMart();

  // Default role: Admin (no hardcoded credentials, pure manual entry)
  const [role, setRole] = useState<UserRole>("admin");
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [otpMode, setOtpMode] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  const activeRole = ROLE_ORDER.find((r) => r.key === role) || ROLE_ORDER[0];

  const selectRole = (nextRole: UserRole) => {
    setRole(nextRole);
    // Keep typed User ID & Password when switching roles
    setErrorMsg("");
    setInfoMsg("");
    setOtpSent(false);
    setOtpCode("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const trimmedId = userId.trim();
    if (!trimmedId) {
      setErrorMsg("Please enter your User ID.");
      return;
    }

    if (otpMode) {
      if (!otpSent) {
        setLoading(true);
        setErrorMsg("");
        setInfoMsg("");
        try {
          const res = await apiSendOtp(trimmedId);
          setOtpSent(true);
          setInfoMsg(res.message || "OTP sent to your registered mobile.");
        } catch (err: unknown) {
          setErrorMsg(
            err instanceof Error ? err.message : "Could not send SMS OTP."
          );
        } finally {
          setLoading(false);
        }
        return;
      }

      if (otpCode.trim().length < 6) {
        setErrorMsg("Please enter the 6-digit OTP.");
        return;
      }

      setLoading(true);
      setErrorMsg("");
      const res = await verifyOtpWithApi(trimmedId, otpCode.trim());
      setLoading(false);
      if (!res.ok) {
        setErrorMsg(res.error || "Invalid or expired OTP.");
      }
      return;
    }

    if (!password) {
      setErrorMsg("Please enter your password.");
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setInfoMsg("");
    const res = await signInWithApi(trimmedId, password);
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error || "Invalid User ID or password.");
    }
  };

  const handleForgotPassword = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setOtpMode(true);
    setOtpSent(false);
    setOtpCode("");
    setErrorMsg("");
    setInfoMsg("Sign in with SMS OTP or contact AVMLabs to reset your password.");
  };

  const handleInfoLink = (label: string) => {
    setErrorMsg("");
    setInfoMsg(`${label} is managed by AVMLabs support.`);
  };

  return (
    <div
      style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }}
      className="flex min-h-[100dvh] w-full max-w-full flex-col overflow-x-clip bg-[#FAFAF8] text-[#0C1B42]"
    >
      {/* Main 2-column area (wraps with Login Card first below 1024px) */}
      <div className="flex w-full min-w-0 flex-1 flex-col lg:flex-row">
        {/* LEFT COLUMN: Brand, headline, subtitle, 10 informational tiles */}
        <section className="order-2 flex w-full min-w-0 flex-1 flex-col justify-center border-t border-[#EEF0F3] bg-[#FEFDFD] px-5 py-8 sm:px-10 lg:order-1 lg:basis-[600px] lg:border-t-0 lg:px-[48px] lg:py-5 xl:px-[56px] xl:py-8">
          <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 lg:mx-0 xl:gap-5">
            {/* AVM Labs logo (desktop left column; mobile shows it centered above Welcome Back!) */}
            <div className="hidden lg:block">
              <img
                src="/vsoft-logo.png"
                alt="AVM Labs — Wellness Laboratory"
                className="h-auto w-[124px] object-contain xl:w-[146px]"
              />
            </div>

            {/* Gold rule + tagline */}
            <div className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="block h-[3px] w-[50px] bg-[#BA8835]"
              />
              <p className="text-[11.5px] font-semibold uppercase tracking-[3px] text-[#5F6678] xl:text-[13px]">
                Healthier People, Brighter Tomorrows.
              </p>
            </div>

            {/* Main H1 */}
            <h1 className="text-[32px] font-bold leading-[1.12] tracking-[-1px] text-[#0C1B42] sm:text-[40px] xl:text-[46px]">
              VMart, the <span className="text-[#BA8835]">one-stop</span>
              <br />
              store for labs
            </h1>

            {/* Subtitle */}
            <p className="max-w-[540px] text-[15px] leading-[1.55] text-[#4F5870] xl:text-[16.5px]">
              Order every material your lab needs, and send the tests you do not
              run to an accredited outlab.
            </p>

            {/* 5x2 Informational Tiles (2 cols on mobile, 5 cols on sm+) */}
            <div
              aria-label="Diagnostic product categories"
              className="grid max-w-[620px] grid-cols-2 gap-[10px] sm:grid-cols-5 xl:gap-[12px]"
            >
              {INFO_TILES.map((tile) => (
                <div
                  key={tile.label}
                  className="flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-[8px] border border-[#E8EAF0] bg-white px-2 py-2.5 text-center xl:min-h-[98px] xl:gap-2.5 xl:py-3.5"
                >
                  <span
                    aria-hidden="true"
                    className={
                      tile.tone === "navy" ? "text-[#352999]" : "text-[#BA8835]"
                    }
                  >
                    {tile.icon}
                  </span>
                  <span className="text-[11.5px] font-medium leading-[1.3] text-[#0C1B42] xl:text-[12px]">
                    {tile.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Trust bar + centred Login Card */}
        <section className="order-1 flex w-full min-w-0 flex-1 flex-col bg-[#FEFDFD] px-0 py-0 sm:bg-[#FAFAF8] sm:px-8 sm:py-6 lg:order-2 lg:basis-[540px] lg:px-[32px] lg:py-4 xl:py-5">
          {/* Top right tagline (desktop/tablet) */}
          <div className="mb-4 hidden min-w-0 justify-center sm:flex lg:mb-2 lg:justify-end">
            <p className="whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-[2px] text-[#5F6678] sm:text-[11.5px] sm:tracking-[3px] xl:text-[12.5px]">
              <span>TRUST</span>
              <span className="mx-2 text-[#7F8BA3] sm:mx-3">|</span>
              <span>CARE</span>
              <span className="mx-2 text-[#7F8BA3] sm:mx-3">|</span>
              <span className="border-b-2 border-[#BA8835] pb-1 text-[#0C1B42]">
                TOGETHER
              </span>
            </p>
          </div>

          {/* Centred Card */}
          <div className="flex w-full min-w-0 flex-1 items-center justify-center sm:py-1 lg:py-2">
            <form
              onSubmit={handleSubmit}
              noValidate
              className="flex w-full min-w-0 max-w-[500px] flex-col gap-4 overflow-hidden bg-[#FEFDFD] px-5 pt-8 pb-8 sm:gap-3.5 sm:rounded-[10px] sm:border sm:border-[#EEF0F3] sm:bg-white sm:px-9 sm:py-6 sm:shadow-[0_16px_40px_rgba(12,27,66,0.07)] xl:max-w-[520px] xl:gap-4 xl:px-[44px] xl:py-[32px]"
            >
              {/* Centered AVM Labs logo (mobile & tablet, matching reference) */}
              <div className="flex justify-center pt-2 pb-1 lg:hidden">
                <img
                  src="/vsoft-logo.png"
                  alt="AVM Labs — Wellness Laboratory"
                  style={{ width: 132, maxWidth: "100%", height: "auto" }}
                  className="block object-contain"
                />
              </div>

              {/* Heading */}
              <div className="text-center">
                <h2 className="text-[30px] font-bold leading-tight tracking-[-0.5px] text-[#0C1B42] sm:text-[28px] xl:text-[34px]">
                  Welcome Back!
                </h2>
                <p className="mt-1.5 text-[15px] text-[#4F5870] sm:mt-1 xl:text-[16px]">
                  Sign in to AVMLabs VMart
                </p>
              </div>

              {/* Segmented Role Control */}
              <div className="flex flex-col gap-1.5">
                <div
                  role="group"
                  aria-label="Select login role"
                  className="grid grid-cols-3 gap-1 rounded-[8px] bg-[#F1F2F6] p-[4px]"
                >
                  {ROLE_ORDER.map((item) => {
                    const selected = role === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => selectRole(item.key)}
                        className={`flex h-[40px] w-full min-w-0 items-center justify-center gap-1 rounded-[6px] px-1 text-[12px] font-semibold transition cursor-pointer sm:gap-2 sm:px-2 sm:text-[13.5px] xl:h-[44px] xl:text-[14px] ${FOCUS_RING} ${
                          selected
                            ? "bg-[#352999] text-white shadow-xs"
                            : "bg-transparent text-[#0C1B42] hover:bg-white/70"
                        }`}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-center text-[12.5px] text-[#5F6678] xl:text-[13px]">
                  {activeRole.helper}
                </p>
              </div>

              {/* User ID Input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="vmart-user-id"
                  className="text-[13.5px] font-semibold text-[#0C1B42]"
                >
                  User ID
                </label>
                <div className="relative flex w-full min-w-0 items-center">
                  <User
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 h-[18px] w-[18px] text-[#6B7287]"
                  />
                  <input
                    id="vmart-user-id"
                    type="text"
                    autoComplete="username"
                    value={userId}
                    onChange={(e) => {
                      setUserId(e.target.value);
                      setErrorMsg("");
                      setOtpSent(false);
                      setOtpCode("");
                    }}
                    placeholder="Enter your User ID"
                    className={`h-[44px] w-full min-w-0 rounded-[8px] border border-[#7F8BA3] bg-white pl-10 pr-4 text-[14.5px] text-[#0C1B42] placeholder:text-[#6B7287] transition xl:h-[50px] xl:text-[15px] ${FOCUS_RING}`}
                  />
                </div>
              </div>

              {/* Password or SMS OTP Input */}
              {otpMode ? (
                otpSent && (
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="vmart-otp-code"
                      className="text-[13.5px] font-semibold text-[#0C1B42]"
                    >
                      6-digit SMS OTP
                    </label>
                    <input
                      id="vmart-otp-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => {
                        setOtpCode(e.target.value.replace(/\D/g, ""));
                        setErrorMsg("");
                      }}
                      placeholder="Enter 6-digit OTP"
                      className={`h-[44px] w-full rounded-[8px] border border-[#7F8BA3] bg-white px-4 text-[16px] font-semibold tracking-[0.25em] text-[#0C1B42] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#6B7287] transition xl:h-[50px] ${FOCUS_RING}`}
                    />
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="vmart-password"
                    className="text-[13.5px] font-semibold text-[#0C1B42]"
                  >
                    Password
                  </label>
                  <div className="relative flex w-full min-w-0 items-center">
                    <Lock
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 h-[18px] w-[18px] text-[#6B7287]"
                    />
                    <input
                      id="vmart-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setErrorMsg("");
                      }}
                      placeholder="Enter your password"
                      className={`h-[44px] w-full min-w-0 rounded-[8px] border border-[#7F8BA3] bg-white pl-10 pr-11 text-[14.5px] text-[#0C1B42] placeholder:text-[#6B7287] transition xl:h-[50px] xl:text-[15px] ${FOCUS_RING}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className={`absolute right-1.5 grid h-9 w-9 place-items-center rounded-[6px] text-[#5F6678] hover:bg-[#F1F2F6] hover:text-[#0C1B42] cursor-pointer ${FOCUS_RING}`}
                    >
                      {showPassword ? (
                        <EyeOff className="h-[18px] w-[18px]" />
                      ) : (
                        <Eye className="h-[18px] w-[18px]" />
                      )}
                    </button>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      className={`rounded text-[12.5px] font-medium text-[#352999] underline underline-offset-2 hover:text-[#BA8835] cursor-pointer ${FOCUS_RING}`}
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>
              )}

              {/* Inline feedback messages */}
              {infoMsg && (
                <p
                  role="status"
                  className="rounded-[8px] border border-[#352999]/20 bg-[#F1F2F6] px-3 py-2 text-[12.5px] font-medium text-[#0C1B42]"
                >
                  {infoMsg}
                </p>
              )}

              {errorMsg && (
                <p
                  role="alert"
                  className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-medium text-[#b3202c]"
                >
                  {errorMsg}
                </p>
              )}

              {/* Primary Submit Button */}
              <button
                type="submit"
                disabled={loading}
                className={`flex h-[48px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#352999] px-5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#2B217D] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer xl:h-[54px] xl:text-[16px] ${FOCUS_RING}`}
              >
                <span>
                  {loading
                    ? otpMode
                      ? otpSent
                        ? "Verifying..."
                        : "Sending OTP..."
                      : "Signing in..."
                    : otpMode
                      ? otpSent
                        ? `Verify OTP & sign in as ${activeRole.label}`
                        : "Send SMS OTP"
                      : `Sign in as ${activeRole.label}`}
                </span>
                {!loading && <ArrowRight className="h-[18px] w-[18px]" />}
              </button>

              {/* Outline SMS OTP Toggle Button */}
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setOtpMode((v) => !v);
                  setOtpSent(false);
                  setOtpCode("");
                  setErrorMsg("");
                  setInfoMsg("");
                }}
                className={`flex h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-[#352999] bg-white px-4 text-[14.5px] font-semibold text-[#0C1B42] transition hover:bg-[#F1F2F6] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer xl:h-[48px] xl:text-[15px] ${FOCUS_RING}`}
              >
                <Smartphone className="h-[17px] w-[17px]" />
                <span>
                  {otpMode
                    ? "Sign in with password instead"
                    : "Sign in with SMS OTP"}
                </span>
              </button>

              {/* Need access */}
              <p className="text-center text-[13px] text-[#5F6678] xl:text-[14px]">
                Need access?{" "}
                <button
                  type="button"
                  onClick={() => handleInfoLink("Account access")}
                  className={`rounded font-semibold text-[#352999] underline underline-offset-2 hover:text-[#BA8835] cursor-pointer ${FOCUS_RING}`}
                >
                  Contact AVMLabs
                </button>
              </p>
            </form>
          </div>
        </section>
      </div>

      {/* Full-width Footer */}
      <footer className="border-t border-[#E5E7EC] bg-[#FEFDFD] px-5 py-2.5 sm:px-10 lg:px-[48px] xl:px-[56px] xl:py-3.5">
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1.5 text-[13px] text-[#5F6678] lg:justify-start xl:text-[14px]">
          <span>© 2026 AVMLabs</span>
          <button
            type="button"
            onClick={() => handleInfoLink("Privacy Policy")}
            className={`rounded hover:text-[#0C1B42] hover:underline cursor-pointer ${FOCUS_RING}`}
          >
            Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => handleInfoLink("Terms of Service")}
            className={`rounded hover:text-[#0C1B42] hover:underline cursor-pointer ${FOCUS_RING}`}
          >
            Terms of Service
          </button>
        </div>
      </footer>
    </div>
  );
}
