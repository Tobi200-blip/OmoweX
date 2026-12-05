"use client";
import { useActionState, useState } from "react";
import { btnSmall } from "@/lib/ui";
import type { FormState } from "@/lib/form";
import { inviteParent } from "../../invite-actions";

/** Makes a PIN invite link and keeps it on screen (a toast would vanish before it could be copied). */
export default function ParentInvite({ userId, pinSet }: { userId: string; pinSet: boolean }) {
  const [copied, setCopied] = useState(false);
  const [state, action, pending] = useActionState(async (p: FormState, fd: FormData) => {
    setCopied(false);
    return inviteParent(p, fd);
  }, {} as FormState);
  const link = state.message?.match(/https?:\/\/\S+/)?.[0];

  return (
    <div className="space-y-2">
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="user_id" value={userId} />
        <button className={btnSmall} disabled={pending}>
          {pending ? "Making link..." : pinSet ? "Reset PIN (new link)" : "Invite with phone and PIN"}
        </button>
        <span className="text-xs text-neutral-500">{pinSet ? "PIN is set." : "Free. No SMS needed."}</span>
      </form>
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      {link && (
        <div className="space-y-1 rounded-lg bg-brand-50 p-3 text-sm">
          <p className="text-neutral-700">Send this link to the parent. It works once and expires in 7 days.</p>
          <div className="flex gap-2">
            <input readOnly value={link} aria-label="Invite link" className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs" onFocus={(e) => e.currentTarget.select()} />
            <button
              type="button"
              className={btnSmall}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                } catch {
                  /* selecting the text works as a fallback */
                }
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
