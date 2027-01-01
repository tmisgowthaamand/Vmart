"use client";

import React, { useState } from "react";
import { INDIAN_STATES } from "@/lib/constants";
import { useVMart } from "@/lib/store";
import { Outlab } from "@/types/vmart";
import { Modal } from "../SharedUI";
import {
  CANCEL_BTN_CLS,
  FormError,
  IFSC_PATTERN,
  INPUT_CLS,
  SAVE_BTN_CLS,
  normalizeMobile,
  validateMobile,
} from "./adminUi";

export function OutlabFormModal({
  open,
  item,
  onClose,
  onCreated,
}: {
  open: boolean;
  item?: Outlab;
  onClose: () => void;
  /** Called with the server id of a NEW outlab (FA-14). */
  onCreated: (id: string, name: string) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={item ? "Edit outlab" : "Onboard outlab"}>
      {open && <OutlabForm key={item?.id || "new"} item={item} onClose={onClose} onCreated={onCreated} />}
    </Modal>
  );
}

function OutlabForm({
  item,
  onClose,
  onCreated,
}: {
  item?: Outlab;
  onClose: () => void;
  onCreated: (id: string, name: string) => void;
}) {
  const { saveOutlab } = useVMart();
  const [form, setForm] = useState({
    n: item?.n || "",
    ph: item?.ph || "",
    city: item?.city || "",
    state: item?.state || "Telangana",
    ac: item?.ac || "NABL",
    bankAccountName: item?.bankAccountName || "",
    bankAccountNumber: "",
    bankIfsc: item?.bankIfsc || "",
  });
  const [clearBank, setClearBank] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const states = INDIAN_STATES.includes(form.state) ? INDIAN_STATES : [form.state, ...INDIAN_STATES];
  const hasStoredAccount = Boolean(item?.bankAccountMasked);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const mobileErr = validateMobile(form.ph);
    if (mobileErr) return setError(mobileErr);
    const acct = form.bankAccountNumber.replace(/\s+/g, "");
    if (!clearBank) {
      if (acct && !/^\d{9,18}$/.test(acct)) return setError("Bank account number must be 9 to 18 digits.");
      const ifsc = form.bankIfsc.trim().toUpperCase();
      if (ifsc && !IFSC_PATTERN.test(ifsc)) return setError("IFSC must be 11 characters, for example SBIN0001234.");
      if ((acct || hasStoredAccount) && !ifsc) return setError("Enter the IFSC for the bank account.");
    }
    setBusy(true);
    setError(null);
    const res = await saveOutlab(item?.id || null, {
      n: form.n,
      ph: normalizeMobile(form.ph),
      city: form.city,
      state: form.state,
      ac: form.ac,
      bankAccountName: clearBank ? "" : form.bankAccountName,
      // null keeps the stored number, "" clears the bank details.
      bankAccountNumber: clearBank ? "" : acct ? acct : null,
      bankIfsc: clearBank ? "" : form.bankIfsc,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "The outlab could not be saved.");
      return;
    }
    onClose();
    if (!item && res.data?.id) onCreated(res.data.id, form.n.trim());
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm font-semibold">
        Outlab name
        <input required maxLength={200} value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value })} className={INPUT_CLS} />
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
        <input required maxLength={100} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={INPUT_CLS} />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        State
        <select value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className={INPUT_CLS}>
          {states.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
        Accreditation
        <input required maxLength={100} value={form.ac} onChange={(e) => setForm({ ...form, ac: e.target.value })} className={INPUT_CLS} />
      </label>

      <fieldset className="grid grid-cols-1 gap-3 rounded-lg border border-[#E5E7EC] p-3 sm:col-span-2 sm:grid-cols-2">
        <legend className="px-1 text-sm font-bold text-[#0C1B42]">Bank account for payouts (optional)</legend>
        <label className="grid gap-1 text-sm font-semibold">
          Account holder name
          <input
            maxLength={150}
            disabled={clearBank}
            value={form.bankAccountName}
            onChange={(e) => setForm({ ...form, bankAccountName: e.target.value })}
            className={INPUT_CLS}
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Account number
          <input
            inputMode="numeric"
            autoComplete="off"
            maxLength={18}
            disabled={clearBank}
            value={form.bankAccountNumber}
            onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value.replace(/\D+/g, "") })}
            placeholder={hasStoredAccount ? `${item?.bankAccountMasked} (leave empty to keep)` : "9-18 digits"}
            className={INPUT_CLS}
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          IFSC
          <input
            maxLength={11}
            disabled={clearBank}
            value={form.bankIfsc}
            onChange={(e) => setForm({ ...form, bankIfsc: e.target.value.toUpperCase().replace(/\s+/g, "") })}
            placeholder="SBIN0001234"
            className={`${INPUT_CLS} font-mono uppercase`}
          />
        </label>
        {hasStoredAccount && (
          <label className="inline-flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={clearBank} onChange={(e) => setClearBank(e.target.checked)} />
            Remove the saved bank details
          </label>
        )}
      </fieldset>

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
