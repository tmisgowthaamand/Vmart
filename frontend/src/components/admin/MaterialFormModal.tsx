"use client";

import React, { useState } from "react";
import { CATEGORIES } from "@/lib/constants";
import { materialPhotoPath, useAuthedImage, validatePhotoFile } from "@/lib/files";
import { resolveMaterialPhoto } from "@/lib/materialPhotos";
import { useVMart } from "@/lib/store";
import { Material } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { CANCEL_BTN_CLS, FormError, INPUT_CLS, SAVE_BTN_CLS, validateHsn } from "./adminUi";

const MAX_PHOTOS = 5;

export function MaterialFormModal({
  open,
  item,
  onClose,
}: {
  open: boolean;
  item?: Material;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={item ? "Edit material" : "Add material"}>
      {open && <MaterialForm key={item?.id || "new"} item={item} onClose={onClose} />}
    </Modal>
  );
}

/** One server photo (authed image). */
function ServerPhoto({
  materialId,
  photoId,
  index,
  onRemove,
  disabled,
}: {
  materialId: string;
  photoId: string;
  index: number;
  onRemove: () => void;
  disabled: boolean;
}) {
  const src = useAuthedImage(materialPhotoPath("admin", materialId, photoId));
  return (
    <div className="grid justify-items-center gap-1">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`Photo ${index + 1}`} className="h-14 w-14 rounded-lg border border-[var(--line)] object-contain" />
      ) : (
        <span className="grid h-14 w-14 place-items-center rounded-lg border border-[var(--line)] text-[10px] text-[var(--soft)]">
          Loading
        </span>
      )}
      <button type="button" disabled={disabled} onClick={onRemove} className="text-xs text-[var(--bad)] cursor-pointer disabled:opacity-50">
        Remove
      </button>
    </div>
  );
}

