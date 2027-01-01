"use client";

import React, { useState } from "react";
import { validateCsvFile } from "@/lib/files";
import { useVMart } from "@/lib/store";
import { ImportResult } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { CANCEL_BTN_CLS, FormError, INPUT_CLS, SAVE_BTN_CLS } from "./adminUi";

export interface CsvImportTarget {
  kind: "mat" | "test";
  /** Pre-selected outlab for test imports. */
  outlabId: string;
}

export function CsvImportModal({ target, onClose }: { target: CsvImportTarget | null; onClose: () => void }) {
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={target?.kind === "test" ? "Import tests/services CSV" : "Import materials CSV"}
    >
      {target && <CsvImportForm key={`${target.kind}-${target.outlabId}`} target={target} onClose={onClose} />}
    </Modal>
  );
}

function CsvImportForm({ target, onClose }: { target: CsvImportTarget; onClose: () => void }) {
  const { outs, importMaterialsCsv, importTestsCsv, downloadCsvTemplate } = useVMart();
  const [file, setFile] = useState<File | null>(null);
  const [outlabId, setOutlabId] = useState(target.outlabId || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return setError("Choose a CSV file.");
    const err = validateCsvFile(file);
    if (err) return setError(err);
    if (target.kind === "test" && !outlabId) return setError("Choose the outlab for the imported tests.");
    setBusy(true);
    setError(null);
    setResult(null);
    const res = target.kind === "mat" ? await importMaterialsCsv(file) : await importTestsCsv(outlabId, file, true);
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Import failed.");
      return;
    }
    // Keep the result visible when the server has something to say (e.g. BC-15:
    // stock in the file is not applied to existing materials).
    if (!res.data.errors?.length && res.data.skipped === 0 && !res.data.message) {
      onClose();
      return;
    }
    setResult(res.data);
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3">
      {target.kind === "test" && (
        <label className="grid gap-1 text-sm font-semibold">
          Outlab
          <select required value={outlabId} onChange={(e) => setOutlabId(e.target.value)} className={INPUT_CLS}>
            <option value="">Choose outlab</option>
            {outs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.n}, {o.city}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="grid gap-1 text-sm font-semibold">
        CSV file made from the template (max 10 MB)
        <input
          required
          name="csvFile"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0] || null;
            setFile(f);
            setResult(null);
            setError(f ? validateCsvFile(f) : null);
          }}
          className="rounded-lg border border-[var(--line)] p-2 font-normal"
        />
      </label>
      <button
        type="button"
        onClick={() => void downloadCsvTemplate(target.kind === "mat" ? "materials" : "tests")}
        className="justify-self-start text-sm font-semibold text-[#1E3A6D] underline underline-offset-2 cursor-pointer"
      >
        Download the CSV template
      </button>
      <FormError msg={error} />
      {result && (
        <div className="grid gap-2 rounded-lg border border-[#E5CE8E] bg-[#FFF8E8] p-3 text-sm">
          <b className="text-[#0C1B42]">
            {result.message || `${result.imported} imported, ${result.skipped} skipped.`}
          </b>
          {target.kind === "mat" && (
            <small className="text-[#5C4A1E]">
              Stock in the file is used only for new materials. To change the stock of an existing material use Edit
              material &gt; Add / remove (+/-).
            </small>
          )}
          {result.errors.length > 0 && (
            <ul className="max-h-56 list-disc overflow-y-auto pl-5 text-[13px] text-[#8A2A2A]">
              {result.errors.map((er, i) => (
                <li key={`${er.row}-${i}`}>
                  Row {er.row}: {er.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={SAVE_BTN_CLS}>
          {busy ? "Importing…" : "Import"}
        </button>
        <button type="button" disabled={busy} onClick={onClose} className={CANCEL_BTN_CLS}>
          {result ? "Close" : "Cancel"}
        </button>
      </div>
    </form>
  );
}
