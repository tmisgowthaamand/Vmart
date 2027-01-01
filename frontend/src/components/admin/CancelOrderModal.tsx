"use client";

import React, { useState } from "react";
import { inr } from "@/lib/format";
import { CANCEL_REASON_MAX, useVMart, validateCancelReason } from "@/lib/store";
import { Modal } from "../SharedUI";
import { CANCEL_BTN_CLS, FormError, INPUT_CLS } from "./adminUi";

export interface CancelOrderTarget {
  orderId: string;
  labName?: string;
  paid: boolean;
  total: number;
}

/** BC-18: Admin cancels a material order (stock restored; credit note when it was paid). */
export function CancelOrderModal({ target, onClose }: { target: CancelOrderTarget | null; onClose: () => void }) {
  return (
    <Modal open={!!target} onClose={onClose} title={target ? `Cancel order · ${target.orderId}` : ""}>
      {target && <CancelOrderForm key={target.orderId} target={target} onClose={onClose} />}
    </Modal>
  );
}

function CancelOrderForm({ target, onClose }: { target: CancelOrderTarget; onClose: () => void }) {
  const { cancelMaterialOrderAdmin } = useVMart();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creditNote, setCreditNote] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateCancelReason(reason);
    if (err) return setError(err);
    const question = target.paid
      ? `Cancel ${target.orderId}? Stock is restored and a credit note for the amount not yet credited is added to the lab's credit balance.`
      : `Cancel ${target.orderId}? Stock is restored and the invoice is marked cancelled.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    const res = await cancelMaterialOrderAdmin(target.orderId, reason.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "The order could not be cancelled.");
      return;
    }
    if (res.data?.creditNoteNumber) {
      setCreditNote(res.data.creditNoteNumber);
      setDone(true);
      return;
    }
    onClose();
  };

  if (done) {
    return (
      <div className="grid gap-3">
        <p className="text-sm text-[#0C1B42]">
          <b>{target.orderId}</b> was cancelled and the stock restored. Credit note{" "}
          <b className="font-[var(--font-mono)]">{creditNote}</b> was issued to the lab&apos;s credit balance.
        </p>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={CANCEL_BTN_CLS}>
            Close
          </button>
        </div>
      </div>
    );
  }

  const left = CANCEL_REASON_MAX - reason.trim().length;
  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3">
      <p className="text-sm text-[#4F5870]">
        {target.labName ? `${target.labName} · ` : ""}Order total{" "}
        <b className="tabular-nums text-[#0C1B42]">{inr(target.total)}</b>
        {target.paid ? " (paid)" : ""}. The lab sees the reason on the order.
      </p>
      <label className="grid gap-1 text-sm font-semibold">
        Reason for cancelling
        <textarea
          required
          rows={3}
          maxLength={CANCEL_REASON_MAX}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError(null);
          }}
          placeholder="e.g. Item discontinued by the supplier"
          className={INPUT_CLS}
        />
        <small className={`font-normal ${left < 0 ? "text-[#B3202C]" : "text-[var(--soft)]"}`}>
          {left} characters left. Must not start with =, +, - or @.
        </small>
      </label>
      <FormError msg={error} />
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onClose} disabled={busy} className={CANCEL_BTN_CLS}>
          Keep order
        </button>
        <button
          type="submit"
          disabled={busy}
          className="min-h-[42px] rounded-lg bg-[#B3202C] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#931A24] cursor-pointer disabled:cursor-wait disabled:opacity-60"
        >
          {busy ? "Cancelling…" : "Cancel order"}
        </button>
      </div>
    </form>
  );
}
