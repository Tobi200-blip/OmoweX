import { Suspense } from "react";
import { pool } from "@/lib/db";
import { hashToken } from "@/lib/pin";
import { Wordmark } from "@/components/Logo";
import { card } from "@/lib/ui";
import InviteForm from "./InviteForm";

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Loading…</p>}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { rows } = await pool.query("select i_name, i_school from invite_lookup($1)", [hashToken(token)]);
  const inv = rows[0];

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-50 to-white px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Wordmark className="text-5xl" />
        </div>
        {inv ? (
          <div className={`${card} space-y-4`}>
            <div>
              <h1 className="text-xl font-semibold">Welcome, {inv.i_name}</h1>
              <p className="text-sm text-neutral-600">
                {inv.i_school} has set up your parent account. Choose a 6-digit PIN. From now on you sign in with your
                phone number and this PIN.
              </p>
            </div>
            <InviteForm token={token} />
          </div>
        ) : (
          <div className={`${card} space-y-2`}>
            <h1 className="text-xl font-semibold">This link can&apos;t be used</h1>
            <p className="text-sm text-neutral-600">It has expired or was already used. Ask your school office for a new link.</p>
          </div>
        )}
      </div>
    </main>
  );
}
