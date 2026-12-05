import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";

export const QR_PREFIX = "OMX:";

/** The staff member's personal code, made on first use. */
export async function ensureStaffQr(c: PoolClient, schoolId: string, userId: string): Promise<string> {
  const r = await c.query<{ code: string }>("select code from staff_qr where user_id = $1", [userId]);
  if (r.rows[0]) return r.rows[0].code;
  const code = randomBytes(18).toString("base64url");
  await c.query("insert into staff_qr (user_id, school_id, code) values ($1, $2, $3) on conflict (user_id) do nothing", [userId, schoolId, code]);
  const again = await c.query<{ code: string }>("select code from staff_qr where user_id = $1", [userId]);
  return again.rows[0].code;
}

export type Rules = { start_time: string; grace_minutes: number };
export const DEFAULT_RULES: Rules = { start_time: "07:45", grace_minutes: 15 };

export async function loadRules(c: PoolClient): Promise<Rules> {
  const r = await c.query<Rules>(
    "select to_char(start_time, 'HH24:MI') as start_time, grace_minutes from staff_attendance_rules limit 1"
  );
  return r.rows[0] ?? DEFAULT_RULES;
}

/** Lagos clock time "HH:MM" for a timestamp (for display). */
export function lagosTime(ts: string | Date | null): string {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
}

/** Staff who are expected at the gate: active teachers and admins. The proprietor is not tracked. */
export const TRACKED_ROLES = ["teacher", "admin"];
