"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { NAV_ITEMS, ROLES_META } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import {
  Building2,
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
import { BrandLogo } from "./SharedUI";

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
  const { user, activeTab, setActiveTab, signOut, getLab, getOutlab, cart, tests } =
    useVMart();
  const [scrolled, setScrolled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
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
      ? tests.filter((t) => t.on && (t.p === null || t.p === undefined)).length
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
    </>
  );
}
