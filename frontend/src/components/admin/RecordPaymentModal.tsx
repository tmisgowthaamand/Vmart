"use client";

import React, { useState } from "react";
import { inr, r2 } from "@/lib/format";
import { PaymentKind, useVMart } from "@/lib/store";
import { Modal } from "../SharedUI";
import {
  CANCEL_BTN_CLS,
  FormError,
  INPUT_CLS,
  NAVY_BTN_CLS,
  PAYMENT_METHODS,
  localDateToUtcIso,
  todayLocalIso,
} from "./adminUi";

export interface PaymentTarget {
  kind: PaymentKind;
  orderId: string;
  /** Amount still due (server). The API requires amount === amountDue. */
  amountDue: number;
  labName?: string;
}

/** Record an offline payment for a material or test order (FA-11 / FA-20). */
export function RecordPaymentModal({ target, onClose }: { target: PaymentTarget | null; onClose: () => void }) {
  return (
    <Modal open={!!target} onClose={onClose} title={target ? `Record payment · ${target.orderId}` : ""}>
      {target && <RecordPaymentForm key={`${target.kind}-${target.orderId}`} target={target} onClose={onClose} />}
    </Modal>
  );
}

function RecordPaymentForm({ target, onClose }: { target: PaymentTarget; onClose: () => void }) {
  const { recordPayment } = useVMart();
  const today = todayLocalIso();
  const [method, setMethod] = useState(PAYMENT_METHODS[0]);
  const [amount, setAmount] = useState(target.amountDue > 0 ? target.amountDue.toFixed(2) : "");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = r2(Number(amount));
    if (!(target.amountDue > 0)) return setError("Nothing is due on this order.");
    if (!(amt > 0)) return setError("Enter the amount received.");
    if (Math.abs(amt - r2(target.amountDue)) > 0.004) {
      return setError(`The amount must equal the amount due (${inr(target.amountDue)}). Part payments are not supported.`);
    }
    if (!reference.trim()) return setError("Enter the payment reference (UTR, cheque no., receipt no.).");
    if (!paidOn || paidOn > today) return setError("The payment date cannot be in the future.");
    setBusy(true);
    setError(null);
    const res = await recordPayment(target.kind, target.orderId, {
      method,
      amount: amt,
      reference: reference.trim(),
      paidOnUtc: localDateToUtcIso(paidOn),
    });
    setBusy(false);
    if (res.ok) onClose();
    else setError(res.error || "The payment could not be recorded.");
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3">
      <p className="text-sm text-[#4F5870]">
        Offline payment received for <b className="text-[#0C1B42]">{target.orderId}</b>
        {target.labName ? ` from ${target.labName}` : ""}. Amount due:{" "}
        <b className="tabular-nums text-[#0C1B42]">{inr(target.amountDue)}</b>.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold">
          Payment method
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={INPUT_CLS}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Amount received (₹)
          <input
            required
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={INPUT_CLS}
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Reference / UTR
          <input
            required
            maxLength={100}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="UTR, cheque or receipt no."
            className={INPUT_CLS}
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Payment date
          <input
            required
            type="date"
            max={today}
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
            className={INPUT_CLS}
          />
        </label>
        <FormError msg={error} />
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onClose} disabled={busy} className={CANCEL_BTN_CLS}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={NAVY_BTN_CLS}>
          {busy ? "Saving…" : "Confirm paid"}
        </button>
      </div>
    </form>
  );
}
