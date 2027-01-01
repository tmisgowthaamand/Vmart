"use client";

import React, { useState } from "react";
import { INDIAN_STATES } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import { Lab } from "@/types/vmart";
import { Modal } from "../SharedUI";
import {
  CANCEL_BTN_CLS,
  CREDIT_LIMIT_MAX,
  FormError,
  GST_STATE_CODES,
  INPUT_CLS,
  SAVE_BTN_CLS,
  normalizeMobile,
  validateGstin,
  validateMobile,
} from "./adminUi";

export function LabFormModal({
  open,
  item,
  onClose,
  onCreated,
}: {
  open: boolean;
  item?: Lab;
  onClose: () => void;
  /** Called after a NEW lab was saved (offer the invite). */
  onCreated: (id: string, name: string) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={item ? "Edit lab" : "Add lab"}>
      {open && <LabForm key={item?.id || "new"} item={item} onClose={onClose} onCreated={onCreated} />}
    </Modal>
  );
}

function LabForm({
  item,
  onClose,
  onCreated,
}: {
  item?: Lab;
  onClose: () => void;
  onCreated: (id: string, name: string) => void;
}) {
  const { saveLab } = useVMart();
  const [form, setForm] = useState({
    n: item?.n || "",
    ph: item?.ph || "",
    city: item?.city || "",
    state: item?.state || "Telangana",
    gst: item?.gst || "",
    lim: item ? String(item.lim) : "0",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FA-27: B2B clients come from the Client Master; identity fields are owned there.
  const fromClientMaster = item?.src === "b2b";
  const states = INDIAN_STATES.includes(form.state) ? INDIAN_STATES : [form.state, ...INDIAN_STATES];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const mobileErr = validateMobile(form.ph);
    if (mobileErr) return setError(mobileErr);
    if (!fromClientMaster) {
      const gstErr = validateGstin(form.gst, form.state);
      if (gstErr) return setError(gstErr);
    }
    const lim = Number(form.lim);
    if (!Number.isFinite(lim) || lim < 0) return setError("Credit limit cannot be negative.");
    if (lim > CREDIT_LIMIT_MAX) return setError(`Credit limit can be at most ₹${CREDIT_LIMIT_MAX.toLocaleString("en-IN")}.`);
    setBusy(true);
    setError(null);
    const res = await saveLab(item?.id || null, {
      n: form.n,
      ph: normalizeMobile(form.ph),
      city: form.city,
      state: form.state,
      gst: form.gst.trim().toUpperCase(),
      lim,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "The lab could not be saved.");
      return;
    }
    onClose();
    if (!item && res.data?.id) onCreated(res.data.id, form.n.trim());
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {fromClientMaster && (
        <p className="rounded-lg border border-[#C6D3EE] bg-[#EEF2FA] px-3 py-2 text-[13px] text-[#352999] sm:col-span-2">
          Name, city, state and GSTIN come from the AVMLabs Client Master and cannot be changed here.
        </p>
      )}
      <label className="grid gap-1 text-sm font-semibold">
        Lab name
        <input
          required
          maxLength={200}
          readOnly={fromClientMaster}
          value={form.n}
          onChange={(e) => setForm({ ...form, n: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Mobile
        <input
          required
          type="tel"
          inputMode="tel"
          maxLength={16}
          value={form.ph}
          onChange={(e) => setForm({ ...form, ph: e.target.value })}
          placeholder="10-digit mobile"
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        City
        <input
          required
          maxLength={100}
          readOnly={fromClientMaster}
          value={form.city}
          onChange={(e) => setForm({ ...form, city: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        State
        <select
          value={form.state}
          disabled={fromClientMaster}
          onChange={(e) => setForm({ ...form, state: e.target.value })}
          className={INPUT_CLS}
        >
          {states.map((s) => (
            <option key={s} value={s}>
              {s}
              {GST_STATE_CODES[s] ? ` (${GST_STATE_CODES[s]})` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        GSTIN (optional)
        <input
          maxLength={15}
          readOnly={fromClientMaster}
          value={form.gst}
          onChange={(e) => setForm({ ...form, gst: e.target.value.toUpperCase().replace(/\s+/g, "") })}
          placeholder={GST_STATE_CODES[form.state] ? `${GST_STATE_CODES[form.state]}ABCDE1234F1Z5` : ""}
          className={`${INPUT_CLS} font-mono uppercase`}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Credit limit (₹), 0 for pay now only
        <input
          required
          type="number"
          min="0"
          max={CREDIT_LIMIT_MAX}
          step="1"
          value={form.lim}
          onChange={(e) => setForm({ ...form, lim: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <FormError msg={error} />
      <div className="mt-2 flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy} className={SAVE_BTN_CLS}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={busy} onClick={onClose} className={CANCEL_BTN_CLS}>
          Cancel
        </button>
      </div>
    </form>
  );
}
