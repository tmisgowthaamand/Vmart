"use client";

// Logo screen (FA-12): the logo is uploaded to the API (PNG/JPG ≤ 1 MB) and
// served to every user from /api/settings/logo. Nothing is kept in the browser.

import React, { useState } from "react";
import { VSOFT_LOGO_URL } from "@/lib/constants";
import { validateLogoFile } from "@/lib/files";
import { useVMart } from "@/lib/store";
import { BrandLogo } from "../SharedUI";
import { FormError, OUTLINE_BTN_CLS } from "./adminUi";

export function BrandScreen() {
  const { logoUrl, uploadLogo, deleteLogo } = useVMart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDefault = !logoUrl || logoUrl === VSOFT_LOGO_URL;

  const onFile = async (input: HTMLInputElement) => {
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    const err = validateLogoFile(f);
    if (err) {
      setError(err);
      return;
    }
    setBusy(true);
    setError(null);
    const res = await uploadLogo(f);
    setBusy(false);
    if (!res.ok) setError(res.error || "The logo could not be uploaded.");
  };

  const onRemove = async () => {
    if (!window.confirm("Remove the uploaded logo and use the default AVMLabs logo for everyone?")) return;
    setBusy(true);
    setError(null);
    const res = await deleteLogo();
    setBusy(false);
    if (!res.ok) setError(res.error || "The logo could not be removed.");
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto", fontFamily: "var(--font-geist), var(--font-inter), sans-serif" }} className="flex flex-col gap-5">
      <div>
        <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.025em", color: "#0C1B42", lineHeight: 1.15 }}>
          Logo and colours
        </h1>
        <div aria-hidden="true" style={{ width: 50, height: 3, backgroundColor: "#BA8835", marginTop: 10, borderRadius: 2 }} />
      </div>

      <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-3.5 rounded-xl border border-[#E5E7EC] bg-white p-5 sm:p-6">
          <h2 className="text-[18px] font-bold tracking-[-0.015em] text-[#0C1B42]">AVMLabs logo</h2>
          <div>
            <BrandLogo />
          </div>
          <label className="grid gap-1.5 text-sm font-semibold text-[#0C1B42]">
            Choose the logo file (PNG or JPG, up to 1 MB)
            <input
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
              disabled={busy}
              onChange={(e) => void onFile(e.currentTarget)}
              className="min-h-[44px] w-full rounded-lg border border-[#7F8BA3] bg-white p-2 text-sm font-normal text-[#0C1B42] file:mr-3 file:rounded-md file:border file:border-[#E5E7EC] file:bg-[#F1F2F6] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[#0C1B42] focus:outline-none focus:ring-2 focus:ring-[#BA8835] disabled:opacity-60"
            />
          </label>
          <FormError msg={error} />
          <div>
            <button type="button" disabled={busy || isDefault} onClick={() => void onRemove()} className={OUTLINE_BTN_CLS}>
              {busy ? "Saving…" : "Remove logo"}
            </button>
          </div>
          <small className="mt-auto text-xs text-[#5F6678]">
            {isDefault ? "Using the default AVMLabs logo." : "Custom logo uploaded. Every portal shows it."}
          </small>
        </div>

        <div className="flex flex-col gap-3.5 rounded-xl border border-[#E5E7EC] bg-white p-5 sm:p-6">
          <h2 className="text-[18px] font-bold tracking-[-0.015em] text-[#0C1B42]">Brand colours</h2>
          <div className="flex items-center gap-3.5">
            {["#352999", "#BA8835"].map((c) => (
              <div key={c} className="flex flex-col items-center gap-1.5">
                <span className="h-[72px] w-[72px] rounded-[10px] border border-[#E5E7EC]" style={{ backgroundColor: c }} />
                <span className="text-[11px] font-semibold tabular-nums text-[#5F6678]">{c}</span>
              </div>
            ))}
          </div>
          <p className="text-sm leading-relaxed text-[#4F5870]">
            The first colours the primary buttons, table headers, active filter chips, and links. The second highlights
            active tab underlines, page title rules, and key accents across Admin, Lab, and Outlab portals.
          </p>
        </div>
      </div>
    </div>
  );
}
