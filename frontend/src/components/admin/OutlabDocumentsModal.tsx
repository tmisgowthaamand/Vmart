"use client";

// Outlab documents (agreement, NABL/CAP certificates): list, upload, download, delete.

import React, { useEffect, useState } from "react";
import { OUTLAB_DOCUMENT_TYPES } from "@/lib/constants";
import { validateDocumentFile } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { Outlab, OutlabDocument, OutlabDocumentType } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { CANCEL_BTN_CLS, FormError, INPUT_CLS, OUTLINE_BTN_CLS, SAVE_BTN_CLS } from "./adminUi";

export function OutlabDocumentsModal({ outlab, onClose }: { outlab: Outlab | null; onClose: () => void }) {
  return (
    <Modal open={!!outlab} onClose={onClose} title={outlab ? `Documents: ${outlab.n}` : ""}>
      {outlab && <DocumentsPanel key={outlab.id} outlab={outlab} onClose={onClose} />}
    </Modal>
  );
}

const typeLabel = (t: string) => OUTLAB_DOCUMENT_TYPES.find((x) => x.id === t)?.label || t;

function DocumentsPanel({ outlab, onClose }: { outlab: Outlab; onClose: () => void }) {
  const { listOutlabDocuments, uploadOutlabDocument, deleteOutlabDocument, downloadOutlabDocument } = useVMart();
  const [docs, setDocs] = useState<OutlabDocument[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [type, setType] = useState<OutlabDocumentType>("Agreement");
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const load = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await listOutlabDocuments(outlab.id);
      if (!alive) return;
      if (res.ok) {
        setDocs(res.data || []);
        setLoadError(null);
      } else {
        setDocs([]);
        setLoadError(res.error || "Documents could not be loaded.");
      }
    })();
    return () => {
      alive = false;
    };
    // listOutlabDocuments is recreated on every store render; the outlab id and reloadKey are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlab.id, reloadKey]);

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return setError("Choose a file.");
    const err = validateDocumentFile(file);
    if (err) return setError(err);
    setBusy(true);
    setError(null);
    const res = await uploadOutlabDocument(outlab.id, {
      type,
      title: title.trim() || undefined,
      expiresOn: expiresOn || undefined,
      file,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "The document could not be uploaded.");
      return;
    }
    setTitle("");
    setExpiresOn("");
    setFile(null);
    (e.target as HTMLFormElement).reset();
    load();
  };

  const remove = async (d: OutlabDocument) => {
    if (!window.confirm(`Delete "${d.title || d.fileName}"?`)) return;
    setBusy(true);
    const res = await deleteOutlabDocument(outlab.id, d.id);
    setBusy(false);
    if (res.ok) load();
    else setError(res.error || "The document could not be deleted.");
  };

  return (
    <div className="grid gap-4 text-sm">
      {docs === null ? (
        <p className="text-[#5F6678]">Loading documents…</p>
      ) : loadError ? (
        <FormError msg={loadError} />
      ) : docs.length === 0 ? (
        <p className="text-[#5F6678]">No documents uploaded yet.</p>
      ) : (
        <ul className="grid gap-2">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EC] p-3">
              <div className="min-w-0">
                <b className="block text-[#0C1B42]">{d.title || typeLabel(d.type)}</b>
                <small className="block text-[#5F6678]">
                  {typeLabel(d.type)} · {d.fileName} · {Math.max(1, Math.round(d.sizeBytes / 1024))} KB · uploaded{" "}
                  {formatDate(new Date(d.uploadedAtUtc).getTime())}
                  {d.expiresOnUtc ? ` · expires ${formatDate(new Date(d.expiresOnUtc).getTime())}` : ""}
                </small>
                {d.isExpired && <small className="font-semibold text-[#B3202C]">Expired</small>}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void downloadOutlabDocument(outlab.id, d.id, d.fileName)}
                  className={OUTLINE_BTN_CLS}
                >
                  Download
                </button>
                <button type="button" disabled={busy} onClick={() => void remove(d)} className={CANCEL_BTN_CLS}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => void upload(e)} className="grid grid-cols-1 gap-3 rounded-lg border border-[#E5E7EC] p-3 sm:grid-cols-2">
        <b className="text-[#0C1B42] sm:col-span-2">Upload a document</b>
        <label className="grid gap-1 font-semibold">
          Type
          <select value={type} onChange={(e) => setType(e.target.value as OutlabDocumentType)} className={INPUT_CLS}>
            {OUTLAB_DOCUMENT_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 font-semibold">
          Title (optional)
          <input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={INPUT_CLS} />
        </label>
        <label className="grid gap-1 font-semibold">
          Expires on (optional)
          <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className={INPUT_CLS} />
        </label>
        <label className="grid gap-1 font-semibold">
          File (PDF, JPG or PNG, up to 10 MB)
          <input
            required
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setFile(f);
              setError(f ? validateDocumentFile(f) : null);
            }}
            className="rounded-lg border border-[var(--line)] p-2 font-normal"
          />
        </label>
        <FormError msg={error} />
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" disabled={busy} className={SAVE_BTN_CLS}>
            {busy ? "Uploading…" : "Upload"}
          </button>
          <button type="button" disabled={busy} onClick={onClose} className={CANCEL_BTN_CLS}>
            Close
          </button>
        </div>
      </form>
    </div>
  );
}
