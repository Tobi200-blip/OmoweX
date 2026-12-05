import { Suspense } from "react";
import QRCode from "qrcode";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { card } from "@/lib/ui";
import { ensureStaffQr, QR_PREFIX } from "@/lib/staffGate";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const user = await requireUser("teacher", "admin");
  const code = await withTenant(user.schoolId, (c) => ensureStaffQr(c, user.schoolId, user.userId));
  const svg = await QRCode.toString(QR_PREFIX + code, { type: "svg", margin: 1, width: 240 });
  return (
    <div className={`${card} mx-auto max-w-xs space-y-2 text-center`}>
      <h1 className="text-xl font-semibold">My gate QR</h1>
      <div className="mx-auto w-60" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="font-medium">{user.fullName}</p>
      <p className="text-sm text-neutral-500">Show this at the school gate to sign in and out. Don&apos;t share it.</p>
    </div>
  );
}
