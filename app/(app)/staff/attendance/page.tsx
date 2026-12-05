import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { lagosToday, prettyDate } from "@/lib/dates";
import { schoolDays } from "@/lib/calendar";
import ActionForm from "@/components/ActionForm";
import { badge, btnPrimary, btnSmall, card, input, label } from "@/lib/ui";
import { lagosTime, loadRules, TRACKED_ROLES } from "@/lib/staffGate";
import Scanner from "./Scanner";
import { manualStaff, saveRules } from "./actions";
import Link from "next/link";

type Row = {
  id: string; full_name: string; role: string; created: string;
  sign_in_at: string | null; sign_out_at: string | null; status: string | null; method: string | null; reason: string | null;
};
type Month = { id: string; full_name: string; present: number; late: number; manual: number; expected: number };

export default function Page({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireUser("proprietor", "admin");
  const today = lagosToday();
  const sp = await searchParams;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);
  const from = `${month}-01`;
  const next = new Date(`${from}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const monthEnd = new Date(next.getTime() - 86400000).toISOString().slice(0, 10);
  const to = monthEnd < today ? monthEnd : today;

  const data = await withTenant(user.schoolId, async (c) => {
    const rules = await loadRules(c);
    const todayRows = (
      await c.query<Row>(
        `select u.id, u.full_name, u.role, to_char(u.created_at at time zone 'Africa/Lagos', 'YYYY-MM-DD') as created,
                a.sign_in_at, a.sign_out_at, a.status, a.method, a.reason
         from users u left join staff_attendance a on a.user_id = u.id and a.date = $1
         where u.role = any($2) and u.is_active order by u.full_name`,
        [today, TRACKED_ROLES]
      )
    ).rows;
    const days = await schoolDays(c, from, to);
    const open = days.includes(today);
    const att = (
      await c.query<{ user_id: string; date: string; status: string; method: string }>(
        `select user_id, to_char(date, 'YYYY-MM-DD') as date, status, method from staff_attendance where date between $1 and $2 and sign_in_at is not null`,
        [from, to]
      )
    ).rows;
    const months: Month[] = todayRows.map((s) => {
      const mine = att.filter((a) => a.user_id === s.id);
      const expected = days.filter((d) => d >= s.created).length;
      const presentDays = new Set(mine.map((a) => a.date));
      return {
        id: s.id, full_name: s.full_name,
        present: presentDays.size,
        late: mine.filter((a) => a.status === "late").length,
        manual: mine.filter((a) => a.method === "manual").length,
        expected,
      };
    });
    return { rules, todayRows, open, months };
  });

  const { rules, todayRows, open, months } = data;
  const inCount = todayRows.filter((r) => r.sign_in_at).length;
  const lateCount = todayRows.filter((r) => r.status === "late" && r.sign_in_at).length;
  const manualCount = todayRows.filter((r) => r.method === "manual" && r.sign_in_at).length;
  const missing = todayRows.filter((r) => !r.sign_in_at);

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Staff gate attendance</h1>
        <p className="text-sm text-neutral-500">
          {prettyDate(today)}. {open ? `Expected at ${rules.start_time}, late after ${rules.grace_minutes} minutes' grace.` : "The school is closed today."}{" "}
          <Link href="/staff/attendance/cards" className="underline">Print staff QR cards</Link>
        </p>
      </div>

      <section className={`${card} space-y-3`}>
        <h2 className="text-base font-semibold">Scan at the gate</h2>
        <Scanner />
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Signed in", inCount], ["Late", lateCount], ["Not in yet", open ? missing.length : 0], ["Signed by hand", manualCount]].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border border-neutral-200 bg-white p-3">
            <p className="text-2xl font-semibold">{v}</p>
            <p className="text-xs text-neutral-500">{l}</p>
          </div>
        ))}
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-base font-semibold">Today</h2>
        <ul className="divide-y divide-neutral-100 text-sm">
          {todayRows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-medium">{r.full_name}</span>
              <span className="flex flex-wrap items-center gap-1 text-neutral-600">
                {r.sign_in_at ? (
                  <>
                    in {lagosTime(r.sign_in_at)}{r.sign_out_at ? `, out ${lagosTime(r.sign_out_at)}` : ""}
                    {r.status === "late" && <span className={`${badge} bg-amber-50 text-amber-800`}>Late</span>}
                    {r.method === "manual" && <span className={badge} title={r.reason ?? ""}>By hand</span>}
                  </>
                ) : (
                  <span className="text-neutral-400">{open ? "Not in yet" : "-"}</span>
                )}
              </span>
            </li>
          ))}
          {todayRows.length === 0 && <li className="py-2 text-neutral-500">No teachers or admins yet.</li>}
        </ul>

        <ActionForm action={manualStaff} resetOnSuccess className="space-y-2 border-t border-neutral-100 pt-3">
          <p className="text-sm font-medium">Sign in or out by hand</p>
          <div className="grid gap-2 sm:grid-cols-4">
            <select name="user_id" required aria-label="Staff member" className={input} defaultValue="">
              <option value="" disabled>Staff member</option>
              {todayRows.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
            </select>
            <select name="kind" aria-label="Sign in or out" className={input} defaultValue="in">
              <option value="in">Sign in</option>
              <option value="out">Sign out</option>
            </select>
            <input name="reason" required minLength={5} maxLength={200} placeholder="Reason (recorded)" aria-label="Reason" className={`${input} sm:col-span-2`} />
          </div>
          <button className={btnSmall}>Record by hand</button>
        </ActionForm>
      </section>

      <section className={`${card} space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Month summary ({month})</h2>
          <form className="flex gap-2">
            <input type="month" name="month" defaultValue={month} aria-label="Month" className={`${input} py-1`} />
            <button className={btnSmall}>Go</button>
          </form>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-neutral-500"><tr><th className="py-1">Name</th><th>Days in</th><th>Absent</th><th>Late</th><th>By hand</th></tr></thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.id} className="border-t border-neutral-100">
                  <td className="py-1.5 font-medium">{m.full_name}</td>
                  <td>{m.present} / {m.expected}</td>
                  <td className={m.expected - m.present > 0 ? "text-red-700" : ""}>{Math.max(0, m.expected - m.present)}</td>
                  <td>{m.late}</td>
                  <td>{m.manual}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ActionForm action={saveRules} className={`${card} flex flex-wrap items-end gap-3`}>
        <label className={label}>Start time<input name="start_time" type="time" required defaultValue={rules.start_time} className={`${input} mt-1`} /></label>
        <label className={label}>Grace (minutes)<input name="grace_minutes" type="number" min={0} max={120} required defaultValue={rules.grace_minutes} className={`${input} mt-1`} /></label>
        <button className={btnPrimary}>Save rules</button>
      </ActionForm>
    </>
  );
}
