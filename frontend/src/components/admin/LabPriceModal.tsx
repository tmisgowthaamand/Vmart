"use client";

import React, { useState } from "react";
import { inr, r2 } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { BelowCostConfirmation, LabTest } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { CANCEL_BTN_CLS, FormError, INPUT_CLS, NAVY_BTN_CLS, marginColor } from "./adminUi";

export interface PriceTarget {
  test: LabTest;
  /** "price" = set the first lab price; "approve" = approve an outlab change (price optional). */
  mode: "price" | "approve";
}

/** Asks the admin to confirm a lab price below the outlab rate (FA-08). */
export function confirmBelowCost(c: BelowCostConfirmation): boolean {
  return window.confirm(
    `${c.message}\n\nLab price ${inr(c.labPrice)} · Outlab rate ${inr(c.outlabRate)} · Margin ${inr(c.margin)}\n\nSave this price anyway?`
  );
}

export function LabPriceModal({ target, onClose }: { target: PriceTarget | null; onClose: () => void }) {
  const title = !target
    ? ""
    : target.mode === "approve"
    ? `Review change: ${target.test.n}`
    : `Set lab price: ${target.test.n}`;
  return (
    <Modal open={!!target} onClose={onClose} title={title}>
      {target && <LabPriceForm key={`${target.mode}-${target.test.id}`} target={target} onClose={onClose} />}
    </Modal>
  );
}

function LabPriceForm({ target, onClose }: { target: PriceTarget; onClose: () => void }) {
  const { setLabPrice, approveTest, getOutlab } = useVMart();
  const { test, mode } = target;
  const [price, setPrice] = useState(mode === "approve" ? "" : test.p != null ? String(test.p) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ol = getOutlab(test.ol);

  const entered = price.trim() === "" ? null : Number(price);
  const effectivePrice = entered ?? (mode === "approve" ? test.p : null);
  const margin = effectivePrice != null && Number.isFinite(effectivePrice) ? r2(effectivePrice - test.c) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "price" && !(entered != null && entered > 0)) return setError("Lab price must be more than 0.");
    if (mode === "approve" && entered != null && !(entered > 0)) return setError("New lab price must be more than 0.");
    if (mode === "approve" && entered == null && test.p == null) {
      return setError("This test has no lab price yet. Enter a lab price to approve it.");
    }
    setBusy(true);
    setError(null);
    const send = (confirm: boolean) =>
      mode === "approve" ? approveTest(test.id, entered, confirm) : setLabPrice(test.id, entered as number, confirm);
    let res = await send(false);
    if (!res.ok && res.confirmation) {
      if (!confirmBelowCost(res.confirmation)) {
        setBusy(false);
        setError("Not saved. The lab price is below the outlab rate.");
        return;
      }
      res = await send(true);
    }
    setBusy(false);
    if (res.ok) onClose();
    else setError(res.error || "The price could not be saved.");
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-[#E5E7EC] bg-[#F7F8FA] p-3 text-sm">
        <dt className="text-[#5F6678]">Outlab</dt>
        <dd className="font-semibold text-[#0C1B42]">{ol ? `${ol.n}, ${ol.city}` : test.olName || test.ol}</dd>
        <dt className="text-[#5F6678]">Outlab rate</dt>
        <dd className="font-semibold tabular-nums text-[#0C1B42]">{inr(test.c)}</dd>
        <dt className="text-[#5F6678]">Current lab price</dt>
        <dd className="font-semibold tabular-nums text-[#0C1B42]">{test.p == null ? "Not set" : inr(test.p)}</dd>
        <dt className="text-[#5F6678]">GST on this test</dt>
        <dd className="font-semibold tabular-nums text-[#0C1B42]">{test.g}%</dd>
      </dl>
      <label className="grid gap-1 text-sm font-semibold">
        {mode === "approve" ? "New lab price excl. GST (₹), optional" : "Lab price excl. GST (₹)"}
        <input
          required={mode === "price"}
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder={mode === "approve" && test.p != null ? `Keep ${inr(test.p)}` : ""}
          className={INPUT_CLS}
        />
      </label>
      <p className="text-sm text-[#4F5870]">
        Margin:{" "}
        <b className="tabular-nums" style={{ color: marginColor(margin) }}>
          {margin == null ? "—" : inr(margin)}
        </b>
        {margin != null && margin < 0 && <span className="ml-1 text-[#B3202C]">(below the outlab rate)</span>}
      </p>
      <FormError msg={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={NAVY_BTN_CLS}>
          {busy ? "Saving…" : mode === "approve" ? "Approve change" : "Save price"}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className={CANCEL_BTN_CLS}>
          Cancel
        </button>
      </div>
    </form>
  );
}
