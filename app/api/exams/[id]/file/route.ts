import { requireApiUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { audit } from "@/lib/audit";
import { safeFileName } from "@/lib/exams";
import { UUID_RE } from "@/lib/form";

/**
 * Serves an exam question file. Who may download:
 *  - the teacher who wrote it (always),
 *  - an admin or the proprietor (anything that has been submitted),
 *  - the secretary (only what has been sent to print, or already printed).
 * Every download is written to the audit log with the person's name.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireApiUser("proprietor", "admin", "teacher", "secretary");
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return new Response("Not found", { status: 404 });

  const out = await withTenant(user.schoolId, async (c) => {
    const r = (await c.query<{ file_name: string; file_type: string; file_data: Buffer; author_id: string; status: string; label: string }>(
      `select s.file_name, s.file_type, s.file_data, s.author_id, s.status, s.assessment || ' ' || cl.name || ' ' || su.name as label
       from question_submissions s join classes cl on cl.id = s.class_id join subjects su on su.id = s.subject_id where s.id = $1`, [id]
    )).rows[0];
    if (!r) return null;
    const allowed =
      r.author_id === user.userId ||
      user.role === "proprietor" || user.role === "admin" ||
      (user.role === "secretary" && ["sent_to_print", "printed"].includes(r.status));
    if (!allowed) return null; // same answer as "not found" so nobody can probe for files
    await audit(c, user, { action: "exam.download", entity: "question_submission", entityId: id, summary: `${user.fullName} downloaded ${r.label}` });
    return r;
  });
  if (!out) return new Response("Not found", { status: 404 });

  const ext = out.file_name.split(".").pop() ?? "pdf";
  return new Response(new Uint8Array(out.file_data), {
    headers: {
      "Content-Type": out.file_type,
      "Content-Disposition": `attachment; filename="${safeFileName(out.label)}.${ext.replace(/[^a-z0-9]/gi, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
