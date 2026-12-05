"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { audit } from "@/lib/audit";
import { lagosToday } from "@/lib/dates";
import { dbError, str, UUID_RE, type FormState } from "@/lib/form";
import { lagosTime, QR_PREFIX, TRACKED_ROLES } from "@/lib/staffGate";

// A second scan within this many minutes of signing in is treated as an accidental double scan.
const DOUBLE_SCAN_MINUTES = 5;

type Who = { id: string; full_name: string };

/**
 * Signs a person in, or out if they are already in. Runs in the caller's tenant transaction.
 * Late = signed in after start time plus grace, by the Lagos clock.
 */
async function mark(
  c: import("pg").PoolClient,
  actorId: string,
  schoolId: string,
  who: Who,
  method: "qr" | "manual",
  reason: string | null,
  forced?: "in" | "out"
): Promise<{ kind: "in" | "out" | "double" | "done"; late?: boolean; at?: string }> {
  const today = lagosToday();
  const row = (
    await c.query<{ id: string; sign_in_at: string | null; sign_out_at: string | null; recent: boolean }>(
      `select id, sign_in_at, sign_out_at, (sign_in_at > now() - make_interval(mins => $2)) as recent
       from staff_attendance where user_id = $1 and date = $3`,
      [who.id, DOUBLE_SCAN_MINUTES, today]
    )
  ).rows[0];

  const wantsOut = forced ? forced === "out" : !!row?.sign_in_at;
  if (!wantsOut) {
    if (row?.sign_in_at) return { kind: "done", at: lagosTime(row.sign_in_at) };
    const ins = await c.query<{ status: string; sign_in_at: string }>(
      `insert into staff_attendance (school_id, user_id, date, sign_in_at, method, reason, recorded_by, status)
       values ($1, $2, $3, now(), $4, $5, $6,
         case when (now() at time zone 'Africa/Lagos')::time >
           coalesce((select start_time + make_interval(mins => grace_minutes) from staff_attendance_rules), time '08:00')
         then 'late' else 'on_time' end)
       on conflict (user_id, date) do update set sign_in_at = excluded.sign_in_at, method = excluded.method, reason = excluded.reason,
         recorded_by = excluded.recorded_by, status = excluded.status where staff_attendance.sign_in_at is null
       returning status, sign_in_at`,
      [schoolId, who.id, today, method, reason, actorId]
    );
    return { kind: "in", late: ins.rows[0].status === "late", at: lagosTime(ins.rows[0].sign_in_at) };
  }

  if (!row?.sign_in_at) return { kind: "done" }; // can't sign out without signing in
  if (row.sign_out_at) return { kind: "done", at: lagosTime(row.sign_out_at) };
  if (method === "qr" && row.recent) return { kind: "double", at: lagosTime(row.sign_in_at) };
  const out = await c.query<{ sign_out_at: string }>(
    `update staff_attendance set sign_out_at = now(), out_method = $2, out_reason = $3 where id = $1 returning sign_out_at`,
    [row.id, method, reason]
  );
  return { kind: "out", at: lagosTime(out.rows[0].sign_out_at) };
}

function summary(who: Who, r: Awaited<ReturnType<typeof mark>>): FormState {
  if (r.kind === "in") return { message: `${who.full_name} signed in at ${r.at}${r.late ? " (late)" : ""}.` };
  if (r.kind === "out") return { message: `${who.full_name} signed out at ${r.at}.` };
  if (r.kind === "double") return { message: `${who.full_name} already scanned at ${r.at}.` };
  return { error: `${who.full_name} has nothing to change today.` };
}

/** The gate device sends the text read from a staff QR. */
export async function scanStaff(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  let code = str(fd, "code");
  if (code.startsWith(QR_PREFIX)) code = code.slice(QR_PREFIX.length);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return { error: "That is not a staff code." };

  try {
    return await withTenant(actor.schoolId, async (c) => {
      const w = await c.query<Who & { role: string; is_active: boolean }>(
        `select u.id, u.full_name, u.role, u.is_active from staff_qr q join users u on u.id = q.user_id where q.code = $1`,
        [code]
      );
      const who = w.rows[0];
      if (!who) return { error: "That code is not recognised." } as FormState;
      if (!who.is_active) return { error: `${who.full_name} is deactivated.` } as FormState;
      if (!TRACKED_ROLES.includes(who.role)) return { error: `${who.full_name} is not tracked at the gate.` } as FormState;
      const r = await mark(c, actor.userId, actor.schoolId, who, "qr", null);
      if (r.kind === "in" || r.kind === "out")
        await audit(c, actor, { action: `staff.${r.kind === "in" ? "sign_in" : "sign_out"}`, entity: "user", entityId: who.id, summary: `${who.full_name} ${r.kind === "in" ? "signed in" : "signed out"} by QR` });
      return summary(who, r);
    }).then((r) => { revalidatePath("/staff/attendance"); return r; });
  } catch (e) {
    return { error: dbError(e) };
  }
}

/** Sign-in or sign-out by hand. A reason is required and the entry is flagged as manual. */
export async function manualStaff(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const id = str(fd, "user_id");
  const kind = str(fd, "kind");
  const reason = str(fd, "reason");
  if (!UUID_RE.test(id)) return { error: "Choose a staff member." };
  if (kind !== "in" && kind !== "out") return { error: "Choose sign in or sign out." };
  if (reason.length < 5) return { error: "Give a reason (at least a few words). It is recorded." };
  if (reason.length > 200) return { error: "The reason is too long." };

  try {
    const result = await withTenant(actor.schoolId, async (c) => {
      const w = await c.query<Who & { role: string; is_active: boolean }>("select id, full_name, role, is_active from users where id = $1", [id]);
      const who = w.rows[0];
      if (!who || !TRACKED_ROLES.includes(who.role)) return { error: "Staff member not found." } as FormState;
      if (!who.is_active) return { error: `${who.full_name} is deactivated.` } as FormState;
      const r = await mark(c, actor.userId, actor.schoolId, who, "manual", reason, kind);
      if (r.kind === "in" || r.kind === "out")
        await audit(c, actor, { action: `staff.${r.kind === "in" ? "sign_in" : "sign_out"}_manual`, entity: "user", entityId: who.id, summary: `${who.full_name} ${r.kind === "in" ? "signed in" : "signed out"} by hand: ${reason}` });
      return summary(who, r);
    });
    revalidatePath("/staff/attendance");
    return result;
  } catch (e) {
    return { error: dbError(e) };
  }
}

export async function saveRules(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const start = str(fd, "start_time");
  const grace = Number(str(fd, "grace_minutes"));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) return { error: "Enter the start time like 07:45." };
  if (!Number.isInteger(grace) || grace < 0 || grace > 120) return { error: "Grace period must be 0 to 120 minutes." };
  try {
    await withTenant(actor.schoolId, async (c) => {
      await c.query(
        `insert into staff_attendance_rules (school_id, start_time, grace_minutes) values ($1, $2, $3)
         on conflict (school_id) do update set start_time = $2, grace_minutes = $3, updated_at = now()`,
        [actor.schoolId, start, grace]
      );
      await audit(c, actor, { action: "staff.rules", summary: `Staff start time ${start}, grace ${grace} min` });
    });
    revalidatePath("/staff/attendance");
    return { message: "Saved. It applies to sign-ins from now on." };
  } catch (e) {
    return { error: dbError(e) };
  }
}
