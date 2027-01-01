"use client";

import React, { useState } from "react";
import { inr, r2 } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { LabTest } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { confirmBelowCost } from "./LabPriceModal";
import { CANCEL_BTN_CLS, FormError, INPUT_CLS, SAVE_BTN_CLS, marginColor } from "./adminUi";

export function TestFormModal({
  open,
  item,
  defaultOutlabId,
  onClose,
}: {
  open: boolean;
  item?: LabTest;
  /** Pre-selected outlab for a new test (current filter). */
  defaultOutlabId?: string;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={item ? "Edit test/service" : "Add test/service"}>
      {open && <TestForm key={item?.id || "new"} item={item} defaultOutlabId={defaultOutlabId} onClose={onClose} />}
    </Modal>
  );
}

function TestForm({ item, defaultOutlabId, onClose }: { item?: LabTest; defaultOutlabId?: string; onClose: () => void }) {
  const { outs, saveTest, serviceGstRates, defaultTestGstRate, defaultTestSacCode } = useVMart();
  const [form, setForm] = useState({
    ol: item?.ol || defaultOutlabId || outs[0]?.id || "",
    n: item?.n || "",
    d: item?.d || "",
    sm: item?.sm || "",
    sac: item?.sac || defaultTestSacCode,
    g: item?.g ?? defaultTestGstRate,
    days: item ? String(item.days) : "3",
    c: item ? String(item.c) : "",
    p: item?.p != null ? String(item.p) : "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // FA-09: only the allowed service rates (keep a legacy rate of an existing test visible).
  const gstOptions = Array.from(
    new Set([...serviceGstRates, ...(item && !serviceGstRates.includes(item.g) ? [item.g] : [])])
  ).sort((a, b) => a - b);

  const rate = Number(form.c);
  const price = form.p.trim() === "" ? null : Number(form.p);
  const margin = price != null && Number.isFinite(price) && Number.isFinite(rate) ? r2(price - rate) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.ol) return setError("Choose the outlab for this test.");
    if (!(rate > 0)) return setError("Outlab rate must be more than 0.");
    if (price != null && !(price > 0)) return setError("Lab price must be more than 0, or leave it empty.");
    if (!/^\d{6}$/.test(form.sac.trim())) return setError("SAC code must be 6 digits.");
    const days = Math.floor(Number(form.days));
    if (!(days >= 1 && days <= 365)) return setError("Report days must be between 1 and 365.");
    setBusy(true);
    setError(null);
    const data: Partial<LabTest> = {
      ol: form.ol,
      n: form.n,
      d: form.d,
      sm: form.sm,
      sac: form.sac.trim(),
      g: Number(form.g),
      days,
      c: rate,
      p: price,
    };
    let res = await saveTest(item?.id || null, data);
    if (!res.ok && res.confirmation) {
      if (!confirmBelowCost(res.confirmation)) {
        setBusy(false);
        setError("Not saved. The lab price is below the outlab rate.");
        return;
      }
      res = await saveTest(item?.id || null, data, { confirmBelowCost: true });
    }
    setBusy(false);
    if (res.ok) onClose();
    else setError(res.error || "The test could not be saved.");
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm font-semibold">
        Outlab
        <select
          required
          value={form.ol}
          onChange={(e) => setForm({ ...form, ol: e.target.value })}
          className={INPUT_CLS}
        >
          {!form.ol && <option value="">Choose outlab</option>}
          {outs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.n}, {o.city}
            </option>
          ))}
        </select>
        {outs.length === 0 && <small className="font-normal text-[var(--bad)]">Onboard an outlab first.</small>}
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Test/service name
        <input required maxLength={200} value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value })} className={INPUT_CLS} />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Department
        <input required maxLength={100} value={form.d} onChange={(e) => setForm({ ...form, d: e.target.value })} className={INPUT_CLS} />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Sample and storage
        <input required maxLength={200} value={form.sm} onChange={(e) => setForm({ ...form, sm: e.target.value })} className={INPUT_CLS} />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        SAC code
        <input
          required
          inputMode="numeric"
          maxLength={6}
          value={form.sac}
          onChange={(e) => setForm({ ...form, sac: e.target.value.replace(/\D+/g, "") })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        GST rate (default {defaultTestGstRate}%)
        <select value={form.g} onChange={(e) => setForm({ ...form, g: Number(e.target.value) })} className={INPUT_CLS}>
          {gstOptions.map((g) => (
            <option key={g} value={g}>
              {g}%{!serviceGstRates.includes(g) ? " (old rate)" : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Report in (days)
        <input
          required
          type="number"
          min="1"
          max="365"
          step="1"
          value={form.days}
          onChange={(e) => setForm({ ...form, days: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Outlab rate (₹)
        <input
          required
          type="number"
          min="0.01"
          step="0.01"
          value={form.c}
          onChange={(e) => setForm({ ...form, c: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Lab price excl. GST (₹), empty = set later
        <input
          type="number"
          min="0.01"
          step="0.01"
          value={form.p}
          onChange={(e) => setForm({ ...form, p: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <p className="self-end pb-2 text-sm text-[#4F5870]">
        Margin:{" "}
        <b className="tabular-nums" style={{ color: marginColor(margin) }}>
          {margin == null ? "—" : inr(margin)}
        </b>
      </p>
      <FormError msg={error} />
      <div className="mt-2 flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy || outs.length === 0} className={SAVE_BTN_CLS}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={busy} onClick={onClose} className={CANCEL_BTN_CLS}>
          Cancel
        </button>
      </div>
    </form>
  );
}
