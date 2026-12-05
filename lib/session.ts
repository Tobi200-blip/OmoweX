import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { pool, withTenant } from "@/lib/db";

export type Role = "proprietor" | "admin" | "teacher" | "parent" | "secretary";

export type CurrentUser = {
  userId: string; // users.id (our table)
  authUserId: string; // Better Auth user id
  schoolId: string;
  schoolName: string;
  role: Role;
  fullName: string;
  mustChangePassword: boolean;
};

/** Returns the logged-in user with school and role, or null. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;

  // Runs before a tenant is known, so it goes through the security-definer function.
  const { rows } = await pool.query(
    "select u_id, u_school_id, u_role from resolve_auth_user($1)",
    [session.user.id]
  );
  const link = rows[0];
  if (!link) return null; // Better Auth account with no school user, or deactivated

  // Now the tenant is known, so read the rest under RLS.
  const info = await withTenant(link.u_school_id, async (c) => {
    const u = await c.query("select full_name, must_change_password from users where id = $1", [link.u_id]);
    const s = await c.query("select name from schools where id = $1", [link.u_school_id]);
    return {
      fullName: u.rows[0]?.full_name as string,
      mustChange: u.rows[0]?.must_change_password === true,
      schoolName: s.rows[0]?.name as string,
    };
  });

  return {
    userId: link.u_id,
    authUserId: session.user.id,
    schoolId: link.u_school_id,
    schoolName: info.schoolName,
    role: link.u_role as Role,
    fullName: info.fullName,
    mustChangePassword: info.mustChange,
  };
});

/**
 * A parent can use the app while at least one linked child is still enrolled, or still owes fees
 * (so a family can settle a balance after the child has left).
 */
const parentHasAccess = cache(async (schoolId: string, parentId: string) =>
  withTenant(schoolId, async (c) => {
    const r = await c.query<{ ok: boolean }>(
      `select exists (
         select 1 from student_guardians g
         join students s on s.id = g.student_id and s.school_id = g.school_id
         where g.parent_id = $1
           and (s.status = 'active'
                or exists (select 1 from fee_balances b where b.student_id = s.id and b.school_id = s.school_id and b.balance > 0))
       ) as ok`,
      [parentId]
    );
    return r.rows[0].ok;
  })
);

/**
 * For pages and server actions: redirects to /login if not signed in, to /change-password while a temporary
 * password is still in use, and to /dashboard if the role isn't allowed.
 */
export async function requireUser(...roles: Role[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  if (user.role === "parent" && !(await parentHasAccess(user.schoolId, user.userId))) redirect("/no-students");
  if (roles.length && !roles.includes(user.role)) redirect("/dashboard");
  return user;
}

/** For API routes: returns the user, or a Response (401/403) to return immediately. */
export async function requireApiUser(...roles: Role[]): Promise<CurrentUser | Response> {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.mustChangePassword) return Response.json({ error: "Change your temporary password first" }, { status: 403 });
  if (roles.length && !roles.includes(user.role)) {
    return Response.json({ error: "Not allowed" }, { status: 403 });
  }
  return user;
}
