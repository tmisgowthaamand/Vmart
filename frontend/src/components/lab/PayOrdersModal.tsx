"use client";

// FL-01 / FL-13 / FL-17: starts an online payment on the server and shows the
// server amount. The browser never marks an order paid: only the gateway
// webhook (or an Admin manual payment) does. The gateway chooses the method,
// so no UPI/Card/Net banking select is shown (method is sent as undefined).

import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import { useVMart } from "@/lib/store";
import { formatDateTime, inr, toTs } from "@/lib/format";
import { PaymentDto } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { paymentErrorText } from "./labHelpers";

interface ActivePayment {
  paymentId: string;
  amount: number;
  provider: string;
  gatewayOrderId: string;
  expiresAt: number | null;
  message: string;
}

const primaryBtn =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#1E3A6D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162C54] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer";
const secondaryBtn =
  "min-h-[42px] rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer";

export function PayOrdersModal({
  orderIds,
  amountDue,
  existing,
  onClose,
  onChanged,
}: {
  orderIds: string[];
  /** Sum of the server amountDue of the orders (shown before the payment starts). */
  amountDue: number;
  /** An open payment already started for these orders (resume / simulate). */
  existing?: PaymentDto;
  onClose: () => void;
  /** Called after a payment was started or confirmed (reload the payment list). */
  onChanged: () => void;
}) {
  const { payOrders, devSimulateCapture, refresh } = useVMart();
  const [busy, setBusy] = useState<"start" | "simulate" | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [active, setActive] = useState<ActivePayment | null>(
    existing
      ? {
          paymentId: existing.id,
          amount: existing.amount,
          provider: existing.provider,
          gatewayOrderId: existing.gatewayOrderId,
          expiresAt: null,
          message: "",
        }
      : null
  );

  const close = () => {
    if (busy) return; // keep open until the API answers
    onClose();
  };

  const start = async () => {
    setBusy("start");
    setError("");
    const res = await payOrders(orderIds);
    setBusy(null);
    if (!res.ok || !res.data) {
      setError(paymentErrorText(res, "The payment could not be started. Please try again."));
      return;
    }
    const d = res.data;
    setActive({
      paymentId: d.paymentId,
      amount: d.amount,
      provider: d.provider,
      gatewayOrderId: d.gatewayOrderId,
      expiresAt: toTs(d.expiresAtUtc),
      message: d.message,
    });
    onChanged();
  };

  const simulate = async () => {
    if (!active) return;
    setBusy("simulate");
    setError("");
    const res = await devSimulateCapture(active.paymentId);
    if (res.ok) await refresh();
    setBusy(null);
    if (!res.ok) {
      setError(res.error || "The simulated payment failed.");
      return;
    }
    setDone(true);
    onChanged();
  };

  const count = orderIds.length;
  const title = active ? `Pay ${inr(active.amount)}` : `Pay ${inr(amountDue)}`;

  return (
    <Modal open onClose={close} title={title}>
      <div className="grid gap-3 text-sm">
        <p className="text-[var(--soft)]">
          {count} order{count === 1 ? "" : "s"}: {orderIds.join(", ")}
        </p>

        {!active && (
          <>
            <p>
              Amount due from the server: <b className="tabular-nums">{inr(amountDue)}</b>. The payment
              gateway confirms the final amount and the payment method.
            </p>
            {error && (
              <p role="alert" className="rounded-lg border border-[#F5CACA] bg-[#FCECEC] px-3 py-2 font-semibold text-[#A82020]">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={start} disabled={!!busy} className={primaryBtn}>
                {busy === "start" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {busy === "start" ? "Starting payment…" : "Proceed to pay"}
              </button>
              <button type="button" onClick={close} disabled={!!busy} className={secondaryBtn}>
                Cancel
              </button>
            </div>
          </>
        )}

        {active && !done && (
          <>
            <div className="rounded-lg border border-[#F0D99B] bg-[#FFF8E8] px-3 py-2.5 text-[#8A5A00]">
              <b className="block">Payment in progress</b>
              <span className="block">
                Amount charged (server): <b className="tabular-nums">{inr(active.amount)}</b>
              </span>
              {active.expiresAt && (
                <span className="block">Complete it before {formatDateTime(active.expiresAt)}.</span>
              )}
              <span className="mt-1 block">
                {active.message ||
                  "The order is marked paid only when the payment gateway confirms the payment."}
              </span>
              {active.gatewayOrderId && (
                <span className="mt-1 block text-xs">Gateway reference: {active.gatewayOrderId}</span>
              )}
            </div>
            {error && (
              <p role="alert" className="rounded-lg border border-[#F5CACA] bg-[#FCECEC] px-3 py-2 font-semibold text-[#A82020]">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {active.provider === "Simulated" && (
                <button type="button" onClick={simulate} disabled={!!busy} className={primaryBtn}>
                  {busy === "simulate" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  Simulate successful payment (test only)
                </button>
              )}
              <button type="button" onClick={close} disabled={!!busy} className={secondaryBtn}>
                Close
              </button>
            </div>
          </>
        )}

        {done && (
          <>
            <p className="rounded-lg border border-[#C6E8D2] bg-[#E7F5EC] px-3 py-2 font-semibold text-[#17693A]">
              Test payment sent. The order list shows the status confirmed by the server.
            </p>
            <div>
              <button type="button" onClick={close} className={primaryBtn}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
