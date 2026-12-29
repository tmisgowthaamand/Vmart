"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CATEGORIES, CATEGORY_ICONS, getCategory } from "@/lib/constants";
import { resolveMaterialPhoto } from "@/lib/materialPhotos";
import { useVMart } from "@/lib/store";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Beaker,
  Boxes,
  ClipboardCheck,
  FileCheck2,
  FlaskConical,
  IndianRupee,
  Microscope,
  MonitorCheck,
  PackageCheck,
  PackageX,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  Tag,
  TestTube2,
  Wallet,
  X,
} from "lucide-react";

const CATEGORY_LUCIDE_ICONS: Record<string, React.ReactNode> = {
  blood: <TestTube2 className="h-5 w-5 sm:h-6 sm:w-6" />,
  reag: <FlaskConical className="h-5 w-5 sm:h-6 sm:w-6" />,
  equip: <MonitorCheck className="h-5 w-5 sm:h-6 sm:w-6" />,
  rapid: <Activity className="h-5 w-5 sm:h-6 sm:w-6" />,
  qc: <SlidersHorizontal className="h-5 w-5 sm:h-6 sm:w-6" />,
  micro: <Microscope className="h-5 w-5 sm:h-6 sm:w-6" />,
  plast: <Beaker className="h-5 w-5 sm:h-6 sm:w-6" />,
  ppe: <ShieldCheck className="h-5 w-5 sm:h-6 sm:w-6" />,
  cold: <Snowflake className="h-5 w-5 sm:h-6 sm:w-6" />,
  waste: <Tag className="h-5 w-5 sm:h-6 sm:w-6" />,
};

// Shared scroll-lock counter so overlapping Modal + Photo Viewer never get stuck
let activeScrollLocks = 0;
function lockBodyScroll() {
  if (typeof document === "undefined") return;
  if (activeScrollLocks === 0) document.body.style.overflow = "hidden";
  activeScrollLocks += 1;
}
function unlockBodyScroll() {
  if (typeof document === "undefined") return;
  activeScrollLocks = Math.max(0, activeScrollLocks - 1);
  if (activeScrollLocks === 0) document.body.style.overflow = "";
}

export function BrandLogo({ className = "" }: { className?: string }) {
  const { logoUrl } = useVMart();
  return (
    <span
      className={`inline-flex h-10 items-center justify-center rounded-lg border border-[var(--line)] bg-white px-2.5 py-1 sm:h-11 ${className}`}
    >
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt="AVMLabs VSoft"
          className="block max-h-[30px] max-w-[155px] object-contain sm:max-h-[34px] sm:max-w-[170px]"
        />
      ) : (
        <span className="font-[var(--font-display)] text-sm font-bold text-[var(--ink)]">
          AVMLabs logo
        </span>
      )}
    </span>
  );
}

