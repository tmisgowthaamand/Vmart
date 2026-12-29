"use client";

import React, { useEffect, useState } from "react";
import { NAV_ITEMS, ROLES_META } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import { LogOut } from "lucide-react";
import { BrandLogo } from "./SharedUI";

export function AppHeader() {
  const { user, activeTab, setActiveTab, signOut, getLab, getOutlab, cart } =
    useVMart();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!user) return null;

  const cartCount = Object.keys(cart).length;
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

  return (
    <header
      className={`sticky top-0 z-30 border-b border-[var(--line)] bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-md transition-shadow duration-200 ${
        scrolled ? "vmart-header-scrolled" : ""
      }`}
    >
      <div className="mx-auto max-w-[1320px] px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <BrandLogo className="shrink-0" />
            <div className="hidden items-center gap-2 border-l border-[var(--line)] pl-3 min-[380px]:flex">
              <b className="font-[var(--font-display)] text-[18px] font-bold tracking-[-0.03em] text-[var(--ink)] sm:text-[21px]">
                VMart
              </b>
              <span className="hidden rounded-md bg-[var(--lavender)] px-1.5 py-0.5 font-[var(--font-display)] text-[10px] font-bold uppercase tracking-wider text-[var(--ink)] sm:inline-block">
                B2B
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div className="hidden items-center gap-2.5 md:flex">
              <div className="text-right leading-tight">
                <b className="block max-w-[200px] truncate text-[13.5px] font-semibold text-[var(--ink)]">
                  {whoText}
                </b>
                <span className="text-[11px] font-medium text-[var(--soft)]">
                  {ROLES_META[user.role].title} Portal
                </span>
              </div>
              <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--ink)] font-[var(--font-display)] text-xs font-bold text-white shadow-sm">
                {initials || "VM"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="vmart-btn-tap inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-white px-3.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--bad)]/50 hover:bg-red-50 hover:text-[var(--bad)] cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden min-[400px]:inline">Sign out</span>
            </button>
          </div>
        </div>

        <nav
          aria-label="Main"
          className="flex flex-wrap gap-1.5 pb-2.5 pt-0.5"
        >
          {navList.map((item) => {
            const isCurrent = activeTab === item.id;
            const badge = item.id === "cart" && cartCount > 0 ? cartCount : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isCurrent ? "page" : undefined}
                className={`vmart-btn-tap inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3.5 text-[13px] whitespace-nowrap cursor-pointer ${
                  isCurrent
                    ? "bg-[var(--ink)] font-semibold text-white shadow-xs"
                    : "font-medium text-[var(--soft)] hover:bg-[var(--lavender-soft)] hover:text-[var(--ink)]"
                }`}
              >
                <span>{item.label}</span>
                {badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-bold leading-none tabular-nums ${
                      isCurrent
                        ? "bg-[var(--lavender)] text-[var(--ink)]"
                        : "bg-[var(--ink)] text-white"
                    }`}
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
  );
}
