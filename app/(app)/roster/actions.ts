"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { requireCan } from "@/lib/permissions";
import { withTenant } from "@/lib/db";
import { audit } from "@/lib/audit";
import { schoolDays } from "@/lib/calendar";
import { addDays, lagosToday, prettyDate } from "@/lib/dates";
import { notifyStaff } from "@/lib/notify";
import { generateRoster } from "@/lib/roster";
import { dbError, isValidDate, str, UUID_RE, type FormState } from "@/lib/form";

const done = (path = "/roster") => revalidatePath(path);

export async function addDutyType(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "roster:manage");
  const name = str(fd, "name");
  const perDay = Number(str(fd, "per_day") || "1");
  if (name.length < 2 || name.length > 60) return { error: "Give the duty a name, like Assembly or Gate." };
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > 10) return { error: "People per day must be 1 to 10." };
  try {
    await withTenant(user.schoolId, async (c) => {
      await c.query("insert into duty_types (school_id, name, per_day) values ($1, $2, $3)", [user.schoolId, name, perDay]);
      await audit(c, user, { action: "roster.type_add", summary: `Added duty: ${name}` });
    });
    done();
    return { message: `Added ${name}. Now choose who takes part.` };
  } catch (e) {
    return { error: dbError(e, { unique: "You already have a duty with that name." }) };
  }
}

export async function setPool(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "roster:manage");
  const typeId = str(fd, "duty_type_id");
  const ids = fd.getAll("user_id").map(String).filter((x) => UUID_RE.test(x));
  if (!UUID_RE.test(typeId)) return { error: "Duty not found." };
  try {
    await withTenant(user.schoolId, async (c) => {
      await c.query("delete from duty_pool where duty_type_id = $1", [typeId]);
      if (ids.length)
        await c.query(
          `insert into duty_pool (duty_type_id, user_id, school_id)
           select $1, u.id, $3 from users u where u.id = any($2) and u.role in ('teacher','admin') and u.is_active`,
          [typeId, ids, user.schoolId]
        );
      await audit(c, user, { action: "roster.pool", entity: "duty_type", entityId: typeId, summary: `Duty pool set to ${ids.length} people` });
    });
    done();
    return { message: `Saved. ${ids.length} ${ids.length === 1 ? "person takes" : "people take"} part.` };
  } catch (e) {
    return { error: dbError(e) };
  }
}

