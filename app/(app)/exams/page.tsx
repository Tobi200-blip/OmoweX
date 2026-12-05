import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { lagosToday, prettyDate } from "@/lib/dates";
import { STATUS_LABEL } from "@/lib/exams";
import ActionForm from "@/components/ActionForm";
import { badge, btnDanger, btnPrimary, btnSmall, card, input, label } from "@/lib/ui";
import { markPrinted, reviewQuestions, sendToPrint, setDeadline, submitQuestions } from "./actions";

type Sub = { id: string; assessment: string; label: string; author: string; author_id: string; status: string; version: number; file_name: string; notes: string | null; updated: string; comment: string | null };

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
      <Content />
    </Suspense>
  );
}

const dl = (id: string) => (
  <a href={`/api/exams/${id}/file`} className="text-sm underline">Download</a>
);

async function Content() {
  const user = await requireUser("proprietor", "admin", "teacher", "secretary");
  const isAdmin = user.role === "proprietor" || user.role === "admin";
  const today = lagosToday();

  const d = await withTenant(user.schoolId, async (c) => {
    const term = (await c.query<{ id: string; name: string }>("select id, name from terms where is_current")).rows[0] ?? null;
    if (!term) return { term, subs: [] as Sub[], pairs: [], assessments: [] as string[], deadlines: new Map<string, string>(), missing: [] as { who: string; label: string; assessment: string }[] };
    const where = user.role === "teacher" ? "and s.author_id = $2" : user.role === "secretary" ? "and s.status in ('sent_to_print','printed')" : "";
    const subs = (
      await c.query<Sub>(
        `select s.id, s.assessment, cl.name || ' · ' || su.name as label, u.full_name as author, s.author_id, s.status, s.version, s.file_name, s.notes,
                to_char(s.updated_at at time zone 'Africa/Lagos', 'YYYY-MM-DD') as updated,
                (select r.comments from question_reviews r where r.submission_id = s.id order by r.created_at desc limit 1) as comment
         from question_submissions s join classes cl on cl.id = s.class_id join subjects su on su.id = s.subject_id join users u on u.id = s.author_id
         where s.term_id = $1 ${where} order by s.updated_at desc limit 200`,
        user.role === "teacher" ? [term.id, user.userId] : [term.id]
      )
    ).rows;
    const assessments = (await c.query<{ name: string }>("select name from assessment_components order by sort_order, name")).rows.map((r) => r.name);
    const pairs = user.role === "teacher"
      ? (await c.query<{ value: string; label: string }>(
          `select cs.class_id || ':' || cs.subject_id as value, cl.name || ' · ' || su.name as label
           from class_subjects cs join classes cl on cl.id = cs.class_id join subjects su on su.id = cs.subject_id
           where cs.teacher_id = $1 order by cl.name, su.name`, [user.userId]
        )).rows
      : [];
    const deadlines = new Map((await c.query<{ assessment: string; due_on: string }>("select assessment, to_char(due_on,'YYYY-MM-DD') as due_on from question_deadlines where term_id = $1", [term.id])).rows.map((r) => [r.assessment, r.due_on]));
    const missing = isAdmin
      ? (
          await c.query<{ who: string; label: string; assessment: string }>(
            `select u.full_name as who, cl.name || ' · ' || su.name as label, a.name as assessment
             from class_subjects cs join users u on u.id = cs.teacher_id join classes cl on cl.id = cs.class_id join subjects su on su.id = cs.subject_id
             cross join assessment_components a
             where u.is_active and not exists (select 1 from question_submissions s where s.term_id = $1 and s.class_id = cs.class_id and s.subject_id = cs.subject_id and s.assessment = a.name)
             order by a.sort_order, u.full_name, cl.name limit 300`, [term.id]
          )
        ).rows
      : [];
    return { term, subs, pairs, assessments, deadlines, missing };
  });

  if (!d.term) return <p className="text-sm text-neutral-500">There is no current term yet. Set one under Setup.</p>;
  const queue = d.subs.filter((s) => s.status === "submitted");
  const approved = d.subs.filter((s) => s.status === "approved");
  const printQueue = d.subs.filter((s) => s.status === "sent_to_print");

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">CA and exam questions</h1>
        <p className="text-sm text-neutral-500">{d.term.name}. {user.role === "secretary" ? "Questions sent to you to print." : "Questions are private to the school. Every download is logged."}</p>
      </div>

      {user.role === "teacher" && (
        <section className={`${card} space-y-3`}>
          <h2 className="text-base font-semibold">Submit questions</h2>
          {d.pairs.length === 0 ? (
            <p className="text-sm text-neutral-500">You have no classes and subjects assigned yet. Ask your admin.</p>
          ) : (
            <ActionForm action={submitQuestions} resetOnSuccess className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={label}>Class and subject
                  <select name="pair" required defaultValue="" className={`${input} mt-1`}>
                    <option value="" disabled>Choose…</option>
                    {d.pairs.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </label>
                <label className={label}>For
                  <select name="assessment" required defaultValue="" className={`${input} mt-1`}>
                    <option value="" disabled>Choose…</option>
                    {d.assessments.map((a) => <option key={a} value={a}>{a}{d.deadlines.get(a) ? ` (due ${prettyDate(d.deadlines.get(a)!)})` : ""}</option>)}
                  </select>
                </label>
                <label className={`${label} sm:col-span-2`}>File (PDF or Word, up to 4 MB)
                  <input name="file" type="file" required accept=".pdf,.doc,.docx" className={`${input} mt-1`} />
                </label>
                <label className={`${label} sm:col-span-2`}>Note for the reviewer (optional)
                  <input name="notes" maxLength={500} className={`${input} mt-1`} />
                </label>
              </div>
              <button className={btnPrimary}>Submit</button>
            </ActionForm>
          )}
        </section>
      )}

      {isAdmin && queue.length > 0 && (
        <section className={`${card} space-y-3`}>
          <h2 className="text-base font-semibold">To review ({queue.length})</h2>
          <ul className="space-y-3">
            {queue.map((s) => (
              <li key={s.id} className="space-y-2 rounded-lg border border-neutral-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><strong>{s.assessment}</strong> · {s.label} · {s.author} · v{s.version}</span>
                  {dl(s.id)}
                </div>
                {s.notes && <p className="text-neutral-600">Note: {s.notes}</p>}
                <ActionForm action={reviewQuestions} resetOnSuccess className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="submission_id" value={s.id} />
                  <input name="comments" maxLength={1000} placeholder="Comments (needed to return)" aria-label={`Comments for ${s.label}`} className={`${input} min-w-0 flex-1`} />
                  <button name="decision" value="approved" className={btnSmall}>Approve</button>
                  <button name="decision" value="returned" className={btnDanger}>Return</button>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      )}

      {isAdmin && approved.length > 0 && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-base font-semibold">Approved, not sent to print</h2>
          <ul className="space-y-2 text-sm">
            {approved.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                <span><strong>{s.assessment}</strong> · {s.label} · {s.author}</span>
                <span className="flex items-center gap-3">{dl(s.id)}
                  <ActionForm action={sendToPrint}><input type="hidden" name="submission_id" value={s.id} /><button className={btnSmall}>Send to print</button></ActionForm>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(user.role === "secretary" || (isAdmin && printQueue.length > 0)) && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-base font-semibold">Print queue</h2>
          {printQueue.length === 0 && <p className="text-sm text-neutral-500">Nothing waiting to print.</p>}
          <ul className="space-y-2 text-sm">
            {printQueue.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                <span><strong>{s.assessment}</strong> · {s.label}</span>
                <span className="flex items-center gap-3">{dl(s.id)}
                  <ActionForm action={markPrinted}><input type="hidden" name="submission_id" value={s.id} /><button className={btnSmall}>Mark printed</button></ActionForm>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {user.role !== "secretary" && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-base font-semibold">{user.role === "teacher" ? "My submissions" : "All submissions"}</h2>
          {d.subs.length === 0 ? <p className="text-sm text-neutral-500">Nothing submitted yet.</p> : (
            <ul className="divide-y divide-neutral-100 text-sm">
              {d.subs.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <strong>{s.assessment}</strong> · {s.label}{isAdmin ? ` · ${s.author}` : ""} · v{s.version}
                    {s.status === "returned" && s.comment && <span className="block text-red-700">Reviewer: {s.comment}</span>}
                  </span>
                  <span className="flex items-center gap-3"><span className={badge}>{STATUS_LABEL[s.status]}</span>{dl(s.id)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {user.role === "secretary" && d.subs.some((s) => s.status === "printed") && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-base font-semibold">Printed</h2>
          <ul className="text-sm text-neutral-600">{d.subs.filter((s) => s.status === "printed").map((s) => <li key={s.id}>{s.assessment} · {s.label} · {prettyDate(s.updated)}</li>)}</ul>
        </section>
      )}

      {isAdmin && (
        <>
          <section className={`${card} space-y-3`}>
            <h2 className="text-base font-semibold">Not submitted yet</h2>
            {d.missing.length === 0 ? <p className="text-sm text-neutral-500">Every teacher has submitted.</p> : (
              <ul className="divide-y divide-neutral-100 text-sm">
                {d.missing.map((m, i) => {
                  const due = d.deadlines.get(m.assessment);
                  const late = due && due < today;
                  return (
                    <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span>{m.who} · {m.label} · {m.assessment}</span>
                      {due && <span className={`${badge} ${late ? "bg-red-50 text-red-700" : ""}`}>{late ? "Overdue, was due" : "Due"} {prettyDate(due)}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <ActionForm action={setDeadline} className={`${card} flex flex-wrap items-end gap-3`}>
            <label className={label}>Deadline for
              <select name="assessment" required defaultValue="" className={`${input} mt-1`}>
                <option value="" disabled>Choose…</option>
                {d.assessments.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            <label className={label}>Due on<input name="due_on" type="date" required className={`${input} mt-1`} /></label>
            <button className={btnPrimary}>Save deadline</button>
          </ActionForm>
        </>
      )}
    </>
  );
}
