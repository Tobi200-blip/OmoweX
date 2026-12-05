import Link from "next/link";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { first, UUID_RE } from "@/lib/form";
import ActionForm from "@/components/ActionForm";
import ScoreGrid from "@/components/ScoreGrid";
import { badge, btnPrimary, btnSecondary, card } from "@/lib/ui";
import Progress from "@/components/Progress";
import { loadComponents, loadTerms } from "@/lib/results";
import { saveScores } from "./actions";

type Opt = { id: string; name: string };
type ScoreRow = {
  id: string;
  full_name: string;
  admission_no: string;
  published: boolean;
  scores: Record<string, number>;
};

export default async function ResultsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await requireUser("proprietor", "admin", "teacher", "parent");
  if (user.role === "parent") return <ParentResults userId={user.userId} schoolId={user.schoolId} />;

  const isAdmin = user.role !== "teacher";
  const sp = await searchParams;
  const askedClass = first(sp.class);
  const askedSubject = first(sp.subject);
  const askedTerm = first(sp.term);

  const data = await withTenant(user.schoolId, async (c) => {
    const terms = await loadTerms(c);
    const term =
      terms.find((t) => UUID_RE.test(askedTerm) && t.id === askedTerm) ??
      terms.find((t) => t.is_current) ??
      terms[0] ??
      null;
    const components = await loadComponents(c);
    const pairs = (
      await c.query<{ class_id: string; class_name: string; subject_id: string; subject_name: string }>(
        `select cl.id as class_id, cl.name as class_name, sub.id as subject_id, sub.name as subject_name
         from class_subjects cs
         join classes cl on cl.id = cs.class_id and cl.school_id = cs.school_id
         join subjects sub on sub.id = cs.subject_id and sub.school_id = cs.school_id
         where ($1::uuid is null or cs.teacher_id = $1)
         order by cl.name, sub.name`,
        [isAdmin ? null : user.userId]
      )
    ).rows;

    const classes: Opt[] = [];
    for (const p of pairs) {
      if (!classes.some((x) => x.id === p.class_id)) classes.push({ id: p.class_id, name: p.class_name });
    }
    const cls = classes.find((x) => UUID_RE.test(askedClass) && x.id === askedClass) ?? classes[0] ?? null;
    const subjects: Opt[] = cls
      ? pairs.filter((p) => p.class_id === cls.id).map((p) => ({ id: p.subject_id, name: p.subject_name }))
      : [];
    const subject = subjects.find((x) => UUID_RE.test(askedSubject) && x.id === askedSubject) ?? subjects[0] ?? null;

    let rows: ScoreRow[] = [];
    if (cls && subject && term) {
      const students = (
        await c.query<{ id: string; full_name: string; admission_no: string; published: boolean }>(
          `select s.id, s.full_name, s.admission_no,
                  coalesce((select r.is_published from report_remarks r
                    where r.student_id = s.id and r.term_id = $2), false) as published
           from students s
           where s.class_id = $1 and s.status = 'active'
           order by s.full_name`,
          [cls.id, term.id]
        )
      ).rows;
      const scores = (
        await c.query<{ student_id: string; component_id: string; score: number }>(
          `select x.student_id, x.component_id, x.score::float8 as score
           from scores x
           join students s on s.id = x.student_id and s.school_id = x.school_id
           where s.class_id = $1 and x.subject_id = $2 and x.term_id = $3`,
          [cls.id, subject.id, term.id]
        )
      ).rows;
      rows = students.map((student) => ({
        ...student,
        scores: Object.fromEntries(
          scores
            .filter((score) => score.student_id === student.id)
            .map((score) => [score.component_id, score.score])
        ),
      }));
    }

    return { terms, term, components, classes, cls, subjects, subject, rows };
  });

  const { terms, term, components, classes, cls, subjects, subject, rows } = data;
  const done = rows.filter(
    (student) =>
      components.length > 0 &&
      components.every((component) => student.scores[component.id] !== undefined)
  ).length;
  const withAny = rows.filter((student) => Object.keys(student.scores).length > 0);
  const completedTotals = rows
    .filter((student) => components.length > 0 && components.every((component) => student.scores[component.id] !== undefined))
    .map((student) => components.reduce((sum, component) => sum + Number(student.scores[component.id] ?? 0), 0));
  const classAverage =
    completedTotals.length > 0
      ? Math.round((completedTotals.reduce((sum, total) => sum + total, 0) / completedTotals.length) * 10) / 10
      : null;
  const publishedCount = rows.filter((student) => student.published && Object.keys(student.scores).length > 0).length;
  const publicationLabel =
    publishedCount === 0 ? "Draft" : publishedCount === rows.length && rows.length > 0 ? "Published" : "Partial";
  const publicationHint =
    publishedCount === 0 ? "Not yet published" : `${publishedCount} report cards published`;
  const reportsHref = `/results/reports${cls && term ? `?class=${encodeURIComponent(cls.id)}&term=${encodeURIComponent(term.id)}` : ""}`;

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#e5e9f0] bg-white p-5">
        <div>
          <h1 className="text-[25px] font-bold tracking-tight text-[#14284b]">Results &amp; examinations</h1>
          <p className="mt-1 text-sm text-[#718096]">
            Enter subject scores, review totals and publish term results.
          </p>
        </div>
        {isAdmin && (
          <Link href={reportsHref} className={`${btnPrimary} inline-flex items-center justify-center px-4 py-2.5`}>
            Publish results
          </Link>
        )}
      </header>

      {terms.length === 0 ? (
        <div className={`${card} text-sm text-amber-900`}>
          There is no academic term yet.{" "}
          {isAdmin ? <Link href="/setup" className="font-semibold underline">Set one under Setup</Link> : "Ask your admin to set one."}
        </div>
      ) : (
        <form method="get" className="grid gap-3 rounded-xl border border-[#e5e9f0] bg-white p-4 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1.1fr_auto] xl:items-end">
          <label className="block text-[10px] font-bold tracking-wide text-[#718096]">
            ACADEMIC TERM
            <select name="term" defaultValue={term?.id ?? ""} className="mt-1.5 h-11 w-full rounded-lg border border-[#e5e9f0] bg-white px-3 text-sm font-normal text-[#17243b] outline-none focus:border-[#14284b]">
              {terms.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.session}</option>)}
            </select>
          </label>
          <label className="block text-[10px] font-bold tracking-wide text-[#718096]">
            CLASS
            <select name="class" defaultValue={cls?.id ?? ""} className="mt-1.5 h-11 w-full rounded-lg border border-[#e5e9f0] bg-white px-3 text-sm font-normal text-[#17243b] outline-none focus:border-[#14284b]">
              {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-[10px] font-bold tracking-wide text-[#718096]">
            SUBJECT
            <select name="subject" defaultValue={subject?.id ?? ""} className="mt-1.5 h-11 w-full rounded-lg border border-[#e5e9f0] bg-white px-3 text-sm font-normal text-[#17243b] outline-none focus:border-[#14284b]">
              {subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <button className={`${btnSecondary} h-11 px-5`}>Apply</button>
        </form>
      )}

      {term && components.length === 0 && (
        <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          Grading isn&apos;t set up yet.{" "}
          {isAdmin ? <Link href="/setup/grading" className="font-semibold underline">Set it up now</Link> : "Ask your admin to set it up."}
        </div>
      )}

      {!cls ? (
        <div className={`${card} text-sm text-[#718096]`}>
          {isAdmin ? (
            <>No class offers any subject yet. Choose subjects for each class under <Link href="/setup" className="font-semibold underline">Setup</Link>, then Teachers.</>
          ) : "You haven't been assigned any subjects yet. Ask your admin to assign you under Setup, then Teachers."}
        </div>
      ) : !subject ? (
        <div className={`${card} text-sm text-[#718096]`}>There are no subjects assigned to this class yet.</div>
      ) : term && components.length > 0 ? (
        <>
          <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Score summary">
            <Metric label="STUDENTS" value={rows.length} note="In selected class" noteColor="green" />
            <Metric label="SCORES ENTERED" value={`${done} / ${rows.length}`} note={`${Math.max(rows.length - done, 0)} remaining`} noteColor="red" />
            <Metric label="CLASS AVERAGE" value={classAverage === null ? "—" : classAverage.toFixed(1)} note={subject.name} noteColor="blue" />
            <Metric label="PUBLICATION" value={publicationLabel} note={publicationHint} noteColor={publishedCount > 0 ? "green" : "red"} />
          </section>

          <section className="rounded-xl border border-[#e5e9f0] bg-white p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#14284b]">{subject.name} · {cls.name}</h2>
                <p className="mt-1 text-xs text-[#718096]">Enter scores across each row. Press Enter to move to the next score cell.</p>
              </div>
              <span className={badge}>{term.name} · {term.session}</span>
            </div>
            <div className="mb-4">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-semibold text-[#17243b]">Score entry progress</span>
                <span className="text-[#718096]">{done} of {rows.length} complete</span>
              </div>
              <Progress percent={rows.length > 0 ? (done / rows.length) * 100 : 0} label="Scores entered" />
            </div>
            {rows.length === 0 ? (
              <p className="rounded-lg bg-[#f6f5f0] p-4 text-sm text-[#718096]">No active students in this class yet.</p>
            ) : (
              <ActionForm key={`${cls.id}-${subject.id}-${term.id}`} action={saveScores} className="space-y-4">
                <input type="hidden" name="class_id" value={cls.id} />
                <input type="hidden" name="subject_id" value={subject.id} />
                <input type="hidden" name="term_id" value={term.id} />
                <ScoreGrid components={components} rows={rows} isAdmin={isAdmin} />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5e9f0] pt-4">
                  <p className="text-xs text-[#718096]">Scores are saved for the selected term only.</p>
                  <button className={`${btnPrimary} min-w-36 px-5 py-2.5`}>Save scores</button>
                </div>
              </ActionForm>
            )}
          </section>
          {isAdmin && (
            <div className="flex justify-end">
              <Link href={reportsHref} className="text-sm font-semibold text-[#14284b] underline underline-offset-4">Review report cards and publication →</Link>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function Metric({
  label,
  value,
  note,
  noteColor,
}: {
  label: string;
  value: string | number;
  note: string;
  noteColor: "green" | "red" | "blue";
}) {
  const noteClasses = {
    green: "text-[#2e7d62]",
    red: "text-[#b94a48]",
    blue: "text-[#315b94]",
  };
  const backgrounds = {
    green: "bg-white",
    red: "bg-[#f7eed6]",
    blue: "bg-[#eaf2fb]",
  };
  return (
    <div className={`min-w-0 rounded-xl border border-[#e5e9f0] ${backgrounds[noteColor]} p-4`}>
      <p className="text-[10px] font-semibold tracking-wide text-[#718096]">{label}</p>
      <p className="mt-2 truncate text-2xl font-bold text-[#14284b]">{value}</p>
      <p className={`mt-1 truncate text-[11px] font-medium ${noteClasses[noteColor]}`}>{note}</p>
    </div>
  );
}

async function ParentResults({ userId, schoolId }: { userId: string; schoolId: string }) {
  const kids = await withTenant(schoolId, async (c) => {
    const r = await c.query<{ id: string; full_name: string; class_name: string | null; term_id: string | null; term: string | null; session: string | null; held: boolean }>(
      `select s.id, s.full_name, cl.name as class_name, t.id as term_id, t.name as term, a.name as session,
              (exists (select 1 from fee_settings where hold_results_until_cleared) and coalesce((select b.balance from fee_balances b where b.student_id = s.id and b.term_id = t.id), 0) > 0.004) as held
       from student_guardians g
       join students s on s.id = g.student_id and s.school_id = g.school_id
       left join classes cl on cl.id = s.class_id and cl.school_id = s.school_id
       left join report_remarks r on r.student_id = s.id and r.school_id = s.school_id and r.is_published
       left join terms t on t.id = r.term_id and t.school_id = r.school_id
       left join academic_sessions a on a.id = t.session_id and a.school_id = t.school_id
       where g.parent_id = $1
       order by s.full_name, a.name desc, t.name desc`,
      [userId]
    );
    const by = new Map<string, { id: string; full_name: string; class_name: string | null; terms: { id: string; label: string; held: boolean }[] }>();
    for (const row of r.rows) {
      const item = by.get(row.id) ?? { id: row.id, full_name: row.full_name, class_name: row.class_name, terms: [] };
      if (row.term_id) item.terms.push({ id: row.term_id, label: `${row.term}, ${row.session}`, held: row.held });
      by.set(row.id, item);
    }
    return [...by.values()];
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-[#14284b]">Results</h1>
      {kids.length === 0 ? (
        <div className={`${card} text-sm text-[#718096]`}>No child is linked to your account yet. Please ask the school office.</div>
      ) : (
        kids.map((child) => (
          <section key={child.id} className={`${card} space-y-3`}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#e8edf7] text-sm font-semibold text-[#14284b]" aria-hidden>
                  {child.full_name.split(" ").map((word) => word[0]).slice(0, 2).join("")}
                </span>
                <Link href={`/students/${child.id}`} className="min-w-0 truncate font-medium text-[#14284b] hover:underline">{child.full_name}</Link>
              </div>
              {child.class_name && <span className={badge}>{child.class_name}</span>}
            </div>
            {child.terms.length === 0 ? (
              <p className="text-sm text-[#718096]">No report card has been released yet. You&apos;ll get an alert when it is.</p>
            ) : (
              <ul className="space-y-2">
                {child.terms.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3">
                    <span className="text-sm">{item.label}</span>
                    <Link href={`/results/report/${child.id}?term=${item.id}`} className={btnSecondary}>
                      {item.held ? "On hold: fees owing" : "View report card"}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
    </div>
  );
}
