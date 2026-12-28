"use client";

import React, { useEffect } from "react";
import { CATEGORIES, CATEGORY_ICONS, getCategory } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import { X } from "lucide-react";

export function BrandLogo({ className = "" }: { className?: string }) {
  const { logoUrl } = useVMart();
  return (
    <span
      className={`inline-flex items-center justify-center rounded-lg border border-[var(--line)] bg-white px-2.5 py-1 h-11 ${className}`}
    >
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt="AVMLabs VSoft"
          className="max-h-[34px] max-w-[170px] object-contain block"
        />
      ) : (
        <span className="font-extrabold text-[#1b1724] text-sm">AVMLabs logo</span>
      )}
    </span>
  );
}

export function MaterialThumb({
  categoryId,
  photos,
  size = "t",
  onClick,
  label,
}: {
  categoryId: string;
  photos?: string[];
  size?: "t" | "l" | "xl";
  onClick?: () => void;
  label?: string;
}) {
  const cat = getCategory(categoryId);
  const sizeClass =
    size === "l"
      ? "w-full h-[112px] sm:h-[146px]"
      : size === "xl"
      ? "w-full h-[min(46vh,340px)]"
      : "w-[56px] h-[56px] sm:w-[60px] sm:h-[60px] shrink-0";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label || "View material photo"}
      style={{ color: cat.color }}
      className={`relative grid place-items-center overflow-hidden rounded-lg border border-[var(--line)] bg-white p-0 cursor-pointer ${sizeClass}`}
    >
      {photos && photos[0] ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photos[0]}
          alt={label || "Material"}
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : (
        <svg
          viewBox="0 0 64 64"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="h-[62%] w-[56%]"
          aria-hidden="true"
        >
          <path d={CATEGORY_ICONS[categoryId] || CATEGORY_ICONS.blood} />
        </svg>
      )}
      {size === "l" && (
        <span className="absolute bottom-1.5 right-1.5 rounded bg-white/95 px-1.5 py-0.5 text-xs text-[#1b1724] shadow-sm">
          {photos && photos.length
            ? `${photos.length} photo${photos.length > 1 ? "s" : ""}`
            : "No photo yet"}
        </span>
      )}
    </button>
  );
}

export function TubeRack({
  decorative = false,
  selectedCategory = "",
  onSelectCategory,
}: {
  decorative?: boolean;
  selectedCategory?: string;
  onSelectCategory?: (id: string) => void;
}) {
  return (
    <div
      className={`gap-x-2 gap-y-4 ${
        decorative
          ? "grid grid-cols-5"
          : "no-scrollbar flex overflow-x-auto pb-2 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(88px,1fr))] sm:overflow-visible sm:pb-0"
      }`}
    >
      {CATEGORIES.map((c) => {
        const active = selectedCategory === c.id;
        if (decorative) {
          return (
            <div
              key={c.id}
              className="tube-card-deco flex flex-col items-center gap-2.5 px-1 py-1.5 text-center text-[11.5px] font-medium leading-tight text-white/90"
              style={{ ["--tube-c" as string]: c.color }}
            >
              <i className="tube-icon" />
              <span className="max-w-[92px]">{c.name}</span>
            </div>
          );
        }
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onSelectCategory?.(active ? "" : c.id)}
            aria-pressed={active}
            style={{ ["--tube-c" as string]: c.color }}
            className={`tube-btn flex min-w-[78px] shrink-0 flex-col items-center gap-2 rounded-xl border-0 px-2 py-2.5 text-center text-xs sm:min-w-0 sm:text-[13px] leading-tight cursor-pointer transition ${
              active
                ? "bg-[var(--tint)] font-bold text-[var(--main)] shadow-[inset_0_-3px_0_var(--sun)]"
                : "hover:bg-white hover:shadow-xs"
            }`}
          >
            <i className="tube-icon" />
            <span>{c.name}</span>
          </button>
        );
      })}
    </div>
  );
}

export function StatusStepper({
  steps,
  currentStep,
}: {
  steps: string[];
  currentStep: number;
}) {
  return (
    <div className="my-2.5 grid grid-cols-5 gap-1 text-xs leading-tight">
      {steps.map((label, idx) => (
        <span
          key={label}
          className={`border-t-[6px] pt-1.5 ${
            idx <= currentStep
              ? "border-[var(--sun)] font-semibold text-[var(--ink)]"
              : "border-[var(--line)] text-[var(--soft)]"
          }`}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

export function KpiRow({ items }: { items: { value: string | number; label: string }[] }) {
  const accents = [
    "border-t-[var(--main)]",
    "border-t-[#2563eb]",
    "border-t-[var(--sun)]",
    "border-t-[#10b981]",
  ];
  return (
    <div className="mb-5 grid grid-cols-2 gap-2.5 sm:mb-6 sm:gap-4 lg:grid-cols-4">
      {items.map((k, idx) => (
        <div
          key={idx}
          className={`flex min-w-0 flex-col justify-between rounded-xl border border-[var(--line)] border-t-[3px] ${
            accents[idx % accents.length]
          } bg-white px-3 py-3 shadow-[0_1px_3px_rgba(15,23,42,0.05),0_8px_20px_-12px_rgba(15,23,42,0.08)] transition hover:-translate-y-0.5 hover:shadow-md sm:rounded-2xl sm:px-5 sm:py-4`}
        >
          <span className="line-clamp-2 min-h-[2.4em] text-[10px] font-semibold uppercase leading-tight tracking-wider text-[var(--soft)] sm:min-h-0 sm:text-[11.5px]">
            {k.label}
          </span>
          <b className="mt-1.5 block truncate text-[clamp(16px,4.1vw,28px)] font-bold leading-tight tracking-tight text-[var(--ink)] tabular-nums sm:mt-2">
            {k.value}
          </b>
        </div>
      ))}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[92dvh] w-full max-w-[640px] overflow-y-auto rounded-t-2xl border border-[var(--line)] bg-white p-5 pb-[max(20px,env(safe-area-inset-bottom))] text-[var(--ink)] shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold tracking-[-0.015em]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--soft)] hover:bg-[var(--tint)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toast() {
  const { toastMsg } = useVMart();
  if (!toastMsg) return null;
  return (
    <div
      role="status"
      className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white shadow-xl"
    >
      {toastMsg}
    </div>
  );
}