/** Fills the dates between from and to that have no one yet. Skips weekends, holidays and closures. */
export async function generateDuties(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "roster:manage");
  const typeId = str(fd, "duty_type_id");
  const from = str(fd, "from");
  const to = str(fd, "to");
  if (!UUID_RE.test(typeId)) return { error: "Choose a duty." };
  if (!isValidDate(from) || !isValidDate(to)) return { error: "Choose valid dates." };
  if (to < from) return { error: "The end date is before the start date." };
  if (from < lagosToday()) return { error: "Start from today or later." };
  if (to > addDays(from, 120)) return { error: "Plan at most about four months at a time." };

  try {
    const result = await withTenant(user.schoolId, async (c) => {
      const t = await c.query<{ name: string; per_day: number }>("select name, per_day from duty_types where id = $1 and is_active", [typeId]);
      if (!t.rows[0]) return { error: "Duty not found." } as FormState;
      const pool = (
        await c.query<{ id: string; name: string; turns: number; last: string | null }>(
          `select u.id, u.full_name as name,
                  (select count(*)::int from duty_assignments a where a.user_id = u.id and a.duty_type_id = $1 and a.status <> 'cancelled') as turns,
                  (select to_char(max(on_date), 'YYYY-MM-DD') from duty_assignments a where a.user_id = u.id and a.duty_type_id = $1 and a.status <> 'cancelled') as last
           from duty_pool p join users u on u.id = p.user_id where p.duty_type_id = $1 and u.is_active order by u.full_name`,
          [typeId]
        )
      ).rows;
      if (pool.length === 0) return { error: "Choose who takes part in this duty first." } as FormState;

      const days = await schoolDays(c, from, to);
      const taken = new Set(
        (await c.query<{ d: string }>(
          "select distinct to_char(on_date, 'YYYY-MM-DD') as d from duty_assignments where duty_type_id = $1 and on_date between $2 and $3 and status <> 'cancelled'",
          [typeId, from, to]
        )).rows.map((r) => r.d)
      );
      const dates = days.filter((d) => !taken.has(d));
      if (dates.length === 0) return { error: "Every school day in that range already has someone." } as FormState;

      const slots = generateRoster(pool.map((p) => ({ id: p.id, name: p.name, turns: p.turns, lastDate: p.last })), dates, t.rows[0].per_day);
      for (const s of slots)
        await c.query("insert into duty_assignments (school_id, duty_type_id, user_id, on_date) values ($1, $2, $3, $4) on conflict do nothing", [user.schoolId, typeId, s.userId, s.date]);

      // one notice per person, listing their first dates
      const byUser = new Map<string, string[]>();
      for (const s of slots) byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s.date]);
      for (const [uid, ds] of byUser)
        await notifyStaff(c, {
          schoolId: user.schoolId, userIds: [uid], kind: "duty",
          title: `${t.rows[0].name} duty`,
          message: `You are on ${t.rows[0].name} duty on ${ds.slice(0, 4).map(prettyDate).join(", ")}${ds.length > 4 ? ` and ${ds.length - 4} more` : ""}.`,
        });
      await audit(c, user, { action: "roster.generate", entity: "duty_type", entityId: typeId, summary: `Rostered ${t.rows[0].name} for ${dates.length} days (${from} to ${to})` });
      return { message: `Rostered ${dates.length} school ${dates.length === 1 ? "day" : "days"}. Staff were notified.` } as FormState;
    });
    done();
    return result;
  } catch (e) {
    return { error: dbError(e) };
  }
}

export async function cancelDuty(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "roster:manage");
  const id = str(fd, "assignment_id");
  if (!UUID_RE.test(id)) return { error: "Duty not found." };
  const r = await withTenant(user.schoolId, async (c) => {
    const x = await c.query("update duty_assignments set status = 'cancelled' where id = $1 and status in ('scheduled','swapped') returning user_id, to_char(on_date,'YYYY-MM-DD') as d", [id]);
    if (!x.rows[0]) return null;
    await c.query("update duty_swap_requests set status = 'cancelled' where assignment_id = $1 and status = 'pending'", [id]);
    await notifyStaff(c, { schoolId: user.schoolId, userIds: [x.rows[0].user_id], kind: "duty", title: "Duty cancelled", message: `Your duty on ${prettyDate(x.rows[0].d)} was cancelled.` });
    await audit(c, user, { action: "roster.cancel", entity: "duty_assignment", entityId: id, summary: `Cancelled duty on ${x.rows[0].d}` });
    return true;
  });
  done();
  return r ? { message: "Duty cancelled." } : { error: "Duty not found." };
}

