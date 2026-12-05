import { Suspense } from "react";
import QRCode from "qrcode";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import PrintButton from "@/components/PrintButton";
import { ensureStaffQr, QR_PREFIX, TRACKED_ROLES } from "@/lib/staffGate";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const user = await requireUser("proprietor", "admin");
  const cards = await withTenant(user.schoolId, async (c) => {
    const s = await c.query<{ id: string; full_name: string; role: string }>(
      "select id, full_name, role from users where role = any($1) and is_active order by full_name", [TRACKED_ROLES]
    );
    const out = [];
    for (const p of s.rows) {
      const code = await ensureStaffQr(c, user.schoolId, p.id);
      out.push({ ...p, svg: await QRCode.toString(QR_PREFIX + code, { type: "svg", margin: 1, width: 160 }) });
    }
    return out;
  });
  return (
    <>
      <div className="flex items-center justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Staff QR cards</h1>
          <p className="text-sm text-neutral-500">Print and cut out. Each card is personal. Keep the codes private.</p>
        </div>
        <PrintButton />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.id} className="break-inside-avoid rounded-lg border border-neutral-300 bg-white p-3 text-center">
            <div className="mx-auto w-40" dangerouslySetInnerHTML={{ __html: c.svg }} />
            <p className="mt-1 font-semibold">{c.full_name}</p>
            <p className="text-xs capitalize text-neutral-500">{c.role} · {user.schoolName}</p>
          </div>
        ))}
      </div>
    </>
  );
}
