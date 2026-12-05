"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { requireCan } from "@/lib/permissions";
import { withTenant } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notifyStaff } from "@/lib/notify";
import { checkQuestionFile } from "@/lib/exams";
import { dbError, isValidDate, str, UUID_RE, type FormState } from "@/lib/form";

const done = () => revalidatePath("/exams");

async function idsWhere(c: import("pg").PoolClient, sql: string, params: unknown[] = []) {
  return (await c.query<{ id: string }>(sql, params)).rows.map((r) => r.id);
}

/** A teacher uploads (or replaces) questions for one class, subject and assessment this term. */
export async function submitQuestions(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("teacher");
  requireCan(user, "exam:submit");
  const [classId = "", subjectId = ""] = str(fd, "pair").split(":");
  const assessment = str(fd, "assessment");
  const notes = str(fd, "notes");
  const file = fd.get("file");
  if (!UUID_RE.test(classId) || !UUID_RE.test(subjectId)) return { error: "Choose the class and subject." };
  if (!assessment) return { error: "Choose CA or exam." };
  if (notes.length > 500) return { error: "Notes are too long (500 characters)." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkQuestionFile(file.name, bytes);
  if (!check.ok) return { error: check.error };

  try {
    const r = await withTenant(user.schoolId, async (c) => {
      const term = (await c.query<{ id: string }>("select id from terms where is_current")).rows[0];
      if (!term) return "There is no current term. Ask your admin to set one under Setup.";
      const teaches = await c.query("select 1 from class_subjects where class_id = $1 and subject_id = $2 and teacher_id = $3", [classId, subjectId, user.userId]);
      if (!teaches.rowCount) return "You can only submit questions for subjects you teach.";
      const comp = await c.query("select 1 from assessment_components where name = $1", [assessment]);
      if (!comp.rowCount) return "Choose CA or exam from the list.";

      const ex = (await c.query<{ id: string; status: string; version: number }>(
        "select id, status, version from question_submissions where term_id = $1 and class_id = $2 and subject_id = $3 and assessment = $4 for update",
        [term.id, classId, subjectId, assessment]
      )).rows[0];
      let id: string;
      if (ex) {
        if (!["submitted", "returned"].includes(ex.status)) return "These questions are already approved, so they can't be replaced. Ask your admin.";
        await c.query(
          `update question_submissions set file_name = $2, file_type = $3, file_size = $4, file_data = $5, notes = $6,
             version = version + 1, status = 'submitted', author_id = $7, updated_at = now() where id = $1`,
          [ex.id, file.name.slice(0, 120), check.mime, bytes.length, Buffer.from(bytes), notes || null, user.userId]
        );
        id = ex.id;
      } else {
        id = (await c.query<{ id: string }>(
          `insert into question_submissions (school_id, term_id, class_id, subject_id, assessment, author_id, notes, file_name, file_type, file_size, file_data)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
          [user.schoolId, term.id, classId, subjectId, assessment, user.userId, notes || null, file.name.slice(0, 120), check.mime, bytes.length, Buffer.from(bytes)]
        )).rows[0].id;
      }
      const label = (await c.query<{ l: string }>(
        "select cl.name || ' ' || su.name as l from classes cl, subjects su where cl.id = $1 and su.id = $2", [classId, subjectId]
      )).rows[0].l;
      await audit(c, user, { action: "exam.submit", entity: "question_submission", entityId: id, summary: `Submitted ${assessment} questions: ${label}` });
      const admins = await idsWhere(c, "select id from users where role in ('admin','proprietor') and is_active");
      await notifyStaff(c, { schoolId: user.schoolId, userIds: admins, kind: "exam", title: "Questions to review", message: `${user.fullName} submitted ${assessment} questions for ${label}.` });
      return null;
    });
    done();
    return r ? { error: r } : { message: "Submitted. Your admin will review it." };
  } catch (e) {
    return { error: dbError(e) };
  }
}

/** Admin approves, or returns with comments. Only a submission waiting for review can be decided. */
export async function reviewQuestions(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "exam:review");
  const id = str(fd, "submission_id");
  const decision = str(fd, "decision");
  const comments = str(fd, "comments");
  if (!UUID_RE.test(id)) return { error: "Submission not found." };
  if (decision !== "approved" && decision !== "returned") return { error: "Choose approve or return." };
  if (decision === "returned" && comments.length < 5) return { error: "Say what needs to change, so the teacher can fix it." };
  if (comments.length > 1000) return { error: "Comments are too long." };

  try {
    const r = await withTenant(user.schoolId, async (c) => {
      const s = (await c.query<{ author_id: string; version: number; assessment: string; label: string }>(
        `select s.author_id, s.version, s.assessment, cl.name || ' ' || su.name as label
         from question_submissions s join classes cl on cl.id = s.class_id join subjects su on su.id = s.subject_id
         where s.id = $1 and s.status = 'submitted' for update of s`, [id]
      )).rows[0];
      if (!s) return "Not found, or already reviewed.";
      if (s.author_id === user.userId) return "You can't review your own questions. Ask another admin.";
      await c.query("update question_submissions set status = $2, updated_at = now() where id = $1", [id, decision]);
      await c.query("insert into question_reviews (school_id, submission_id, reviewer_id, decision, comments, version) values ($1,$2,$3,$4,$5,$6)", [user.schoolId, id, user.userId, decision, comments || null, s.version]);
      await notifyStaff(c, {
        schoolId: user.schoolId, userIds: [s.author_id], kind: "exam",
        title: decision === "approved" ? "Questions approved" : "Questions returned",
        message: decision === "approved" ? `Your ${s.assessment} questions for ${s.label} were approved.` : `Your ${s.assessment} questions for ${s.label} need changes: ${comments}`,
      });
      await audit(c, user, { action: `exam.${decision}`, entity: "question_submission", entityId: id, summary: `${decision === "approved" ? "Approved" : "Returned"} ${s.assessment} questions: ${s.label}` });
      return null;
    });
    done();
    return r ? { error: r } : { message: decision === "approved" ? "Approved." : "Returned to the teacher." };
  } catch (e) {
    return { error: dbError(e) };
  }
}

/** Approved questions go to the secretary's print queue. */
export async function sendToPrint(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "exam:review");
  const id = str(fd, "submission_id");
  if (!UUID_RE.test(id)) return { error: "Submission not found." };
  const r = await withTenant(user.schoolId, async (c) => {
    const s = (await c.query<{ assessment: string; label: string }>(
      `update question_submissions s set status = 'sent_to_print', updated_at = now()
       from classes cl, subjects su where s.id = $1 and s.status = 'approved' and cl.id = s.class_id and su.id = s.subject_id
       returning s.assessment, cl.name || ' ' || su.name as label`, [id]
    )).rows[0];
    if (!s) return false;
    const sec = await idsWhere(c, "select id from users where role = 'secretary' and is_active");
    await notifyStaff(c, { schoolId: user.schoolId, userIds: sec, kind: "exam", title: "Questions ready to print", message: `${s.assessment} questions for ${s.label} are ready.` });
    await audit(c, user, { action: "exam.send_to_print", entity: "question_submission", entityId: id, summary: `Sent ${s.assessment} ${s.label} to print` });
    return true;
  });
  done();
  return r ? { message: "Sent to the print queue." } : { error: "Only approved questions can be sent to print." };
}

export async function markPrinted(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin", "secretary");
  requireCan(user, "exam:print");
  const id = str(fd, "submission_id");
  if (!UUID_RE.test(id)) return { error: "Submission not found." };
  const r = await withTenant(user.schoolId, async (c) => {
    const s = (await c.query<{ assessment: string; label: string }>(
      `update question_submissions s set status = 'printed', updated_at = now()
       from classes cl, subjects su where s.id = $1 and s.status = 'sent_to_print' and cl.id = s.class_id and su.id = s.subject_id
       returning s.assessment, cl.name || ' ' || su.name as label`, [id]
    )).rows[0];
    if (!s) return false;
    const admins = await idsWhere(c, "select id from users where role in ('admin','proprietor') and is_active and id <> $1", [user.userId]);
    await notifyStaff(c, { schoolId: user.schoolId, userIds: admins, kind: "exam", title: "Questions printed", message: `${s.assessment} questions for ${s.label} were printed.` });
    await audit(c, user, { action: "exam.printed", entity: "question_submission", entityId: id, summary: `${s.assessment} ${s.label} printed` });
    return true;
  });
  done();
  return r ? { message: "Marked as printed." } : { error: "That isn't waiting to be printed." };
}

/** Due date for an assessment this term. Teachers who have not submitted are listed against it. */
export async function setDeadline(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser("proprietor", "admin");
  requireCan(user, "exam:review");
  const assessment = str(fd, "assessment");
  const due = str(fd, "due_on");
  if (!isValidDate(due)) return { error: "Choose a valid date." };
  try {
    const r = await withTenant(user.schoolId, async (c) => {
      const term = (await c.query<{ id: string }>("select id from terms where is_current")).rows[0];
      if (!term) return "There is no current term.";
      const comp = await c.query("select 1 from assessment_components where name = $1", [assessment]);
      if (!comp.rowCount) return "Choose CA or exam from the list.";
      await c.query(
        `insert into question_deadlines (school_id, term_id, assessment, due_on) values ($1,$2,$3,$4)
         on conflict (term_id, assessment) do update set due_on = $4`, [user.schoolId, term.id, assessment, due]
      );
      await audit(c, user, { action: "exam.deadline", summary: `${assessment} questions due ${due}` });
      return null;
    });
    done();
    return r ? { error: r } : { message: "Deadline saved." };
  } catch (e) {
    return { error: dbError(e) };
  }
}

