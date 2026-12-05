import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { withTenant } from "@/lib/db";
import { addDays, lagosToday, prettyDate } from "@/lib/dates";
import ActionForm from "@/components/ActionForm";
import { badge, btnDanger, btnPrimary, btnSmall, card, input, label } from "@/lib/ui";
import { addDutyType, cancelDuty, decideSwap, generateDuties, requestSwap, setPool } from "./actions";

type Type = { id: string; name: string; per_day: number };
type Person = { id: string; full_name: string };
type Duty = { id: string; duty_type_id: string; type: string; user_id: string; who: string; d: string; status: string; swap_id: string | null };
type Swap = { id: string; type: string; d: string; requester: string; target: string };

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const user = await requireUser("proprietor", "admin", "teacher");
  const manage = can(user, "roster:manage");
  const today = lagosToday();

  const d = await withTenant(user.schoolId, async (c) => {
    const types = (await c.query<Type>("select id, name, per_day from duty_types where is_active order by name")).rows;
    const staff = (await c.query<Person>("select id, full_name from users where role in ('teacher','admin') and is_active order by full_name")).rows;
    const pools = (await c.query<{ duty_type_id: string; user_id: string }>("select duty_type_id, user_id from duty_pool")).rows;
    const duties = (
      await c.query<Duty>(
        `select a.id, a.duty_type_id, t.name as type, a.user_id, u.full_name as who, to_char(a.on_date,'YYYY-MM-DD') as d, a.status,
                (select s.id from duty_swap_requests s where s.assignment_id = a.id and s.status = 'pending') as swap_id
         from duty_assignments a join duty_types t on t.id = a.duty_type_id join users u on u.id = a.user_id
         where a.on_date >= $1 and a.status <> 'cancelled' order by a.on_date, t.name, u.full_name limit 300`,
        [today]
      )
    ).rows;
    const swaps = manage
      ? (
          await c.query<Swap>(
            `select s.id, t.name as type, to_char(a.on_date,'YYYY-MM-DD') as d, r.full_name as requester, g.full_name as target
             from duty_swap_requests s join duty_assignments a on a.id = s.assignment_id join duty_types t on t.id = a.duty_type_id
             join users r on r.id = s.requester_id join users g on g.id = s.target_id where s.status = 'pending' order by a.on_date`
          )
        ).rows
      : [];
    return { types, staff, pools, duties, swaps };
  });

  const mine = d.duties.filter((x) => x.user_id === user.userId);

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Duty roster</h1>
        <p className="text-sm text-neutral-500">Assembly, gate and other duties, rotated fairly through the staff who take part.</p>
      </div>

      {mine.length > 0 && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-base font-semibold">My duties</h2>
          <ul className="space-y-2 text-sm">
            {mine.slice(0, 12).map((x) => {
              const pool = d.pools.filter((p) => p.duty_type_id === x.duty_type_id && p.user_id !== user.userId).map((p) => p.user_id);
              const options = d.staff.filter((s) => pool.includes(s.id));
              return (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span><strong>{prettyDate(x.d)}</strong> · {x.type}{x.status === "swapped" && <span className={`${badge} ml-1`}>Swapped in</span>}</span>
                  {x.swap_id ? (
                    <span className={`${badge} bg-amber-50 text-amber-800`}>Swap waiting for approval</span>
                  ) : (
                    <ActionForm action={requestSwap} className="flex gap-2">
                      <input type="hidden" name="assignment_id" value={x.id} />
                      <select name="target_id" required defaultValue="" aria-label={`Swap ${x.type} on ${x.d} with`} className={`${input} py-1 text-sm`}>
                        <option value="" disabled>Swap with…</option>
                        {options.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
                      </select>
                      <button className={btnSmall}>Ask to swap</button>
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {manage && d.swaps.length > 0 && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-base font-semibold">Swaps to approve</h2>
          <ul className="space-y-2 text-sm">
            {d.swaps.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{s.requester} → {s.target} · {s.type} on {prettyDate(s.d)}</span>
                <span className="flex gap-2">
                  <ActionForm action={decideSwap}><input type="hidden" name="request_id" value={s.id} /><input type="hidden" name="decision" value="approve" /><button className={btnSmall}>Approve</button></ActionForm>
                  <ActionForm action={decideSwap}><input type="hidden" name="request_id" value={s.id} /><input type="hidden" name="decision" value="decline" /><button className={btnDanger}>Decline</button></ActionForm>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={`${card} space-y-2`}>
        <h2 className="text-base font-semibold">Coming up</h2>
        {d.duties.length === 0 ? (
          <p className="text-sm text-neutral-500">Nothing rostered yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {d.duties.slice(0, 60).map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span><strong>{prettyDate(x.d)}</strong> · {x.type} · {x.who}</span>
                {manage && (
                  <ActionForm action={cancelDuty} confirm={`Cancel ${x.who}'s ${x.type} duty on ${prettyDate(x.d)}?`}>
                    <input type="hidden" name="assignment_id" value={x.id} />
                    <button className={btnDanger}>Cancel</button>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {manage && (
        <>
          {d.types.map((t) => (
            <section key={t.id} className={`${card} space-y-3`}>
              <h2 className="text-base font-semibold">{t.name} <span className="text-sm font-normal text-neutral-500">· {t.per_day} per day</span></h2>
              <ActionForm action={setPool} className="space-y-2">
                <input type="hidden" name="duty_type_id" value={t.id} />
                <p className="text-sm font-medium">Who takes part</p>
                <div className="grid gap-1 sm:grid-cols-3">
                  {d.staff.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="user_id" value={s.id} defaultChecked={d.pools.some((p) => p.duty_type_id === t.id && p.user_id === s.id)} />
                      {s.full_name}
                    </label>
                  ))}
                </div>
                <button className={btnSmall}>Save people</button>
              </ActionForm>
              <ActionForm action={generateDuties} className="flex flex-wrap items-end gap-2 border-t border-neutral-100 pt-3">
                <input type="hidden" name="duty_type_id" value={t.id} />
                <label className={label}>From<input name="from" type="date" required defaultValue={today} min={today} className={`${input} mt-1`} /></label>
                <label className={label}>To<input name="to" type="date" required defaultValue={addDays(today, 27)} className={`${input} mt-1`} /></label>
                <button className={btnPrimary}>Generate roster</button>
              </ActionForm>
            </section>
          ))}
          <ActionForm action={addDutyType} resetOnSuccess className={`${card} flex flex-wrap items-end gap-2`}>
            <label className={label}>New duty<input name="name" required maxLength={60} placeholder="Assembly" className={`${input} mt-1`} /></label>
            <label className={label}>People per day<input name="per_day" type="number" min={1} max={10} defaultValue={1} className={`${input} mt-1 w-24`} /></label>
            <button className={btnPrimary}>Add duty</button>
          </ActionForm>
        </>
      )}
    </>
  );
}