/** A picked file waiting for upload (object URL preview, revoked on unmount/removal). */
function PendingPhoto({ file, onRemove, disabled }: { file: File; onRemove: () => void; disabled: boolean }) {
  // The object URL lives only until the preview has loaded (or the element is removed).
  const attach = (el: HTMLImageElement | null) => {
    if (!el) return;
    const url = URL.createObjectURL(file);
    const release = () => URL.revokeObjectURL(url);
    el.onload = release;
    el.onerror = release;
    el.src = url;
    return release;
  };
  return (
    <div className="grid justify-items-center gap-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={attach} alt={file.name} className="h-14 w-14 rounded-lg border border-dashed border-[#BA8835] object-contain" />
      <span className="text-[10px] text-[#8A6116]">Not uploaded</span>
      <button type="button" disabled={disabled} onClick={onRemove} className="text-xs text-[var(--bad)] cursor-pointer disabled:opacity-50">
        Remove
      </button>
    </div>
  );
}

function MaterialForm({ item, onClose }: { item?: Material; onClose: () => void }) {
  const { mats, gstSlabs, saveMaterial, uploadMaterialPhoto, deleteMaterialPhoto, refresh } = useVMart();
  // After the first successful save of a NEW material, further saves update it.
  const [savedId, setSavedId] = useState<string | null>(item?.id || null);
  const live = savedId ? mats.find((m) => m.id === savedId) : undefined;
  const base = live || item;

  const [form, setForm] = useState({
    n: item?.n || "",
    c: item?.c || "blood",
    pk: item?.pk || "",
    hsn: item?.hsn || "",
    p: item ? String(item.p) : "",
    g: item?.g ?? 5,
    st: item ? String(item.st) : "0",
  });
  const [stockMode, setStockMode] = useState<"absolute" | "adjust">("absolute");
  const [stockDelta, setStockDelta] = useState("");
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  const serverPhotoIds = base?.photoIds || [];
  const slotsLeft = Math.max(0, MAX_PHOTOS - serverPhotoIds.length - pending.length);
  const fallbackPhoto = serverPhotoIds.length === 0 && base ? resolveMaterialPhoto(base.id, base.n) : null;
  // Legacy rates (12/28) can be kept unchanged on update; new values must be a current slab.
  const gstOptions = Array.from(new Set([...gstSlabs, ...(item && !gstSlabs.includes(item.g) ? [item.g] : [])])).sort((a, b) => a - b);

  const pickFiles = (files: File[]) => {
    const next = [...pending];
    const problems: string[] = [];
    for (const f of files) {
      if (next.length + serverPhotoIds.length >= MAX_PHOTOS) {
        problems.push(`Up to ${MAX_PHOTOS} photos per material.`);
        break;
      }
      const err = validatePhotoFile(f);
      if (err) problems.push(`${f.name}: ${err}`);
      else next.push(f);
    }
    setPending(next);
    setError(problems.length ? problems.join(" ") : null);
  };

  const removeServerPhoto = async (photoId: string) => {
    if (!savedId) return;
    if (!window.confirm("Remove this photo? Labs will no longer see it.")) return;
    setBusy(true);
    const res = await deleteMaterialPhoto(savedId, photoId);
    setBusy(false);
    if (!res.ok) setError(res.error || "The photo could not be removed.");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = Number(form.p);
    if (!(price > 0)) return setError("Price must be more than 0.");
    const hsnErr = validateHsn(form.hsn);
    if (hsnErr) return setError(hsnErr);
    const absStock = Math.floor(Number(form.st));
    if (stockMode === "absolute" && !(absStock >= 0)) return setError("Stock cannot be negative.");
    const delta = Math.trunc(Number(stockDelta) || 0);
    if (stockMode === "adjust" && base && base.st + delta < 0) {
      return setError(`Stock cannot go below 0 (current stock ${base.st}).`);
    }

    setBusy(true);
    setError(null);
    setStale(false);
    const res = await saveMaterial(
      savedId,
      {
        n: form.n,
        c: form.c,
        pk: form.pk,
        hsn: form.hsn,
        p: price,
        g: Number(form.g),
        // With an adjustment the server applies +/- to the CURRENT stock under a lock.
        st: stockMode === "adjust" && base ? base.st : absStock,
      },
      savedId
        ? { version: base?.version, stockAdjustment: stockMode === "adjust" && delta !== 0 ? delta : undefined }
        : undefined
    );
    if (!res.ok) {
      if (res.status === 409) {
        // BC-15: stale or missing version. Reload the list so the next save sends the new version.
        const msg = res.error || "Someone else changed this material. Reload it and enter your change again.";
        const reloaded = await refresh();
        setBusy(false);
        setStale(!reloaded.ok);
        setError(
          reloaded.ok
            ? `${msg} The latest values were loaded (current stock is shown above). Check your changes and save again.`
            : msg
        );
      } else {
        setBusy(false);
        setError(res.error || "The material could not be saved.");
      }
      return;
    }
    const id = savedId || res.data?.id || "";
    if (!savedId) setSavedId(id);
    setStockDelta("");
    setStockMode("absolute");

    // FA-01: upload the picked photos after the material exists.
    const failed: File[] = [];
    const messages: string[] = [];
    if (id) {
      for (const f of pending) {
        const up = await uploadMaterialPhoto(id, f);
        if (!up.ok) {
          failed.push(f);
          messages.push(`${f.name}: ${up.error || "upload failed"}`);
        }
      }
    }
    setPending(failed);
    setBusy(false);
    if (failed.length) {
      setError(`Material saved, but ${failed.length} photo(s) were not uploaded. ${messages.join(" ")}`);
      return;
    }
    onClose();
  };

  const reload = async () => {
    setBusy(true);
    const res = await refresh();
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Reload failed.");
      return;
    }
    setStale(false);
    setError("Reloaded. Check the values and save again.");
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {savedId && (
        <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
          Material code
          <input
            readOnly
            value={savedId}
            className="min-h-[42px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 font-[var(--font-mono)] text-sm font-semibold text-[var(--soft)]"
          />
        </label>
      )}
      <label className="grid gap-1 text-sm font-semibold">
        Material name
        <input required maxLength={200} value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value })} className={INPUT_CLS} />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Category
        <select value={form.c} onChange={(e) => setForm({ ...form, c: e.target.value })} className={INPUT_CLS}>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Pack size
        <input required maxLength={100} value={form.pk} onChange={(e) => setForm({ ...form, pk: e.target.value })} className={INPUT_CLS} />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        HSN code (4, 6 or 8 digits)
        <input
          inputMode="numeric"
          pattern="\d{4}(\d{2}){0,2}"
          maxLength={8}
          title="4, 6 or 8 digits"
          value={form.hsn}
          onChange={(e) => setForm({ ...form, hsn: e.target.value.replace(/\D+/g, "") })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Price without GST (₹)
        <input
          required
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          value={form.p}
          onChange={(e) => setForm({ ...form, p: e.target.value })}
          className={INPUT_CLS}
        />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        GST rate
        <select value={form.g} onChange={(e) => setForm({ ...form, g: Number(e.target.value) })} className={INPUT_CLS}>
          {gstOptions.map((g) => (
            <option key={g} value={g}>
              {g}%{!gstSlabs.includes(g) ? " (old rate)" : ""}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="grid gap-1 text-sm font-semibold sm:col-span-2">
        <legend className="mb-1">Stock{base ? ` (current ${base.st})` : ""}</legend>
        {savedId && (
          <div className="mb-1 flex flex-wrap gap-4 font-normal">
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" name="stockMode" checked={stockMode === "absolute"} onChange={() => setStockMode("absolute")} />
              Set stock to
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" name="stockMode" checked={stockMode === "adjust"} onChange={() => setStockMode("adjust")} />
              Add / remove (+/-)
            </label>
          </div>
        )}
        {stockMode === "absolute" ? (
          <input
            required
            type="number"
            min="0"
            step="1"
            aria-label="Stock"
            value={form.st}
            onChange={(e) => setForm({ ...form, st: e.target.value })}
            className={INPUT_CLS}
          />
        ) : (
          <input
            type="number"
            step="1"
            aria-label="Stock change"
            placeholder="e.g. 50 or -5"
            value={stockDelta}
            onChange={(e) => setStockDelta(e.target.value)}
            className={INPUT_CLS}
          />
        )}
        {stockMode === "adjust" && (
          <small className="font-normal text-[var(--soft)]">
            The change is applied to the latest stock on the server, so orders placed meanwhile are not lost.
          </small>
        )}
      </fieldset>

      <label className="grid gap-1 text-sm font-semibold sm:col-span-2">
        Photos (up to {MAX_PHOTOS}, JPG or PNG, 10 MB each)
        <input
          type="file"
          accept=".jpg,.jpeg,.png,image/jpeg,image/png"
          multiple
          disabled={busy || slotsLeft === 0}
          onChange={(e) => {
            pickFiles(Array.from(e.target.files || []));
            e.target.value = "";
          }}
          className="rounded-lg border border-[var(--line)] p-2 font-normal disabled:opacity-60"
        />
        <small className="font-normal text-[var(--soft)]">
          {pending.length > 0 ? "New photos are uploaded when you save." : `${slotsLeft} photo slot(s) left.`}
        </small>
      </label>
      {(serverPhotoIds.length > 0 || pending.length > 0 || fallbackPhoto) && (
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          {savedId &&
            serverPhotoIds.map((pid, idx) => (
              <ServerPhoto
                key={pid}
                materialId={savedId}
                photoId={pid}
                index={idx}
                disabled={busy}
                onRemove={() => void removeServerPhoto(pid)}
              />
            ))}
          {pending.map((f, idx) => (
            <PendingPhoto
              key={`${f.name}-${f.size}-${f.lastModified}-${idx}`}
              file={f}
              disabled={busy}
              onRemove={() => setPending((p) => p.filter((_, i) => i !== idx))}
            />
          ))}
          {fallbackPhoto && pending.length === 0 && (
            <div className="grid justify-items-center gap-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fallbackPhoto} alt="Default photo" className="h-14 w-14 rounded-lg border border-[var(--line)] object-contain opacity-80" />
              <span className="text-[10px] text-[var(--soft)]">Default photo</span>
            </div>
          )}
        </div>
      )}

      <FormError msg={error} />
      <div className="mt-2 flex flex-wrap gap-2 sm:col-span-2">
        <button type="submit" disabled={busy} className={SAVE_BTN_CLS}>
          {busy ? "Saving…" : "Save"}
        </button>
        {stale && (
          <button type="button" disabled={busy} onClick={() => void reload()} className={CANCEL_BTN_CLS}>
            Reload latest
          </button>
        )}
        <button type="button" disabled={busy} onClick={onClose} className={CANCEL_BTN_CLS}>
          Cancel
        </button>
      </div>
    </form>
  );
}
