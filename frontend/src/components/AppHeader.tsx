"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NAV_ITEMS, ROLES_META } from "@/lib/constants";
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT, checkPasswordLocally } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { useIsClient } from "@/lib/useIsClient";
import {
  Bell,
  Building2,
  KeyRound,
  ClipboardCheck,
  FileText,
  FlaskConical,
  Image as ImageIcon,
  LayoutGrid,
  ListChecks,
  LogOut,
  Menu,
  Microscope,
  Package,
  ShoppingCart,
  X,
} from "lucide-react";
import { BrandLogo, Modal } from "./SharedUI";

const TAB_ICONS: Record<string, React.ReactNode> = {
  overview: <LayoutGrid size={17} strokeWidth={1.8} />,
  materials: <Package size={17} strokeWidth={1.8} />,
  "all-material-orders": <ClipboardCheck size={17} strokeWidth={1.8} />,
  prices: <FlaskConical size={17} strokeWidth={1.8} />,
  "all-test-orders": <ListChecks size={17} strokeWidth={1.8} />,
  labs: <Building2 size={17} strokeWidth={1.8} />,
  outlabs: <Microscope size={17} strokeWidth={1.8} />,
  brand: <ImageIcon size={17} strokeWidth={1.8} />,
  shop: <Package size={17} strokeWidth={1.8} />,
  cart: <ShoppingCart size={17} strokeWidth={1.8} />,
  "material-orders": <ClipboardCheck size={17} strokeWidth={1.8} />,
  tests: <FlaskConical size={17} strokeWidth={1.8} />,
  "test-orders": <ListChecks size={17} strokeWidth={1.8} />,
  payments: <FileText size={17} strokeWidth={1.8} />,
  samples: <ListChecks size={17} strokeWidth={1.8} />,
  "my-tests": <FlaskConical size={17} strokeWidth={1.8} />,
};

