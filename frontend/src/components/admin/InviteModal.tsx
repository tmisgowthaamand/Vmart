"use client";

import React, { useState } from "react";
import { formatDateTime } from "@/lib/format";
import { useVMart } from "@/lib/store";
import { PasswordInvite } from "@/types/vmart";
import { Modal } from "../SharedUI";
import { CANCEL_BTN_CLS, FormError, NAVY_BTN_CLS } from "./adminUi";

export interface InviteTarget {
  kind: "lab" | "outlab";
  id: string;
  name: string;
  /** True right after the lab/outlab was created. */
  isNew?: boolean;
}

/** Shows an invite link once, with Copy and expiry. */
export function InviteLinkBox({ invite }: { invite: PasswordInvite }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite.inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="grid gap-2 rounded-lg border border-[#E5CE8E] bg-[#FFF8E8] p-3">
      <span className="text-[13px] text-[#0C1B42]">
        User ID <b className="font-mono">{invite.userCode}</b> · expires {formatDateTime(new Date(invite.expiresAtUtc).getTime())}
      </span>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          readOnly
          value={invite.inviteUrl}
          aria-label="Invite link"
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-[40px] w-full min-w-0 rounded-lg border border-[var(--line)] bg-white px-3 font-mono text-xs"
        />
        <button type="button" onClick={() => void copy()} className={NAVY_BTN_CLS}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/**
 * Create a password-setup invite for a lab or outlab user. The raw link is
 * returned once by the API; it is not stored in the browser.
 */
export function InviteModal({ target, onClose }: { target: InviteTarget | null; onClose: () => void }) {
  const { inviteLabUser, inviteOutlabUser } = useVMart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<PasswordInvite | null>(null);

  const close = () => {
    setInvite(null);
    setError(null);
    onClose();
  };

  const create = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    const res = target.kind === "lab" ? await inviteLabUser(target.id) : await inviteOutlabUser(target.id);
    setBusy(false);
    if (res.ok && res.data) setInvite(res.data);
    else setError(res.error || "The invite could not be created.");
  };

  return (
    <Modal open={!!target} onClose={close} title={target ? `Sign-in invite: ${target.name}` : ""}>
      {target && (
        <div className="grid gap-3 text-sm">
          {!invite ? (
            <>
              <p className="text-[#4F5870]">
                {target.isNew
                  ? `${target.kind === "lab" ? "Lab" : "Outlab"} added. Create an invite link now so the user can set a password and sign in.`
                  : "Create a new invite link. The user opens it to set a password. Any earlier unused invite for this user stops working."}
              </p>
              <FormError msg={error} />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void create()} className={NAVY_BTN_CLS}>
                  {busy ? "Creating…" : "Create invite link"}
                </button>
                <button type="button" onClick={close} className={CANCEL_BTN_CLS}>
                  {target.isNew ? "Later" : "Cancel"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="font-semibold text-[#B3202C]">
                This link is shown only once. Copy it now and send it to the user privately.
              </p>
              <InviteLinkBox invite={invite} />
              <div>
                <button type="button" onClick={close} className={CANCEL_BTN_CLS}>
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