export async function requestSwap(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("teacher", "admin", "proprietor");
  requireCan(user, "roster:swap");
  const id = str(fd, "assignment_id");
  const target = str(fd, "target_id");
  if (!UUID_RE.test(id) || !UUID_RE.test(target)) return { error: "Choose who you want to swap with." };
  try {
    const r = await withTenant(user.schoolId, async (c) => {
      const a = (await c.query<{ user_id: string; duty_type_id: string; d: string; name: string; status: string }>(
        `select a.user_id, a.duty_type_id, to_char(a.on_date,'YYYY-MM-DD') as d, t.name, a.status from duty_assignments a join duty_types t on t.id = a.duty_type_id where a.id = $1`, [id]
      )).rows[0];
      if (!a || a.user_id !== user.userId || !["scheduled", "swapped"].includes(a.status)) return "Duty not found." ;
      if (a.d < lagosToday()) return "That day has passed.";
      if (target === user.userId) return "Choose a colleague.";
      const inPool = await c.query("select 1 from duty_pool where duty_type_id = $1 and user_id = $2", [a.duty_type_id, target]);
      if (!inPool.rowCount) return "That person doesn't take part in this duty.";
      const busy = await c.query("select 1 from duty_assignments where duty_type_id = $1 and on_date = $2 and user_id = $3 and status <> 'cancelled'", [a.duty_type_id, a.d, target]);
      if (busy.rowCount) return "That person is already on duty that day.";
      await c.query("insert into duty_swap_requests (school_id, assignment_id, requester_id, target_id) values ($1, $2, $3, $4)", [user.schoolId, id, user.userId, target]);
      const admins = await c.query<{ id: string }>("select id from users where role in ('admin','proprietor') and is_active and id <> $1", [user.userId]);
      await notifyStaff(c, { schoolId: user.schoolId, userIds: admins.rows.map((x) => x.id), kind: "duty", title: "Duty swap to approve", message: `${user.fullName} asks to swap ${a.name} duty on ${prettyDate(a.d)}.` });
      await notifyStaff(c, { schoolId: user.schoolId, userIds: [target], kind: "duty", title: "Duty swap request", message: `${user.fullName} asked you to cover ${a.name} on ${prettyDate(a.d)}. It happens once an admin approves.` });
      return null;
    });
    done();
    return r ? { error: r } : { message: "Swap requested. An admin will approve it." };
  } catch (e) {
    return { error: dbError(e, { unique: "A swap is already waiting for this duty." }) };
  }
}

export async function decideSwap(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "roster:manage");
  const id = str(fd, "request_id");
  const approve = str(fd, "decision") === "approve";
  if (!UUID_RE.test(id)) return { error: "Request not found." };
  try {
    const r = await withTenant(user.schoolId, async (c) => {
      const s = (await c.query<{ assignment_id: string; requester_id: string; target_id: string; duty_type_id: string; d: string; name: string }>(
        `select s.assignment_id, s.requester_id, s.target_id, a.duty_type_id, to_char(a.on_date,'YYYY-MM-DD') as d, t.name
         from duty_swap_requests s join duty_assignments a on a.id = s.assignment_id join duty_types t on t.id = a.duty_type_id
         where s.id = $1 and s.status = 'pending' for update of s`, [id]
      )).rows[0];
      if (!s) return "Request not found, or already decided.";
      if (approve) {
        const busy = await c.query("select 1 from duty_assignments where duty_type_id = $1 and on_date = $2 and user_id = $3 and status <> 'cancelled'", [s.duty_type_id, s.d, s.target_id]);
        if (busy.rowCount) return "That person is already on duty that day now.";
        await c.query("update duty_assignments set user_id = $2, status = 'swapped' where id = $1", [s.assignment_id, s.target_id]);
      }
      await c.query("update duty_swap_requests set status = $2, decided_by = $3, decided_at = now() where id = $1", [id, approve ? "approved" : "declined", user.userId]);
      await notifyStaff(c, {
        schoolId: user.schoolId, userIds: [s.requester_id, s.target_id], kind: "duty",
        title: approve ? "Duty swap approved" : "Duty swap declined",
        message: approve ? `${s.name} duty on ${prettyDate(s.d)} now belongs to the person who agreed to cover it.` : `The swap for ${s.name} on ${prettyDate(s.d)} was declined.`,
      });
      await audit(c, user, { action: approve ? "roster.swap_approve" : "roster.swap_decline", entity: "duty_swap", entityId: id, summary: `${approve ? "Approved" : "Declined"} swap for ${s.name} on ${s.d}` });
      return null;
    });
    done();
    return r ? { error: r } : { message: approve ? "Swap approved." : "Swap declined." };
  } catch (e) {
    return { error: dbError(e) };
  }
}
