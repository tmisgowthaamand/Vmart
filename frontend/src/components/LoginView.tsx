"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  GENERIC_AUTH_ERROR,
  PASSWORD_MIN_LENGTH,
  PASSWORD_POLICY_HINT,
  checkPasswordLocally,
} from "@/lib/api";
import { OTP_RESEND_COOLDOWN_SECONDS, VSOFT_LOGO_URL } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import { UserRole } from "@/types/vmart";
import {
  Activity,
  ArrowLeft,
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

type Step = "login" | "otp" | "forgot" | "reset";
/** Sign-in method when the API's loginMode is PasswordOrOtp. */
type Method = "password" | "otp";

const METHOD_ORDER: { key: Method; label: string; helper: string; icon: React.ReactNode }[] = [
  {
    key: "password",
    label: "Password",
    helper: "Sign in with your User ID and password",
    icon: <Lock className="h-[16px] w-[16px] shrink-0" />,
  },
  {
    key: "otp",
    label: "OTP",
    helper: "Get a one-time code by SMS on your registered mobile number",
    icon: <Smartphone className="h-[16px] w-[16px] shrink-0" />,
  },
];

const INPUT_CLASS = `h-[42px] w-full min-w-0 rounded-[8px] border border-[#7F8BA3] bg-white pl-10 pr-4 text-[14px] text-[#0C1B42] placeholder:text-[#6B7287] transition xl:h-[44px] ${FOCUS_RING}`;
const OTP_CLASS = `h-[42px] w-full rounded-[8px] border border-[#7F8BA3] bg-white px-4 text-[16px] font-semibold tracking-[0.25em] text-[#0C1B42] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#6B7287] transition xl:h-[44px] ${FOCUS_RING}`;
const LINK_CLASS = `rounded text-[12.5px] font-medium text-[#1E3A6D] underline underline-offset-2 hover:text-[#BA8835] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline ${FOCUS_RING}`;

function useCountdown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return [left, setLeft] as const;
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  show,
  onToggle,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  show: boolean;
  onToggle: () => void;
  placeholder: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] font-semibold text-[#0C1B42]">
        {label}
      </label>
      <div className="relative flex w-full min-w-0 items-center">
        <Lock aria-hidden="true" className="pointer-events-none absolute left-3.5 h-[17px] w-[17px] text-[#6B7287]" />
        <input
          id={id}
          type={show ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          maxLength={128}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`${INPUT_CLASS} pr-11`}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={show ? "Hide password" : "Show password"}
          className={`absolute right-1.5 grid h-9 w-9 place-items-center rounded-[6px] text-[#5F6678] hover:bg-[#F1F2F6] hover:text-[#0C1B42] cursor-pointer ${FOCUS_RING}`}
        >
          {show ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
        </button>
      </div>
    </div>
  );
}

