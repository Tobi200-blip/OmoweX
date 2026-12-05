import Link from "next/link";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { first, UUID_RE } from "@/lib/form";
import { badge, btnPrimary, btnSecondary, btnSmall, card, hero, input } from "@/lib/ui";
import Progress from "@/components/Progress";
import { addDays, lagosToday, naira } from "@/lib/dates";

const PAGE_SIZE = 25;

type Row = {
  id: string;
  admission_no: string;
  full_name: string;
  status: string;
  class_name: string | null;
  owed: number;
};
type ClassCard = { id: string; name: string; students: number; attendance: number | null };

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await requireUser("proprietor", "admin", "teacher");
  const sp = await searchParams;
  const q = first(sp.q).trim().slice(0, 80);
  const classParam = first(sp.class);
  const classId = UUID_RE.test(classParam) ? classParam : null;
  const page = Math.max(1, Number.parseInt(first(sp.page), 10) || 1);
  const canEdit = user.role === "proprietor" || user.role === "admin";
  const teacherId = user.role === "teacher" ? user.userId : null;

  // Escape LIKE wildcards so a search for "50%" matches literally.
  const pattern = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;

  const { rows, total, classes, active, cards } = await withTenant(user.schoolId, async (c) => {
    const where = `where ($1::text is null or s.full_name ilike $1 or s.admission_no ilike $1)
                     and ($2::uuid is null or s.class_id = $2)
                     and ($4::uuid is null or exists (select 1 from classes tc where tc.id = s.class_id and tc.teacher_id = $4)
                       or exists (select 1 from class_subjects cs where cs.class_id = s.class_id and cs.teacher_id = $4))`;
    const list = await c.query<Row>(
      `select s.id, s.admission_no, s.full_name, s.status, c.name as class_name,
              coalesce((select b.balance from fee_balances b join terms t on t.id = b.term_id and t.school_id = b.school_id
                        where b.student_id = s.id and t.is_current), 0)::float8 as owed
       from students s left join classes c on c.id = s.class_id and c.school_id = s.school_id
       ${where}
       order by s.full_name, s.admission_no
       limit ${PAGE_SIZE} offset $3`,
      [pattern, classId, (page - 1) * PAGE_SIZE, teacherId]
    );
    const count = await c.query<{ n: number }>(
      `select count(*)::int as n from students s ${where.replaceAll("$4", "$3")}`,
      [pattern, classId, teacherId]
    );
    const cl = await c.query<{ id: string; name: string }>(`select id, name from classes where $1::uuid is null or teacher_id = $1 or exists (select 1 from class_subjects cs where cs.class_id = classes.id and cs.teacher_id = $1) order by name`, [teacherId]);
    const active = (await c.query<{ n: number }>(`select count(*)::int as n from students s where s.status = 'active' and ($1::uuid is null or exists (select 1 from classes tc where tc.id = s.class_id and tc.teacher_id = $1) or exists (select 1 from class_subjects cs where cs.class_id = s.class_id and cs.teacher_id = $1))`, [teacherId])).rows[0].n;
    const cards = (
      await c.query<ClassCard>(
        `select cl.id, cl.name, count(distinct s.id)::int as students,
                round(100.0 * count(a.*) filter (where a.status <> 'absent') / nullif(count(a.*), 0))::float8 as attendance
         from classes cl
         left join students s on s.class_id = cl.id and s.school_id = cl.school_id and s.status = 'active'
         left join student_attendance a on a.student_id = s.id and a.school_id = s.school_id and a.date >= $1
         group by cl.id, cl.name having $2::uuid is null or cl.teacher_id = $2 or exists (select 1 from class_subjects cs where cs.class_id = cl.id and cs.teacher_id = $2) order by cl.name`,
        [addDays(lagosToday(), -30), teacherId]
      )
    ).rows;
    return { rows: list.rows, total: count.rows[0].n, classes: cl.rows, active, cards };
  });

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (classId) params.set("class", classId);
    if (p > 1) params.set("page", String(p));
    const s = params.toString();
    return s ? `/students?${s}` : "/students";
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Students</h1>
          <p className="text-sm text-neutral-500">{total} found</p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <Link href="/students/import" className={btnSecondary}>
              Import CSV
            </Link>
            <Link href="/students/new" className={btnPrimary}>
              Add student
            </Link>
          </div>
        )}
      </div>

      {canEdit && !q && !classId && page === 1 && (
        <>
          <section className={`${hero} space-y-3`} aria-label="Enrolment">
            <p className="text-sm font-medium text-white/85">Enrolment</p>
            <p className="flex flex-wrap items-end gap-x-2">
              <span className="text-4xl font-semibold leading-tight">{active}</span>
              <span className="pb-1 text-sm text-white/85">active students</span>
            </p>
            <Progress onDark percent={total > 0 ? (active / total) * 100 : 0} label="Active students" />
            <p className="text-xs text-white/85">
              {cards.length} {cards.length === 1 ? "class" : "classes"} · {total - active} not active
            </p>
          </section>
          {cards.length > 0 && (
            <section className="grid grid-cols-2 gap-3" aria-label="Classes">
              {cards.map((k) => (
                <Link key={k.id} href={`/students?class=${k.id}`} className="space-y-1 rounded-lg border border-neutral-200 bg-white p-4 shadow-sm hover:bg-neutral-50">
                  <p className="text-lg font-semibold text-brand-700">{k.name}</p>
                  <p className="text-xs text-neutral-500">
                    {k.students} {k.students === 1 ? "student" : "students"}
                  </p>
                  <p className="flex justify-between pt-1 text-xs">
                    <span className="text-neutral-500">Attendance</span>
                    <span className="font-semibold">{k.attendance === null ? "—" : `${k.attendance}%`}</span>
                  </p>
                </Link>
              ))}
            </section>
          )}
        </>
      )}

      <form method="get" className="flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Search name or admission no." className={`${input} min-w-0 flex-1`} />
        <select name="class" defaultValue={classId ?? ""} className={`${input} w-auto`}>
          <option value="">{user.role === "teacher" ? "All my assigned classes" : "All classes"}</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button className={btnSecondary}>Search</button>
      </form>

      {rows.length === 0 ? (
        <div className={`${card} text-sm text-neutral-600`}>
          {q || classId ? (
            "No students match that search."
          ) : canEdit ? (
            <>
              No students yet. <Link href="/students/new" className="underline">Add one</Link> or{" "}
              <Link href="/students/import" className="underline">import a list</Link>.
            </>
          ) : (
            "No students yet."
          )}
        </div>
      ) : (
        <ul className={`${card} divide-y divide-neutral-100 p-0`}>
          {rows.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700" aria-hidden>
                  {s.full_name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                </span>
                <div className="min-w-0">
                  <Link href={`/students/${s.id}`} aria-label={`View profile for ${s.full_name}`} className="group inline-flex max-w-full items-center gap-1 truncate font-semibold text-[#14284b] underline decoration-[#c9a227] decoration-2 underline-offset-4 transition-colors hover:text-[#9a7412] focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9a227]"><span className="truncate">{s.full_name}</span><span aria-hidden="true" className="shrink-0 text-xs text-[#9a7412] opacity-80 group-hover:translate-x-0.5">View profile →</span></Link>
                  <p className="truncate text-sm text-neutral-500">
                    {s.admission_no} · {s.class_name ?? "No class"}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {s.status !== "active" && <span className={`${badge} capitalize`}>{s.status}</span>}
                {canEdit && s.status === "active" && s.owed > 0 && <span className={`${badge} bg-red-50 text-red-700`}>{naira(s.owed)} owed</span>}
                {canEdit && (
                  <Link href={`/students/${s.id}/edit`} className={btnSmall}>
                    Edit
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          {page > 1 ? (
            <Link href={link(page - 1)} className={btnSecondary}>
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-neutral-500">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link href={link(page + 1)} className={btnSecondary}>
              Next
            </Link>
          ) : (
            <span />
          )}
        </div>
      )}
    </>
  );
}
