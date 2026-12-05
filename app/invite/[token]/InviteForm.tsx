"use client";
import ActionForm from "@/components/ActionForm";
import { btnPrimary, input, label } from "@/lib/ui";
import { acceptInvite } from "./actions";

export default function InviteForm({ token }: { token: string }) {
  return (
    <ActionForm action={acceptInvite.bind(null, token)} className="space-y-4">
      <label className={label}>
        Choose a 6-digit PIN
        <input name="pin" type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="new-password" className={`${input} mt-1 tracking-[0.4em]`} />
      </label>
      <label className={label}>
        Type it again
        <input name="confirm" type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="new-password" className={`${input} mt-1 tracking-[0.4em]`} />
      </label>
      <button className={`${btnPrimary} w-full py-2.5`}>Save PIN and sign in</button>
    </ActionForm>
  );
}