export function LoginView() {
  const { settings, startLogin, requestLoginOtp, verifyLoginOtp, resendOtp, requestPasswordReset, resetPassword } =
    useVMart();

  const [role, setRole] = useState<UserRole>("admin");
  const [step, setStep] = useState<Step>("login");
  const [methodChoice, setMethodChoice] = useState<Method>("password");
  // Password and OTP are separate methods only in PasswordOrOtp mode; otherwise the two-step flow (password, then OTP).
  const separateMethods = settings.loginMode === "PasswordOrOtp";
  const method: Method = separateMethods ? methodChoice : "password";
  // Blocks a new OTP request within 30 s of the last one (the API would answer with a ticket that cannot work).
  const [requestCooldown, setRequestCooldown] = useCountdown();
  const methodRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // MFA / reset ticket (memory only, never stored)
  const [ticket, setTicket] = useState("");
  const [ticketExpiresAt, setTicketExpiresAt] = useState(0);
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [cooldown, setCooldown] = useCountdown();

  // Reset password
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  const activeRole = ROLE_ORDER.find((r) => r.key === role) || ROLE_ORDER[0];

  const resetTicket = () => {
    setTicket("");
    setTicketExpiresAt(0);
    setOtpSentTo(null);
    setOtpCode("");
    setCooldown(0);
  };

  const goToLogin = (info = "") => {
    resetTicket();
    setPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setErrorMsg("");
    setInfoMsg(info);
    setStep("login");
  };

  const selectRole = (nextRole: UserRole) => {
    if (step === "otp" || step === "reset") return; // the ticket is bound to the chosen role
    setRole(nextRole);
    setErrorMsg("");
    setInfoMsg("");
  };

  const selectMethod = (next: Method) => {
    if (step !== "login") return;
    setMethodChoice(next);
    setPassword("");
    setErrorMsg("");
    setInfoMsg("");
  };

  /** Radio-group keyboard support: arrows / Home / End move and select. */
  const handleMethodKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = METHOD_ORDER.length - 1;
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = index === last ? 0 : index + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = index === 0 ? last : index - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next < 0) return;
    e.preventDefault();
    selectMethod(METHOD_ORDER[next].key);
    methodRefs.current[next]?.focus();
  };

  const expiredMessage = () =>
    method === "otp" ? "The code has expired. Please request a new one." : "The code has expired. Please sign in again.";

  const ticketExpired = () => ticketExpiresAt > 0 && Date.now() > ticketExpiresAt;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const trimmedId = userId.trim();
    setErrorMsg("");

    if (step === "login" && method === "otp") {
      if (!trimmedId) return setErrorMsg("Please enter your User ID.");
      if (requestCooldown > 0) return setErrorMsg(`Please wait ${requestCooldown}s before requesting a new code.`);
      setLoading(true);
      setInfoMsg("");
      const res = await requestLoginOtp(trimmedId, role);
      setLoading(false);
      if (!res.ok || !res.data) return setErrorMsg(res.error || "Could not send the code. Please try again.");
      setTicket(res.data.mfaTicket);
      setTicketExpiresAt(new Date(res.data.expiresAtUtc).getTime() || Date.now() + 5 * 60 * 1000);
      setOtpSentTo(res.data.otpSentTo);
      setOtpCode("");
      setCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setRequestCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setInfoMsg(res.data.message);
      setStep("otp");
      return;
    }

    if (step === "login") {
      if (!trimmedId) return setErrorMsg("Please enter your User ID.");
      if (!password) return setErrorMsg("Please enter your password.");
      setLoading(true);
      setInfoMsg("");
      const res = await startLogin(trimmedId, password, role);
      setLoading(false);
      if (!res.ok || !res.data) return setErrorMsg(res.error || GENERIC_AUTH_ERROR);
      if (res.data.signedIn) return; // PasswordOrOtp: the session is open and the portal replaces this view
      const challenge = res.data.challenge;
      setTicket(challenge.mfaTicket);
      setTicketExpiresAt(new Date(challenge.expiresAtUtc).getTime() || Date.now() + 5 * 60 * 1000);
      setOtpSentTo(challenge.otpSentTo);
      setOtpCode("");
      setPassword("");
      setCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setStep("otp");
      return;
    }

    if (step === "otp") {
      if (ticketExpired()) return goToLogin(expiredMessage());
      if (otpCode.trim().length !== 6) return setErrorMsg("Please enter the 6-digit code.");
      setLoading(true);
      const res = await verifyLoginOtp(ticket, otpCode.trim(), role);
      setLoading(false);
      if (!res.ok) {
        setOtpCode("");
        setErrorMsg(res.error || GENERIC_AUTH_ERROR);
      }
      return;
    }

    if (step === "forgot") {
      if (!trimmedId) return setErrorMsg("Please enter your User ID.");
      setLoading(true);
      setInfoMsg("");
      const res = await requestPasswordReset(trimmedId, role);
      setLoading(false);
      if (!res.ok || !res.data) return setErrorMsg(res.error || "Could not start the password reset.");
      setTicket(res.data.resetTicket);
      setTicketExpiresAt(new Date(res.data.expiresAtUtc).getTime() || Date.now() + 5 * 60 * 1000);
      setOtpSentTo(null);
      setOtpCode("");
      setNewPassword("");
      setConfirmPassword("");
      setCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setInfoMsg(res.data.message);
      setStep("reset");
      return;
    }

    // step === "reset"
    if (ticketExpired()) {
      resetTicket();
      setStep("forgot");
      return setErrorMsg("The code has expired. Please request a new one.");
    }
    if (otpCode.trim().length !== 6) return setErrorMsg("Please enter the 6-digit code.");
    const policyError = checkPasswordLocally(newPassword, trimmedId);
    if (policyError) return setErrorMsg(policyError);
    if (newPassword !== confirmPassword) return setErrorMsg("The two passwords do not match.");
    setLoading(true);
    const res = await resetPassword(ticket, otpCode.trim(), newPassword);
    setLoading(false);
    if (!res.ok) return setErrorMsg(res.error || GENERIC_AUTH_ERROR);
    goToLogin(res.data?.message || "Password updated. Please sign in.");
  };

  const handleResend = async () => {
    if (loading || cooldown > 0 || !ticket) return;
    if (ticketExpired()) {
      if (step === "otp") goToLogin(expiredMessage());
      else {
        resetTicket();
        setStep("forgot");
        setErrorMsg("The code has expired. Please request a new one.");
      }
      return;
    }
    setLoading(true);
    setErrorMsg("");
    const res = await resendOtp(ticket);
    setLoading(false);
    setCooldown(OTP_RESEND_COOLDOWN_SECONDS);
    setRequestCooldown(OTP_RESEND_COOLDOWN_SECONDS);
    if (!res.ok) setErrorMsg(res.error || "Could not resend the code.");
    else setInfoMsg(res.data?.message || "If the request is valid, a new code has been sent.");
  };

  const handleForgotPassword = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    resetTicket();
    setPassword("");
    setErrorMsg("");
    setInfoMsg("Enter your User ID. We will send a code to your registered mobile number.");
    setStep("forgot");
  };

  const handleInfoLink = (label: string) => {
    setErrorMsg("");
    setInfoMsg(`${label} is managed by AVMLabs support.`);
  };

  const submitLabel = loading
    ? step === "login"
      ? method === "otp"
        ? "Sending code..."
        : "Checking..."
      : step === "otp"
      ? "Verifying..."
      : step === "forgot"
      ? "Sending code..."
      : "Updating password..."
    : step === "login"
    ? method === "otp"
      ? requestCooldown > 0
        ? `Send OTP (wait ${requestCooldown}s)`
        : "Send OTP"
      : separateMethods
      ? `Sign in as ${activeRole.label}`
      : `Continue as ${activeRole.label}`
    : step === "otp"
    ? `Verify and sign in as ${activeRole.label}`
    : step === "forgot"
    ? "Send reset code"
    : "Set new password";

  const heading =
    step === "forgot" || step === "reset" ? "Reset password" : step === "otp" ? "Verify it's you" : "Welcome Back!";
  const subheading =
    step === "otp"
      ? otpSentTo
        ? `We sent a 6-digit code to ${otpSentTo}`
        : method === "otp"
        ? "Enter the 6-digit code sent to your registered mobile number"
        : "We sent a 6-digit code to your registered mobile number"
      : step === "forgot"
      ? "Get a code on your registered mobile number"
      : step === "reset"
      ? "Enter the code and choose a new password"
      : "Sign in to AVMLabs VMart";

  const showUserId = step === "login" || step === "forgot";
  const showCode = step === "otp" || step === "reset";

  return (
    <div
      style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }}
      className="flex min-h-[100dvh] w-full max-w-full flex-col overflow-x-clip bg-[#FAFAF8] text-[#0C1B42] lg:min-h-[100dvh] [@media(min-width:1024px)_and_(min-height:580px)]:h-[100dvh] [@media(min-width:1024px)_and_(min-height:580px)]:overflow-hidden"
    >
      {/* Main 2-column area (wraps with Login Card first below 1024px) */}
      <div className="flex w-full min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        {/* LEFT COLUMN: Brand, headline, subtitle, 10 informational tiles */}
        <section className="order-2 flex w-full min-w-0 flex-1 flex-col justify-center border-t border-[#EEF0F3] bg-[#FEFDFD] px-5 py-8 sm:px-10 lg:order-1 lg:basis-[600px] lg:border-t-0 lg:px-[44px] lg:py-3 xl:px-[56px] xl:py-4">
          <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5 lg:mx-0 lg:gap-3 xl:gap-3.5">
            <div className="hidden lg:block lg:mb-4 xl:mb-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={VSOFT_LOGO_URL}
                alt="AVM Labs — Wellness Laboratory"
                className="h-auto w-[152px] object-contain xl:w-[168px]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span aria-hidden="true" className="block h-[3px] w-[50px] bg-[#BA8835]" />
              <p className="text-[11px] font-semibold uppercase tracking-[3px] text-[#5F6678] xl:text-[12px]">
                Healthier People, Brighter Tomorrows.
              </p>
            </div>

            <h1 className="text-[32px] font-bold leading-[1.1] tracking-[-1px] text-[#0C1B42] sm:text-[38px] lg:text-[36px] xl:text-[40px]">
              VMart, the <span className="text-[#BA8835]">one-stop</span>
              <br />
              store for labs
            </h1>

            <p className="max-w-[540px] text-[14.5px] leading-[1.5] text-[#4F5870] xl:text-[15.5px]">
              Order every material your lab needs, and send the tests you do not run to an accredited outlab.
            </p>

            <div aria-label="Diagnostic product categories" className="grid max-w-[620px] grid-cols-2 gap-[10px] sm:grid-cols-5">
              {INFO_TILES.map((tile) => (
                <div
                  key={tile.label}
                  className="flex min-h-[78px] flex-col items-center justify-center gap-1.5 rounded-[8px] border border-[#E8EAF0] bg-white px-2 py-2 text-center lg:min-h-[74px] xl:min-h-[82px]"
                >
                  <span aria-hidden="true" className={tile.tone === "navy" ? "text-[#1E3A6D]" : "text-[#BA8835]"}>
                    {tile.icon}
                  </span>
                  <span className="text-[11px] font-medium leading-[1.25] text-[#0C1B42] xl:text-[11.5px]">{tile.label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Trust bar + centred Login Card */}
        <section className="order-1 flex w-full min-h-0 min-w-0 flex-1 flex-col bg-[#FEFDFD] px-0 py-0 sm:bg-[#FAFAF8] sm:px-8 sm:py-5 lg:order-2 lg:basis-[540px] lg:px-[32px] lg:py-2.5">
          <div className="mb-3 hidden min-w-0 justify-center sm:flex lg:mb-1 lg:justify-end">
            <p className="whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-[2px] text-[#5F6678] sm:text-[11px] sm:tracking-[3px] xl:text-[12px]">
              <span>TRUST</span>
              <span className="mx-2 text-[#7F8BA3] sm:mx-3">|</span>
              <span>CARE</span>
              <span className="mx-2 text-[#7F8BA3] sm:mx-3">|</span>
              <span className="border-b-2 border-[#BA8835] pb-0.5 text-[#0C1B42]">TOGETHER</span>
            </p>
          </div>

          <div className="flex w-full min-h-0 min-w-0 flex-1 items-center justify-center sm:py-1">
            <form
              onSubmit={handleSubmit}
              noValidate
              className="flex w-full min-w-0 max-w-[490px] flex-col gap-3.5 overflow-hidden bg-[#FEFDFD] px-5 pt-8 pb-8 sm:gap-2.5 sm:rounded-[10px] sm:border sm:border-[#EEF0F3] sm:bg-white sm:px-8 sm:py-5 sm:shadow-[0_16px_40px_rgba(12,27,66,0.07)] xl:max-w-[500px] xl:gap-3 xl:px-10 xl:py-5"
            >
              <div className="flex justify-center pt-2 pb-1 lg:hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={VSOFT_LOGO_URL}
                  alt="AVM Labs — Wellness Laboratory"
                  style={{ width: 152, maxWidth: "100%", height: "auto" }}
                  className="block object-contain"
                />
              </div>

              <div className="text-center">
                <h2 className="text-[28px] font-bold leading-tight tracking-[-0.5px] text-[#0C1B42] sm:text-[26px] xl:text-[30px]">
                  {heading}
                </h2>
                <p className="mt-1 text-[14.5px] text-[#4F5870] sm:mt-0.5 xl:text-[15px]">{subheading}</p>
              </div>

              {/* Segmented Role Control */}
              <div className="flex flex-col gap-1">
                <div role="group" aria-label="Select login role" className="grid grid-cols-3 gap-1 rounded-[8px] bg-[#F1F2F6] p-[4px]">
                  {ROLE_ORDER.map((item) => {
                    const selected = role === item.key;
                    const locked = showCode && !selected;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-pressed={selected}
                        disabled={locked}
                        onClick={() => selectRole(item.key)}
                        className={`flex h-[38px] w-full min-w-0 items-center justify-center gap-1 rounded-[6px] px-1 text-[12px] font-semibold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2 sm:px-2 sm:text-[13px] xl:h-[40px] xl:text-[13.5px] ${FOCUS_RING} ${
                          selected ? "bg-[#1E3A6D] text-white shadow-xs" : "bg-transparent text-[#0C1B42] hover:bg-white/70"
                        }`}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-center text-[12px] text-[#5F6678] xl:text-[12.5px]">{activeRole.helper}</p>
              </div>

              {/* Sign-in method (PasswordOrOtp mode only) */}
              {separateMethods && step === "login" && (
                <div className="flex flex-col gap-1">
                  <span id="vmart-method-label" className="text-[13px] font-semibold text-[#0C1B42]">
                    Sign in with
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="vmart-method-label"
                    className="grid grid-cols-2 gap-1 rounded-[8px] bg-[#F1F2F6] p-[4px]"
                  >
                    {METHOD_ORDER.map((item, index) => {
                      const selected = method === item.key;
                      return (
                        <button
                          key={item.key}
                          ref={(el) => {
                            methodRefs.current[index] = el;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          tabIndex={selected ? 0 : -1}
                          onClick={() => selectMethod(item.key)}
                          onKeyDown={(e) => handleMethodKeyDown(e, index)}
                          className={`flex h-[38px] w-full min-w-0 items-center justify-center gap-1 rounded-[6px] px-1 text-[12px] font-semibold transition cursor-pointer sm:gap-2 sm:px-2 sm:text-[13px] xl:h-[40px] xl:text-[13.5px] ${FOCUS_RING} ${
                            selected ? "bg-[#1E3A6D] text-white shadow-xs" : "bg-transparent text-[#0C1B42] hover:bg-white/70"
                          }`}
                        >
                          {item.icon}
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-center text-[12px] text-[#5F6678] xl:text-[12.5px]">
                    {METHOD_ORDER.find((m) => m.key === method)?.helper}
                  </p>
                </div>
              )}

              {showUserId && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="vmart-user-id" className="text-[13px] font-semibold text-[#0C1B42]">
                    User ID
                  </label>
                  <div className="relative flex w-full min-w-0 items-center">
                    <User aria-hidden="true" className="pointer-events-none absolute left-3.5 h-[17px] w-[17px] text-[#6B7287]" />
                    <input
                      id="vmart-user-id"
                      type="text"
                      autoComplete="username"
                      value={userId}
                      maxLength={100}
                      onChange={(e) => {
                        setUserId(e.target.value);
                        setErrorMsg("");
                      }}
                      placeholder="Enter your User ID"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
              )}

              {step === "login" && method === "password" && (
                <div className="flex flex-col gap-1">
                  <PasswordField
                    id="vmart-password"
                    label="Password"
                    value={password}
                    onChange={(v) => {
                      setPassword(v);
                      setErrorMsg("");
                    }}
                    autoComplete="current-password"
                    show={showPassword}
                    onToggle={() => setShowPassword((v) => !v)}
                    placeholder="Enter your password"
                  />
                  <div className="flex justify-end">
                    <button type="button" onClick={handleForgotPassword} className={LINK_CLASS}>
                      Forgot password?
                    </button>
                  </div>
                </div>
              )}

              {showCode && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="vmart-otp-code" className="text-[13px] font-semibold text-[#0C1B42]">
                    6-digit SMS code
                  </label>
                  <div className="relative flex w-full min-w-0 items-center">
                    <input
                      id="vmart-otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => {
                        setOtpCode(e.target.value.replace(/\D/g, ""));
                        setErrorMsg("");
                      }}
                      placeholder="Enter 6-digit code"
                      className={OTP_CLASS}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[12px] text-[#5F6678]">
                      <Smartphone aria-hidden="true" className="h-[14px] w-[14px]" />
                      {ticketExpiresAt
                        ? `Code valid until ${new Date(ticketExpiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
                        : "Code valid for 5 minutes"}
                    </span>
                    <button type="button" onClick={handleResend} disabled={loading || cooldown > 0} className={LINK_CLASS}>
                      {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
                    </button>
                  </div>
                </div>
              )}

              {step === "reset" && (
                <>
                  <PasswordField
                    id="vmart-new-password"
                    label="New password"
                    value={newPassword}
                    onChange={(v) => {
                      setNewPassword(v);
                      setErrorMsg("");
                    }}
                    autoComplete="new-password"
                    show={showPassword}
                    onToggle={() => setShowPassword((v) => !v)}
                    placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                  />
                  <PasswordField
                    id="vmart-confirm-password"
                    label="Confirm new password"
                    value={confirmPassword}
                    onChange={(v) => {
                      setConfirmPassword(v);
                      setErrorMsg("");
                    }}
                    autoComplete="new-password"
                    show={showPassword}
                    onToggle={() => setShowPassword((v) => !v)}
                    placeholder="Type the new password again"
                  />
                  <p className="text-[12px] text-[#5F6678]">{PASSWORD_POLICY_HINT}</p>
                </>
              )}

              {infoMsg && (
                <p role="status" className="rounded-[8px] border border-[#1E3A6D]/20 bg-[#F1F2F6] px-3 py-2 text-[12.5px] font-medium text-[#0C1B42]">
                  {infoMsg}
                </p>
              )}

              {errorMsg && (
                <p role="alert" className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-medium text-[#b3202c]">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || (step === "login" && method === "otp" && requestCooldown > 0)}
                className={`flex h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#1E3A6D] px-5 text-[14.5px] font-semibold text-white shadow-sm transition hover:bg-[#162C54] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer xl:h-[48px] xl:text-[15px] ${FOCUS_RING}`}
              >
                <span>{submitLabel}</span>
                {!loading && <ArrowRight className="h-[17px] w-[17px]" />}
              </button>

              {step !== "login" && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => goToLogin()}
                  className={`flex h-[40px] w-full items-center justify-center gap-2 rounded-[8px] border border-[#1E3A6D] bg-white px-4 text-[14px] font-semibold text-[#0C1B42] transition hover:bg-[#F1F2F6] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer xl:h-[42px] xl:text-[14.5px] ${FOCUS_RING}`}
                >
                  <ArrowLeft className="h-[16px] w-[16px]" />
                  <span>{step === "otp" && method === "otp" ? "Back / change User ID" : "Back to sign in"}</span>
                </button>
              )}

              <p className="text-center text-[12.5px] text-[#5F6678] xl:text-[13px]">
                Need access?{" "}
                <button
                  type="button"
                  onClick={() => handleInfoLink("Account access")}
                  className={`rounded font-semibold text-[#1E3A6D] underline underline-offset-2 hover:text-[#BA8835] cursor-pointer ${FOCUS_RING}`}
                >
                  Contact AVMLabs
                </button>
              </p>
            </form>
          </div>
        </section>
      </div>

      <footer className="shrink-0 border-t border-[#E5E7EC] bg-[#FEFDFD] px-5 py-2 sm:px-10 lg:px-[44px] xl:px-[56px] xl:py-2.5">
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-[12.5px] text-[#5F6678] lg:justify-start xl:text-[13px]">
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
