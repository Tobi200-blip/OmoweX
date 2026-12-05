import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { todayIso, UUID_RE } from "@/lib/form";
import { card } from "@/lib/ui";
import StudentForm from "../../StudentForm";
import { updateStudent } from "../../actions";
import Guardians, { type Guardian } from "./Guardians";

export default async function EditStudentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("proprietor", "admin");
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const { student, classes, guardians } = await withTenant(user.schoolId, async (c) => {
    const s = await c.query(
      `select id, admission_no, full_name, gender, to_char(date_of_birth, 'YYYY-MM-DD') as date_of_birth,
              class_id, status
       from students where id = $1`,
      [id]
    );
    const cl = await c.query<{ id: string; name: string }>("select id, name from classes order by name");
    const g = await c.query<Guardian>(
      `select u.id, u.full_name, u.phone, u.email, (u.auth_user_id is not null) as has_login, u.is_active, u.pin_set,
              g.relationship, g.is_primary
       from student_guardians g join users u on u.id = g.parent_id and u.school_id = g.school_id
       where g.student_id = $1
       order by g.is_primary desc, u.full_name`,
      [id]
    );
    return { student: s.rows[0], classes: cl.rows, guardians: g.rows };
  });
  if (!student) notFound();

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Edit student</h1>
      <div className={card}>
        <StudentForm action={updateStudent} classes={classes} initial={student} submitLabel="Save changes" showStatus maxDob={todayIso()} />
      </div>
      <Guardians studentId={student.id} guardians={guardians} />
    </>
  );
}
