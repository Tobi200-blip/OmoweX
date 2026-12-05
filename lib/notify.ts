import type { PoolClient } from "pg";

/**
 * The one place the app sends messages to people. Features say what happened (a kind, a title and a message) and
 * this decides who gets it, whether the school has that message type switched on, and records it.
 * Only the in-app channel is live today. SMS, WhatsApp, email and push will be added here as adapters
 * (check the school's message balance, charge it, send, record delivery) without any feature changing.
 */
export type NotifyItem = { studentId: string; kind: string; title: string; message: string };

/**
 * Sends an in-app alert about each student to every guardian who has a login.
 * A repeat of the same kind for the same student on the same eventDate is ignored, so a re-save or a retried job
 * never double-alerts. Returns how many different parents were alerted.
 * Run inside withTenant(), in the same transaction as the change that caused it.
 */
export async function notifyGuardians(c: PoolClient, o: { schoolId: string; items: NotifyItem[]; eventDate?: string | null }) {
  const off = new Set((await c.query<{ kind: string }>("select kind from notification_settings where not enabled")).rows.map((r) => r.kind));
  const items = o.items.filter((i) => !off.has(i.kind));
  if (items.length === 0) return { recipients: 0, items: 0 };

  const sent = await c.query<{ user_id: string }>(
    `insert into notifications (school_id, user_id, channel, title, message, kind, student_id, event_date, status, sent_at)
     select $1, g.parent_id, 'in_app', x.title, x.msg, x.kind, x.student_id, $2, 'sent', now()
     from unnest($3::uuid[], $4::text[], $5::text[], $6::text[]) as x(student_id, title, msg, kind)
     join student_guardians g on g.student_id = x.student_id and g.school_id = $1
     join users u on u.id = g.parent_id and u.school_id = g.school_id
     where u.auth_user_id is not null and u.is_active
     on conflict do nothing
     returning user_id`,
    [o.schoolId, o.eventDate ?? null, items.map((i) => i.studentId), items.map((i) => i.title), items.map((i) => i.message), items.map((i) => i.kind)]
  );
  return { recipients: new Set(sent.rows.map((r) => r.user_id)).size, items: items.length };
}

/** In-app notice for staff (duty rosters, swap decisions). Same settings switch as every other kind. */
export async function notifyStaff(c: PoolClient, o: { schoolId: string; userIds: string[]; kind: string; title: string; message: string }) {
  const off = await c.query("select 1 from notification_settings where kind = $1 and not enabled", [o.kind]);
  if (off.rowCount || o.userIds.length === 0) return 0;
  const r = await c.query(
    `insert into notifications (school_id, user_id, channel, title, message, kind, status, sent_at)
     select $1, u, 'in_app', $3, $4, $2, 'sent', now() from unnest($5::uuid[]) as u`,
    [o.schoolId, o.kind, o.title, o.message, o.userIds]
  );
  return r.rowCount ?? 0;
}
