import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { UUID_RE } from "@/lib/form";
import { badge, btnSecondary, card } from "@/lib/ui";
import { naira } from "@/lib/dates";

type Student = {
  id: string; admission_no: string; full_name: string; gender: string | null;
  date_of_birth: string | null; status: string; photo_url: string | null;
  created_at: string; class_name: string | null; class_id: string | null;
};
type Guardian = { full_name: string; phone: string | null; email: string | null; relationship: string | null; is_primary: boolean };

export default async function StudentProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("proprietor", "admin", "teacher", "parent");
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const isSchoolAdmin = user.role === "proprietor" || user.role === "admin";
  const canSeeFinance = isSchoolAdmin || user.role === "parent";

  const data = await withTenant(user.schoolId, async (c) => {
    const student = (await c.query<Student>(
      `select s.id, s.admission_no, s.full_name, s.gender,
              to_char(s.date_of_birth, 'DD Mon YYYY') as date_of_birth,
              s.status, s.photo_url, to_char(s.created_at, 'DD Mon YYYY') as created_at,
              s.class_id, cl.name as class_name
       from students s left join classes cl on cl.id = s.class_id and cl.school_id = s.school_id
       where s.id = $1
         and (
           $2::boolean
           or ($3::uuid is not null and exists (
             select 1 from student_guardians g where g.student_id = s.id and g.parent_id = $3
           ))
           or ($4::uuid is not null and (
             exists (select 1 from classes fc where fc.id = s.class_id and fc.teacher_id = $4)
             or exists (select 1 from class_subjects cs where cs.class_id = s.class_id and cs.teacher_id = $4)
           ))
         )`,
      [id, isSchoolAdmin, user.role === "parent" ? user.userId : null, user.role === "teacher" ? user.userId : null]
    )).rows[0];
    if (!student) return null;

    const guardians = user.role === "teacher" ? [] : (await c.query<Guardian>(
      `select u.full_name, u.phone, u.email, g.relationship, g.is_primary
       from student_guardians g join users u on u.id = g.parent_id and u.school_id = g.school_id
       where g.student_id = $1 and ($2::uuid is null or g.parent_id = $2)
       order by g.is_primary desc, u.full_name`,
      [id, user.role === "parent" ? user.userId : null]
    )).rows;

    const term = (await c.query<{ id: string; name: string; session: string; starts_on: string | null; ends_on: string | null }>(
      `select t.id, t.name, a.name as session, t.starts_on::text, t.ends_on::text
       from terms t join academic_sessions a on a.id = t.session_id and a.school_id = t.school_id
       where t.is_current order by t.starts_on desc nulls last limit 1`
    )).rows[0] ?? null;

    const attendance = term ? (await c.query<{ total: number; present: number; absent: number; late: number }>(
      `select count(*)::int as total,
              count(*) filter (where status = 'present')::int as present,
              count(*) filter (where status = 'absent')::int as absent,
              count(*) filter (where status = 'late')::int as late
       from student_attendance
       where student_id = $1 and ($2::date is null or date >= $2) and ($3::date is null or date <= $3)`,
      [id, term.starts_on, term.ends_on]
    )).rows[0] : { total: 0, present: 0, absent: 0, late: 0 };

    const results = term ? (await c.query<{ scored: number; possible: number; subjects: number; teacher_remark: string | null; principal_remark: string | null; published: boolean }>(
      `select coalesce(sum(sc.score),0)::float8 as scored,
              coalesce(sum(ac.max_score),0)::float8 as possible,
              count(distinct sc.subject_id)::int as subjects,
              rr.teacher_remark, rr.principal_remark, coalesce(rr.is_published,false) as published
       from students s
       left join scores sc on sc.student_id = s.id and sc.school_id = s.school_id and sc.term_id = $2
         and ($3::uuid is null or exists (select 1 from classes fc where fc.id = s.class_id and fc.teacher_id = $3)
           or exists (select 1 from class_subjects cs where cs.class_id = s.class_id and cs.subject_id = sc.subject_id and cs.teacher_id = $3))
       left join assessment_components ac on ac.id = sc.component_id and ac.school_id = sc.school_id
       left join report_remarks rr on rr.student_id = s.id and rr.term_id = $2
       where s.id = $1
         and ($4::boolean = false or coalesce(rr.is_published, false))
       group by rr.teacher_remark, rr.principal_remark, rr.is_published`,
      [id, term.id, user.role === "teacher" ? user.userId : null, user.role === "parent"]
    )).rows[0] : null;

    const fee = canSeeFinance && term ? (await c.query<{ balance: number; paid: number }>(
      `select coalesce(balance,0)::float8 as balance, coalesce(paid,0)::float8 as paid
       from fee_balances where student_id = $1 and term_id = $2`, [id, term.id]
    )).rows[0] ?? { balance: 0, paid: 0 } : null;

    return { student, guardians, term, attendance, results, fee };
  });

  if (!data) notFound();
  const { student, guardians, term, attendance, results, fee } = data;
  const attendanceRate = attendance.total ? Math.round(((attendance.present + attendance.late) / attendance.total) * 100) : null;
  const average = results && results.possible > 0 ? Math.round((results.scored / results.possible) * 1000) / 10 : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.12em] text-[#718096]">Students / Profile</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#14284b]">Student profile</h1>
        </div>
        {isSchoolAdmin && <Link href={`/students/${student.id}/edit`} className={btnSecondary}>Edit student</Link>}
      </div>

      <section className="flex flex-wrap items-center gap-4 rounded-xl border border-[#e5e9f0] bg-white p-5">
        <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-[#f6f5f0] text-lg font-bold text-[#14284b]">
          {student.photo_url ? <img src={student.photo_url} alt="" className="h-full w-full object-cover" /> : student.full_name.split(" ").map(x => x[0]).slice(0,2).join("").toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold text-[#14284b]">{student.full_name}</h2>
          <p className="mt-1 text-sm text-[#718096]">{student.admission_no} · {student.class_name ?? "No class assigned"}</p>
          <p className="mt-1 text-xs text-[#718096]">Enrolled {student.created_at}</p>
        </div>
        <span className={badge + " capitalize"}>{student.status}</span>
      </section>

      <nav className="flex gap-2 overflow-x-auto rounded-xl border border-[#e5e9f0] bg-white p-2 text-sm" aria-label="Student profile sections">
        <a className="rounded-lg bg-[#14284b] px-3 py-2 font-semibold text-white" href="#overview">Overview</a>
        <a className="rounded-lg px-3 py-2 text-[#14284b] hover:bg-[#f6f5f0]" href="#attendance">Attendance</a>
        <a className="rounded-lg px-3 py-2 text-[#14284b] hover:bg-[#f6f5f0]" href="#results">Results</a>
        {canSeeFinance && <a className="rounded-lg px-3 py-2 text-[#14284b] hover:bg-[#f6f5f0]" href="#fees">Fees</a>}
        {user.role !== "teacher" && <a className="rounded-lg px-3 py-2 text-[#14284b] hover:bg-[#f6f5f0]" href="#guardians">Guardians</a>}
      </nav>

      <section id="overview" className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <h3 className="font-bold text-[#14284b]">Personal information</h3>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 text-sm">
            <Info label="Full name" value={student.full_name} />
            <Info label="Admission number" value={student.admission_no} />
            <Info label="Date of birth" value={student.date_of_birth ?? "Not recorded"} />
            <Info label="Gender" value={student.gender ?? "Not recorded"} />
            <Info label="Current class" value={student.class_name ?? "Not assigned"} />
            <Info label="Student status" value={student.status} />
          </dl>
        </div>
        <div id="guardians" className={card}>
          <h3 className="font-bold text-[#14284b]">Parent / guardian</h3>
          {user.role === "teacher" ? <p className="mt-3 text-sm text-[#718096]">Guardian contact details are restricted on the teacher profile.</p> : guardians.length ? (
            <div className="mt-3 space-y-4">
              {guardians.map((g,i) => <div key={i} className="border-t border-[#e5e9f0] pt-3 text-sm">
                <p className="font-semibold text-[#14284b]">{g.full_name} {g.is_primary && <span className="text-xs font-medium text-[#9a7412]">· Primary</span>}</p>
                <p className="mt-1 text-[#718096]">{g.relationship ?? "Guardian"}{g.phone ? " · " + g.phone : ""}</p>
                {g.email && <p className="mt-1 text-[#718096]">{g.email}</p>}
              </div>)}
            </div>
          ) : <p className="mt-3 text-sm text-[#718096]">No guardian linked to this profile yet.</p>}
        </div>
      </section>

      <section id="attendance" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="font-bold text-[#14284b]">Attendance</h3><p className="mt-1 text-xs text-[#718096]">{term ? term.name + " · " + term.session : "No current term"}</p></div>
          <p className="text-2xl font-bold text-[#14284b]">{attendanceRate === null ? "—" : attendanceRate + "%"}</p>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
          <Metric label="Present" value={attendance.present} />
          <Metric label="Absent" value={attendance.absent} />
          <Metric label="Late" value={attendance.late} />
        </div>
      </section>

      <section id="results" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="font-bold text-[#14284b]">Academic results</h3><p className="mt-1 text-xs text-[#718096]">{term ? term.name + " · " + term.session : "No current term"}</p></div>
          <p className="text-2xl font-bold text-[#14284b]">{average === null ? "—" : average + "%"}</p>
        </div>
        {results && <p className="mt-2 text-sm text-[#718096]">{results.subjects} subject{results.subjects === 1 ? "" : "s"} with scores · {results.published ? "Report published" : "Report not published"}</p>}
        {results?.teacher_remark && <p className="mt-3 rounded-lg bg-[#f6f5f0] p-3 text-sm text-[#526078]">Teacher remark: {results.teacher_remark}</p>}
        {isSchoolAdmin && results?.principal_remark && <p className="mt-2 rounded-lg bg-[#f6f5f0] p-3 text-sm text-[#526078]">Principal remark: {results.principal_remark}</p>}
      </section>

      {canSeeFinance && <section id="fees" className={card}>
        <h3 className="font-bold text-[#14284b]">Fees · {term?.name ?? "Current term"}</h3>
        {fee ? <div className="mt-3 grid grid-cols-2 gap-3 text-sm"><Metric label="Paid" value={naira(fee.paid)} /><Metric label="Outstanding" value={naira(Math.max(0, fee.balance))} /></div> : <p className="mt-2 text-sm text-[#718096]">No fee balance recorded for this term.</p>}
      </section>}

      <div className="flex flex-wrap gap-2">
        <Link href={user.role === "parent" ? "/dashboard" : "/students"} className={btnSecondary}>{user.role === "parent" ? "Back to dashboard" : "Back to students"}</Link>
        {isSchoolAdmin && <Link href={`/students/${student.id}/edit`} className={btnSecondary}>Edit record</Link>}
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-[#718096]">{label}</dt><dd className="mt-1 font-medium text-[#17243b]">{value}</dd></div>;
}
function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg bg-[#f6f5f0] p-3"><p className="text-xs text-[#718096]">{label}</p><p className="mt-1 font-semibold text-[#14284b]">{value}</p></div>;
}
