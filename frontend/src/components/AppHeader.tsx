"use client";

import React from "react";
import { NAV_ITEMS, ROLES_META } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import { LogOut } from "lucide-react";
import { BrandLogo } from "./SharedUI";

export function AppHeader() {
  const { user, activeTab, setActiveTab, signOut, getLab, getOutlab, cart } =
    useVMart();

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
    <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-white/95 pt-[env(safe-area-inset-top)] shadow-[0_1px_8px_rgba(15,23,42,0.04)] backdrop-blur-md">
      <div className="mx-auto max-w-[1320px] px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 py-2.5">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <BrandLogo className="shrink-0" />
            <div className="hidden min-[380px]:flex items-center gap-1.5 border-l border-[var(--line)] pl-2.5 sm:pl-3">
              <b className="text-[18px] sm:text-[20px] font-bold tracking-tight text-[var(--ink)]">
                VMart
              </b>
              <span className="hidden sm:inline-block rounded-md bg-[var(--tint)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--main)]">
                B2B
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div className="hidden md:flex items-center gap-2.5">
              <div className="text-right leading-tight">
                <b className="block max-w-[200px] truncate text-[13.5px] font-semibold text-[var(--ink)]">
                  {whoText}
                </b>
                <span className="text-[11px] font-medium text-[var(--soft)]">
                  {ROLES_META[user.role].title} Portal
                </span>
              </div>
              <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--main)] text-xs font-bold text-white shadow-sm">
                {initials || "VM"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-white px-2.5 sm:px-3 text-xs font-semibold text-[#334155] transition hover:border-[var(--bad)]/40 hover:bg-red-50 hover:text-[var(--bad)] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden min-[400px]:inline">Sign out</span>
            </button>
          </div>
        </div>

        <nav aria-label="Main" className="no-scrollbar flex gap-1.5 overflow-x-auto pb-2.5 pt-0.5">
          {navList.map((item) => {
            const isCurrent = activeTab === item.id;
            const badge =
              item.id === "cart" && cartCount > 0 ? cartCount : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isCurrent ? "page" : undefined}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-[13px] transition cursor-pointer ${
                  isCurrent
                    ? "bg-[var(--main)] font-semibold text-white shadow-sm"
                    : "font-medium text-[#475569] hover:bg-[#f1f5f9] hover:text-[var(--ink)]"
                }`}
              >
                <span>{item.label}</span>
                {badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-bold leading-none ${
                      isCurrent
                        ? "bg-[var(--sun)] text-[var(--onsun)]"
                        : "bg-[var(--tint)] text-[var(--main)]"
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
