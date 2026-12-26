"use client";

import React from "react";
import { NAV_ITEMS, ROLES_META } from "@/lib/constants";
import { useVMart } from "@/lib/store";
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

  const navList = NAV_ITEMS[user.role];

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[#faf9f5]/95 backdrop-blur-md">
      <div className="mx-auto max-w-[1280px] px-[max(16px,2.5vw)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
          <div className="flex items-center gap-3">
            <BrandLogo />
            <b
              className="text-[23px] font-semibold tracking-tight text-[var(--main)]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              VMart
            </b>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <div className="text-right leading-tight">
              <b className="block text-sm font-semibold text-[var(--ink)]">{whoText}</b>
              <span className="inline-block rounded-full bg-[var(--tint)] px-2 py-0.5 text-[11px] font-medium text-[var(--main)]">
                {ROLES_META[user.role].title} login
              </span>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="h-9 rounded-lg border border-[var(--line)] bg-white px-3.5 text-xs font-medium text-[var(--ink)] transition hover:border-[var(--main)] hover:bg-[var(--tint)] hover:text-[var(--main)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>

        <nav aria-label="Main" className="-mb-px flex gap-1 overflow-x-auto">
          {navList.map((item) => {
            const isCurrent = activeTab === item.id;
            const badge =
              item.id === "cart" && cartCount > 0 ? ` (${cartCount})` : "";
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isCurrent ? "page" : undefined}
                className={`h-10 shrink-0 border-b-2 px-3 text-[13.5px] transition cursor-pointer ${
                  isCurrent
                    ? "border-[var(--sun)] font-semibold text-[var(--ink)]"
                    : "border-transparent font-medium text-[var(--soft)] hover:text-[var(--ink)]"
                }`}
              >
                {item.label}
                {badge}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