export function AppHeader() {
  const { user, activeTab, setActiveTab, signOut, getLab, getOutlab, cart, tests, overview } =
    useVMart();
  const [scrolled, setScrolled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const mounted = useIsClient();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  if (!user) return null;

  const cartCount = Object.keys(cart).length;
  const waitingPriceCount =
    user.role === "admin"
      ? overview
        ? (overview.testsAwaitingPrice?.length || 0) + (overview.testsAwaitingReviewCount || 0)
        : tests.filter((t) => t.p === null || t.p === undefined || t.awaitingReview).length
      : 0;
  const whoText =
    user.role === "admin"
      ? "AVMLabs Admin"
      : user.role === "client"
      ? `${getLab(user.id)?.n || ""}, ${getLab(user.id)?.city || ""}`
      : `${getOutlab(user.id)?.n || ""}, ${getOutlab(user.id)?.city || ""}`;

  const initials = whoText
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");

  const navList = NAV_ITEMS[user.role];

  const handleSelectTab = (tabId: string) => {
    setActiveTab(tabId);
    setDrawerOpen(false);
  };

  const drawerPortal =
    mounted && drawerOpen
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            style={{ fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }}
            className="fixed inset-0 z-50 flex lg:hidden"
          >
            {/* Backdrop */}
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 bg-[#0C1B42]/45 backdrop-blur-[1px] cursor-pointer"
            />

            {/* Slide-in Drawer Panel */}
            <aside
              style={{
                backgroundColor: "#FFFFFF",
                borderRight: "1px solid #E5E7EC",
                width: 296,
                maxWidth: "84vw",
              }}
              className="relative z-10 flex h-full flex-col shadow-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            >
              {/* Drawer Header */}
              <div
                style={{ borderBottom: "1px solid #E5E7EC", padding: "14px 16px" }}
                className="flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5">
                  <BrandLogo className="shrink-0" />
                  <b style={{ color: "#0C1B42", fontSize: 19 }} className="font-bold">
                    VMart
                  </b>
                  <span
                    style={{
                      border: "1px solid #BA8835",
                      backgroundColor: "#FFFFFF",
                      color: "#0C1B42",
                      borderRadius: 6,
                      padding: "2px 7px",
                      fontSize: 10.5,
                      fontWeight: 600,
                    }}
                  >
                    B2B
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close menu"
                  style={{ minWidth: 44, minHeight: 44, color: "#0C1B42" }}
                  className="grid place-items-center rounded-lg hover:bg-[#F1F2F6] cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Navigation Links */}
              <nav aria-label="Mobile menu" className="flex-1 overflow-y-auto p-3">
                <div className="grid gap-1">
                  {navList.map((item) => {
                    const isCurrent = activeTab === item.id;
                    const badge =
                      item.id === "cart" && cartCount > 0
                        ? cartCount
                        : item.id === "prices" && waitingPriceCount > 0
                        ? waitingPriceCount
                        : 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectTab(item.id)}
                        aria-current={isCurrent ? "page" : undefined}
                        style={{
                          minHeight: 48,
                          padding: "0 14px",
                          borderRadius: 10,
                          backgroundColor: isCurrent ? "#1E3A6D" : "transparent",
                          color: isCurrent ? "#FFFFFF" : "#0C1B42",
                          fontWeight: isCurrent ? 600 : 500,
                          fontSize: 14.5,
                        }}
                        className="flex w-full items-center gap-3 text-left transition hover:bg-[#F1F2F6] cursor-pointer"
                      >
                        <span style={{ color: isCurrent ? "#FFFFFF" : "#5F6678" }}>
                          {TAB_ICONS[item.id]}
                        </span>
                        <span className="flex-1 truncate">{item.label}</span>
                        {badge > 0 && (
                          <span
                            style={{
                              backgroundColor: isCurrent ? "#FFFFFF" : "#BA8835",
                              color: isCurrent ? "#1E3A6D" : "#FFFFFF",
                              borderRadius: 999,
                              padding: "2px 8px",
                              fontSize: 11.5,
                              fontWeight: 700,
                            }}
                            className="tabular-nums"
                          >
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </nav>

              {/* Drawer User Footer */}
              <div
                style={{ borderTop: "1px solid #E5E7EC", padding: "14px 16px" }}
                className="grid gap-3"
              >
                <div className="flex items-center gap-3">
                  <span
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 999,
                      backgroundColor: "#1E3A6D",
                      color: "#FFFFFF",
                      fontSize: 13,
                    }}
                    className="grid shrink-0 place-items-center font-bold"
                  >
                    {initials || "VM"}
                  </span>
                  <div className="min-w-0">
                    <b
                      style={{ color: "#0C1B42", fontSize: 14 }}
                      className="block truncate font-semibold"
                    >
                      {whoText}
                    </b>
                    <span style={{ color: "#5F6678", fontSize: 12 }}>
                      {ROLES_META[user.role].title} Portal
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setPwdOpen(true);
                  }}
                  style={{
                    minHeight: 46,
                    border: "1px solid #CBD2DF",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 14,
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 font-semibold hover:bg-[#F7F8FA] cursor-pointer"
                >
                  <KeyRound size={16} />
                  <span>Change password</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    signOut();
                  }}
                  style={{
                    minHeight: 46,
                    border: "1px solid #CBD2DF",
                    borderRadius: 8,
                    color: "#0C1B42",
                    fontSize: 14,
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 font-semibold hover:bg-red-50 hover:text-[#b3202c] hover:border-red-200 cursor-pointer"
                >
                  <LogOut size={16} />
                  <span>Sign out</span>
                </button>
              </div>
            </aside>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <header
        style={{
          backgroundColor: "#FFFFFF",
          borderBottom: "1px solid #E5E7EC",
          fontFamily: "var(--font-geist), var(--font-inter), sans-serif",
        }}
        className={`sticky top-0 z-30 pt-[env(safe-area-inset-top)] transition-shadow duration-200 ${
          scrolled ? "vmart-header-scrolled" : ""
        }`}
      >
        <div
          style={{ maxWidth: 1320, margin: "0 auto" }}
          className="px-3.5 sm:px-6"
        >
          {/* Top brand + actions row */}
          <div className="flex items-center justify-between gap-2 py-2.5 lg:py-3.5">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <BrandLogo className="shrink-0" />
              <div className="flex items-center gap-2">
                <b
                  style={{ color: "#0C1B42", letterSpacing: "-0.025em" }}
                  className="text-[19px] font-bold sm:text-[22px]"
                >
                  VMart
                </b>
                <span
                  style={{
                    border: "1px solid #BA8835",
                    backgroundColor: "#FFFFFF",
                    color: "#0C1B42",
                    borderRadius: 6,
                    padding: "2px 7px",
                    fontSize: 10.5,
                    fontWeight: 600,
                  }}
                  className="inline-flex items-center sm:px-2 sm:text-[11px]"
                >
                  B2B
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              {/* Desktop user info */}
              <div className="hidden items-center gap-3 lg:flex">
                <div className="text-right leading-tight">
                  <b
                    style={{ color: "#0C1B42", fontSize: 14 }}
                    className="block max-w-[210px] truncate font-semibold"
                  >
                    {whoText}
                  </b>
                  <span style={{ color: "#2D374E", fontSize: 13, fontWeight: 500 }}>
                    {ROLES_META[user.role].title} Portal
                  </span>
                </div>
                <span
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 999,
                    backgroundColor: "#1E3A6D",
                    color: "#FFFFFF",
                    fontSize: 13.5,
                  }}
                  className="grid place-items-center font-bold"
                >
                  {initials || "VM"}
                </span>
              </div>

              {user.role === "client" && <NotificationBell />}

              {/* Desktop Change password */}
              <button
                type="button"
                onClick={() => setPwdOpen(true)}
                aria-label="Change password"
                title="Change password"
                style={{
                  border: "1px solid #CBD2DF",
                  backgroundColor: "#FFFFFF",
                  color: "#0C1B42",
                  borderRadius: 8,
                  minHeight: 42,
                  minWidth: 42,
                }}
                className="hidden place-items-center transition hover:bg-[#F7F8FA] lg:grid cursor-pointer"
              >
                <KeyRound size={16} />
              </button>

              {/* Desktop Sign out */}
              <button
                type="button"
                onClick={() => signOut()}
                style={{
                  border: "1px solid #CBD2DF",
                  backgroundColor: "#FFFFFF",
                  color: "#0C1B42",
                  borderRadius: 8,
                  minHeight: 42,
                  padding: "0 16px",
                  fontSize: 14,
                }}
                className="hidden items-center gap-2 font-semibold transition hover:bg-[#F7F8FA] lg:inline-flex cursor-pointer"
              >
                <LogOut size={16} />
                <span>Sign out</span>
              </button>

              {/* Mobile / Fold / Tablet Hamburger Menu Button */}
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={drawerOpen}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  border: "1px solid #E5E7EC",
                  borderRadius: 10,
                  color: "#0C1B42",
                  backgroundColor: "#FFFFFF",
                }}
                className="grid place-items-center transition hover:bg-[#F1F2F6] lg:hidden cursor-pointer"
              >
                <Menu size={22} />
              </button>
            </div>
          </div>

          {/* Desktop horizontal tab bar (>= 1024px) */}
          <nav
            aria-label="Main"
            style={{ gap: "4px 22px" }}
            className="hidden flex-wrap items-center lg:flex"
          >
            {navList.map((item) => {
              const isCurrent = activeTab === item.id;
              const badge =
                item.id === "cart" && cartCount > 0
                  ? cartCount
                  : item.id === "prices" && waitingPriceCount > 0
                  ? waitingPriceCount
                  : 0;
              const isPriceBadge = item.id === "prices" && badge > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isCurrent ? "page" : undefined}
                  style={{
                    color: isCurrent ? "#0C1B42" : "#1E293B",
                    fontWeight: isCurrent ? 700 : 600,
                    fontSize: 14,
                    minHeight: 46,
                    borderBottom: isCurrent
                      ? "3px solid #BA8835"
                      : "3px solid transparent",
                    paddingLeft: 2,
                    paddingRight: 2,
                    marginBottom: -1,
                  }}
                  className="inline-flex items-center gap-2 whitespace-nowrap transition hover:text-[#0C1B42] cursor-pointer"
                >
                  <span style={{ color: isCurrent ? "#1E3A6D" : "#5F6678" }}>
                    {TAB_ICONS[item.id]}
                  </span>
                  <span>{item.label}</span>
                  {badge > 0 && (
                    <span
                      style={{
                        backgroundColor: isPriceBadge ? "#BA8835" : "#1E3A6D",
                        color: "#FFFFFF",
                        borderRadius: 999,
                        padding: "2px 7px",
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                      className="tabular-nums"
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>
      {drawerPortal}
      <ChangePasswordModal open={pwdOpen} onClose={() => setPwdOpen(false)} userCode={user.userCode} />
    </>
  );
}

/** Lab notification bell: unread badge, list, mark read, click -> test orders (BC-08). */
function NotificationBell() {
  const { notifications, unreadCount, loadNotifications, markNotificationRead, markAllNotificationsRead, setActiveTab } =
    useVMart();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void loadNotifications();
  };

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        aria-expanded={open}
        style={{
          minWidth: 44,
          minHeight: 44,
          border: "1px solid #E5E7EC",
          borderRadius: 10,
          color: "#0C1B42",
          backgroundColor: "#FFFFFF",
        }}
        className="relative grid place-items-center transition hover:bg-[#F1F2F6] cursor-pointer"
      >
        <Bell size={19} />
        {unreadCount > 0 && (
          <span
            style={{ backgroundColor: "#BA8835", color: "#FFFFFF", borderRadius: 999, fontSize: 10.5, padding: "1px 6px" }}
            className="absolute -right-1.5 -top-1.5 font-bold tabular-nums"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EC", borderRadius: 12, width: 320 }}
          className="absolute right-0 z-40 mt-2 max-w-[86vw] shadow-xl"
        >
          <div style={{ borderBottom: "1px solid #E5E7EC" }} className="flex items-center justify-between px-4 py-2.5">
            <b style={{ color: "#0C1B42", fontSize: 14 }}>Notifications</b>
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={() => void markAllNotificationsRead()}
              className="text-[12.5px] font-semibold text-[#1E3A6D] underline underline-offset-2 disabled:cursor-default disabled:no-underline disabled:opacity-50 cursor-pointer"
            >
              Mark all read
            </button>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-[#5F6678]">No notifications yet.</p>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    if (!n.readAtUtc) void markNotificationRead(n.id);
                    setOpen(false);
                    setActiveTab("test-orders");
                  }}
                  style={{ borderBottom: "1px solid #F1F2F6" }}
                  className={`block w-full px-4 py-3 text-left hover:bg-[#F7F8FA] cursor-pointer ${n.readAtUtc ? "" : "bg-[#FAF6EE]"}`}
                >
                  <span className="flex items-start gap-2">
                    {!n.readAtUtc && (
                      <span aria-label="Unread" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#BA8835]" />
                    )}
                    <span className="min-w-0">
                      <b className="block text-[13.5px] text-[#0C1B42]">{n.title}</b>
                      <span className="block text-[12.5px] text-[#4F5870]">{n.message}</span>
                      <span className="block text-[11.5px] text-[#5F6678]">
                        {formatDateTime(new Date(n.createdAtUtc).getTime())}
                      </span>
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** POST /auth/password/change; on success the store clears the session and shows the login page. */
function ChangePasswordModal({ open, onClose, userCode }: { open: boolean; onClose: () => void; userCode?: string }) {
  const { changePassword } = useVMart();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
    setError("");
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!current) return setError("Enter your current password.");
    const policy = checkPasswordLocally(next, userCode);
    if (policy) return setError(policy);
    if (next === current) return setError("The new password must be different.");
    if (next !== confirm) return setError("The two new passwords do not match.");
    setBusy(true);
    setError("");
    const res = await changePassword(current, next);
    setBusy(false);
    if (!res.ok) return setError(res.error || "Could not change the password.");
    close();
  };

  const fields = [
    { id: "cp-current", label: "Current password", value: current, set: setCurrent, auto: "current-password" },
    { id: "cp-new", label: "New password", value: next, set: setNext, auto: "new-password" },
    { id: "cp-confirm", label: "Confirm new password", value: confirm, set: setConfirm, auto: "new-password" },
  ];

  return (
    <Modal open={open} onClose={close} title="Change password">
      <form onSubmit={submit} noValidate className="grid gap-3">
        {fields.map((f) => (
          <label key={f.id} htmlFor={f.id} className="grid gap-1 text-sm font-semibold">
            {f.label}
            <input
              id={f.id}
              type={show ? "text" : "password"}
              autoComplete={f.auto}
              maxLength={128}
              value={f.value}
              onChange={(e) => {
                f.set(e.target.value);
                setError("");
              }}
              placeholder={f.id === "cp-new" ? `At least ${PASSWORD_MIN_LENGTH} characters` : ""}
              className="min-h-[42px] rounded-lg border border-[var(--line-strong)] bg-white px-3 text-sm font-normal"
            />
          </label>
        ))}
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Show passwords
        </label>
        <p className="text-xs text-[var(--soft)]">{PASSWORD_POLICY_HINT} You will be signed out after the change.</p>
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-[#b3202c]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={close}
            className="min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 cursor-pointer"
          >
            {busy ? "Changing..." : "Change password"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