export function MaterialThumb({
  categoryId,
  photos,
  materialId,
  size = "t",
  onClick,
  label,
}: {
  categoryId: string;
  photos?: string[];
  materialId?: string;
  size?: "t" | "l" | "xl";
  onClick?: () => void;
  label?: string;
}) {
  const cat = getCategory(categoryId);
  const allSrcs =
    photos && photos.length > 0
      ? photos
      : resolveMaterialPhoto(materialId, label || "")
      ? [resolveMaterialPhoto(materialId, label || "")!]
      : [];
  const src = allSrcs[0];
  const [loaded, setLoaded] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIdx, setViewerIdx] = useState(0);

  // Close ONLY the photo viewer on Android/browser Back button or Escape key
  useEffect(() => {
    if (!viewerOpen) return;
    lockBodyScroll();
    window.history.pushState({ vmartPhotoViewer: true }, "");
    let closedByPop = false;
    let backSent = false;

    const triggerBackOnce = () => {
      if (backSent) return;
      backSent = true;
      if (window.history.state?.vmartPhotoViewer) window.history.back();
    };
    const onPopState = () => {
      closedByPop = true;
      setViewerOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        e.preventDefault();
        setViewerOpen(false);
        triggerBackOnce();
      }
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("keydown", onKey, true);
    return () => {
      unlockBodyScroll();
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("keydown", onKey, true);
      if (!closedByPop && !backSent && window.history.state?.vmartPhotoViewer) {
        triggerBackOnce();
      }
    };
  }, [viewerOpen]);

  const closeViewer = () => {
    setViewerOpen(false);
  };

  const sizeClass =
    size === "l"
      ? "w-full h-[126px] sm:h-[156px]"
      : size === "xl"
      ? "w-full h-[min(46vh,340px)]"
      : "w-[56px] h-[56px] sm:w-[60px] sm:h-[60px] shrink-0";

  const handleThumbClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onClick) {
      onClick();
      return;
    }
    if (allSrcs.length > 0 && size !== "xl") {
      setViewerIdx(0);
      setViewerOpen(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleThumbClick}
        aria-label={label ? `View photo of ${label}` : "View material photo"}
        style={{ color: cat.color }}
        className={`group relative grid place-items-center overflow-hidden rounded-xl border border-[var(--line)] bg-white p-1 transition duration-150 hover:border-[var(--ink)]/35 cursor-pointer ${sizeClass}`}
      >
        {src ? (
          <>
            {!loaded && (
              <span
                className="vmart-shimmer absolute inset-0 rounded-xl"
                aria-hidden="true"
              />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={label || "Material"}
              loading="lazy"
              decoding="async"
              onLoad={() => setLoaded(true)}
              className={`absolute inset-0 h-full w-full object-contain p-1 transition-all duration-300 ease-out group-hover:scale-[1.05] ${
                loaded ? "opacity-100" : "opacity-0"
              }`}
            />
          </>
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
        {size === "l" && photos && photos.length > 1 && (
          <span className="absolute bottom-1.5 right-1.5 rounded-full border border-[var(--line)] bg-white/95 px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] shadow-xs">
            {photos.length} photos
          </span>
        )}
      </button>

      {viewerOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={label || "Material photo"}
            className="fixed inset-0 z-[70] flex flex-col bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          >
            {/* Top Bar with strict Back button */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-white px-3 py-3 sm:px-6">
              <button
                type="button"
                onClick={closeViewer}
                className="vmart-btn-tap inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-white px-3 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--lavender-soft)] cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Back</span>
              </button>
              <b className="min-w-0 truncate text-center font-[var(--font-display)] text-sm font-bold text-[var(--ink)] sm:text-base">
                {materialId ? `${materialId} · ` : ""}
                {label || "Material photo"}
              </b>
              <button
                type="button"
                onClick={closeViewer}
                aria-label="Close photo viewer"
                className="vmart-btn-tap grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-[var(--line)] text-[var(--soft)] hover:bg-[var(--lavender-soft)] hover:text-[var(--ink)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Full-screen Crisp Image Stage */}
            <div
              className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg)] p-4 sm:p-8"
              onClick={(e) => {
                if (e.target === e.currentTarget) closeViewer();
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={allSrcs[viewerIdx] || src}
                alt={label || "Material photo"}
                className="max-h-full max-w-full rounded-2xl border border-[var(--line)] bg-white object-contain p-3 shadow-lg"
              />
            </div>

            {/* Thumbnail Strip if multiple photos */}
            {allSrcs.length > 1 && (
              <div className="flex shrink-0 items-center justify-center gap-2 border-t border-[var(--line)] bg-white px-4 py-3 overflow-x-auto">
                {allSrcs.map((u, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setViewerIdx(i)}
                    className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 bg-white p-0.5 cursor-pointer ${
                      i === viewerIdx
                        ? "border-[var(--ink)]"
                        : "border-[var(--line)] opacity-70 hover:opacity-100"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt="" className="h-full w-full object-contain" />
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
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
  if (decorative) {
    return (
      <div className="grid grid-cols-5 gap-2.5 gap-y-3">
        {CATEGORIES.map((c, idx) => {
          const iconNode =
            CATEGORY_LUCIDE_ICONS[c.id] || CATEGORY_LUCIDE_ICONS.blood;
          return (
            <div
              key={c.id}
              style={{ animationDelay: `${160 + idx * 35}ms` }}
              className="vmart-slide-card flex flex-col items-center gap-2 px-1 py-1.5 text-center text-[11px] font-medium leading-tight text-white/90"
            >
              <span
                style={{
                  backgroundColor: `${c.color}28`,
                  borderColor: `${c.color}55`,
                  color: "#ffffff",
                }}
                className="vmart-cat-icon grid h-11 w-11 place-items-center rounded-xl border backdrop-blur-sm transition hover:scale-110"
              >
                {iconNode}
              </span>
              <span className="max-w-[92px]">{c.name}</span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="vmart-marquee-viewport">
      <div className="vmart-marquee-track">
        {[...CATEGORIES, ...CATEGORIES].map((c, idx) => {
          const active = selectedCategory === c.id;
          const isClone = idx >= CATEGORIES.length;
          const iconNode =
            CATEGORY_LUCIDE_ICONS[c.id] || CATEGORY_LUCIDE_ICONS.blood;
          return (
            <button
              key={`${c.id}-${idx}`}
              type="button"
              tabIndex={isClone ? -1 : 0}
              aria-hidden={isClone || undefined}
              onClick={() => onSelectCategory?.(active ? "" : c.id)}
              aria-pressed={active}
              className={`vmart-cat-tile vmart-btn-tap flex w-[112px] shrink-0 flex-col items-center gap-2 rounded-2xl border px-2.5 py-3 text-center text-[12px] leading-tight cursor-pointer sm:w-[122px] ${
                active
                  ? "border-[var(--ink)] bg-[var(--lavender-soft)] font-bold text-[var(--ink)] shadow-[0_6px_16px_-8px_rgba(25,8,48,0.22)]"
                  : "border-[var(--line)] bg-white font-medium text-[var(--ink)]"
              }`}
            >
              <span
                style={{
                  backgroundColor: active ? "#190830" : `${c.color}20`,
                  color: active ? "#e5c6fd" : c.color,
                }}
                className="vmart-cat-icon grid h-11 w-11 place-items-center rounded-xl sm:h-12 sm:w-12"
              >
                {iconNode}
              </span>
              <span className="line-clamp-2 min-h-[2.3em]">{c.name}</span>
            </button>
          );
        })}
      </div>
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
    <div className="my-2.5 grid grid-cols-5 gap-1.5 text-xs leading-tight">
      {steps.map((label, idx) => (
        <span
          key={label}
          className={`border-t-[5px] pt-1.5 ${
            idx <= currentStep
              ? "border-[var(--ink)] font-semibold text-[var(--ink)]"
              : "border-[var(--line)] text-[var(--soft)]"
          }`}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

function getKpiMeta(label: string, idx: number) {
  const l = label.toLowerCase();
  if (l.includes("active item") || l.includes("total item")) {
    return {
      color: "#4c2a85",
      bg: "#f3eafb",
      icon: <Boxes className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("in stock")) {
    return {
      color: "#2563eb",
      bg: "#eff6ff",
      icon: <PackageCheck className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("out of stock")) {
    return {
      color: "#dc2626",
      bg: "#fef2f2",
      icon: <PackageX className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("low stock")) {
    return {
      color: "#d97706",
      bg: "#fef9e7",
      icon: <AlertTriangle className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("approve") || l.includes("new")) {
    return {
      color: "#4c2a85",
      bg: "#f3eafb",
      icon: <ClipboardCheck className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("progress") || l.includes("sample")) {
    return {
      color: "#2563eb",
      bg: "#eff6ff",
      icon: <FlaskConical className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("report") || l.includes("uploaded")) {
    return {
      color: "#d97706",
      bg: "#fef9e7",
      icon: <FileCheck2 className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("earning") || l.includes("payable")) {
    return {
      color: "#059669",
      bg: "#ecfdf5",
      icon: <Wallet className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  if (l.includes("due") || l.includes("credit") || l.includes("limit")) {
    return {
      color: "#d97706",
      bg: "#fef9e7",
      icon: <IndianRupee className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />,
    };
  }
  const palette = [
    { color: "#4c2a85", bg: "#f3eafb", icon: <Activity className="h-4 w-4" /> },
    { color: "#2563eb", bg: "#eff6ff", icon: <FlaskConical className="h-4 w-4" /> },
    { color: "#d97706", bg: "#fef9e7", icon: <IndianRupee className="h-4 w-4" /> },
    { color: "#059669", bg: "#ecfdf5", icon: <Wallet className="h-4 w-4" /> },
  ];
  return palette[idx % palette.length];
}

/**
 * Premium Dashboard KPI Strip — Screenshot-4 Space Grotesk typography,
 * staggered slide-up animation, icon badge, and sliding hover accent bar.
 */
export function KpiRow({
  items,
}: {
  items: {
    value: string | number;
    label: string;
    onClick?: () => void;
    active?: boolean;
  }[];
}) {
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 sm:mb-7 sm:gap-4 lg:grid-cols-4">
      {items.map((k, idx) => {
        const meta = getKpiMeta(k.label, idx);
        const isClickable = Boolean(k.onClick);
        const content = (
          <>
            {/* Subtle corner ambient glow */}
            <span
              aria-hidden="true"
              style={{ background: meta.bg }}
              className="pointer-events-none absolute -top-8 -right-8 h-24 w-24 rounded-full opacity-70 blur-xl"
            />
            <div className="relative flex items-start justify-between gap-2">
              <span className="line-clamp-2 min-h-[2.3em] font-[var(--font-display)] text-[11px] font-semibold uppercase leading-tight tracking-[0.06em] text-[var(--soft)] sm:min-h-0 sm:text-[11.5px]">
                {k.label}
              </span>
              <span
                style={{ background: meta.bg, color: meta.color }}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl sm:h-9 sm:w-9"
              >
                {meta.icon}
              </span>
            </div>

            <div className="relative mt-2.5 flex items-end justify-between gap-2 sm:mt-3.5">
              <b className="block truncate font-[var(--font-display)] text-[clamp(19px,4.3vw,30px)] font-bold leading-none tracking-[-0.03em] text-[var(--ink)] tabular-nums">
                {k.value}
              </b>
              {isClickable && (
                <ArrowUpRight
                  style={{ color: meta.color }}
                  className={`hidden h-4 w-4 shrink-0 sm:block ${
                    k.active ? "opacity-100" : "opacity-60"
                  }`}
                  aria-hidden="true"
                />
              )}
            </div>
          </>
        );
        const cls = `vmart-kpi vmart-slide-card flex min-w-0 flex-col justify-between px-3.5 py-3.5 text-left sm:px-5 sm:py-4 ${
          isClickable ? "cursor-pointer" : ""
        } ${
          k.active
            ? "ring-2 ring-[var(--ink)] border-[var(--ink)] bg-[var(--lavender-soft)]/50"
            : ""
        }`;
        if (isClickable) {
          return (
            <button
              key={idx}
              type="button"
              aria-pressed={Boolean(k.active)}
              onClick={k.onClick}
              style={{
                ["--kpi-color" as string]: meta.color,
                animationDelay: `${idx * 65}ms`,
              }}
              className={cls}
            >
              {content}
            </button>
          );
        }
        return (
          <div
            key={idx}
            style={{
              ["--kpi-color" as string]: meta.color,
              animationDelay: `${idx * 65}ms`,
            }}
            className={cls}
          >
            {content}
          </div>
        );
      })}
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
    if (!open) return;
    lockBodyScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      unlockBodyScroll();
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-[#190830]/22 p-0 backdrop-blur-[1px] sm:items-center sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="vmart-modal-panel flex max-h-[88dvh] w-full max-w-[640px] flex-col overflow-hidden rounded-t-2xl border border-[var(--line-strong)] bg-white text-[var(--ink)] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--line)] bg-white px-5 py-3.5 sm:px-6 sm:py-4">
          <h2 className="font-[var(--font-display)] text-lg font-bold tracking-[-0.025em] sm:text-xl">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="vmart-btn-tap rounded-lg p-1.5 text-[var(--soft)] hover:bg-[var(--lavender-soft)] hover:text-[var(--ink)] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:px-6 sm:py-5">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

export function MobileScrollTableWrap({
  className = "",
  pinFirstColumn = true,
  pinColumn = 1,
  children,
}: {
  className?: string;
  pinFirstColumn?: boolean;
  pinColumn?: 1 | 2;
  children: React.ReactNode;
}) {
  const tableRef = React.useRef<HTMLDivElement>(null);
  const [maxScroll, setMaxScroll] = useState(0);
  const [scrollPos, setScrollPos] = useState(0);

  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const measure = () => {
      const nextMax = Math.max(0, el.scrollWidth - el.clientWidth);
      setMaxScroll(nextMax);
      setScrollPos(Math.min(el.scrollLeft, nextMax));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const t1 = setTimeout(measure, 150);
    const t2 = setTimeout(measure, 500);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [children]);

  const onTableScroll = () => {
    const el = tableRef.current;
    if (!el) return;
    setScrollPos(el.scrollLeft);
  };

  const onSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = tableRef.current;
    if (!el) return;
    const realMax = Math.max(0, el.scrollWidth - el.clientWidth);
    if (realMax !== maxScroll) setMaxScroll(realMax);
    const next = Number(e.target.value);
    setScrollPos(next);
    el.scrollLeft = next;
  };

  const scrollByDelta = (delta: number) => {
    const el = tableRef.current;
    if (!el) return;
    const realMax = Math.max(0, el.scrollWidth - el.clientWidth);
    if (realMax !== maxScroll) setMaxScroll(realMax);
    el.scrollBy({ left: delta, behavior: "smooth" });
  };

  const pinClass = !pinFirstColumn
    ? ""
    : pinColumn === 2
    ? "vmart-table-pin-second"
    : "vmart-table-pin-first";

  return (
    <div className={`min-w-0 w-full ${className}`}>
      <div className="sticky top-[102px] z-20 mb-2 flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[#faf9fc]/95 px-2.5 py-1.5 shadow-xs backdrop-blur md:hidden">
        <button
          type="button"
          onClick={() => scrollByDelta(-180)}
          disabled={scrollPos <= 2}
          aria-label="Scroll table left"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-white text-base font-bold leading-none text-[var(--ink)] shadow-xs disabled:opacity-40 cursor-pointer"
        >
          ‹
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, maxScroll)}
          value={Math.min(scrollPos, Math.max(1, maxScroll))}
          onChange={onSliderChange}
          aria-label="Scroll table horizontally"
          className="vmart-scroll-range min-w-0 flex-1 cursor-pointer"
        />
        <button
          type="button"
          onClick={() => scrollByDelta(180)}
          disabled={maxScroll > 0 && scrollPos >= maxScroll - 2}
          aria-label="Scroll table right"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-white text-base font-bold leading-none text-[var(--ink)] shadow-xs disabled:opacity-40 cursor-pointer"
        >
          ›
        </button>
      </div>
      <div
        ref={tableRef}
        onScroll={onTableScroll}
        className={`vmart-table-wrap ${pinClass}`}
      >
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
      className="vmart-modal-panel fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-[var(--ink)] px-5 py-3 text-sm font-medium text-white shadow-xl"
    >
      {toastMsg}
    </div>
  );
}
