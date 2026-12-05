import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import ActionForm from "@/components/ActionForm";
import { badge, btnPrimary, btnSmall, btnDanger, card, input, label } from "@/lib/ui";
import { addStaff, giveLogin, resetPassword, setActive } from "./actions";

type Row = {
  id: string;
  full_name: string;
  role: string;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  has_login: boolean;
  staff_no: string | null;
  position: string | null;
};

export default async function StaffPage() {
  const user = await requireUser("proprietor", "admin");

  const staff = await withTenant(user.schoolId, async (c) =>
    (
      await c.query<Row>(
        `select u.id, u.full_name, u.role, u.email, u.phone, u.is_active,
                (u.auth_user_id is not null) as has_login, p.staff_no, p.position
         from users u left join staff_profiles p on p.user_id = u.id
         where u.role in ('proprietor', 'admin', 'teacher', 'secretary')
         order by (u.role = 'proprietor') desc, u.is_active desc, u.full_name`
      )
    ).rows
  );

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Staff</h1>
        <p className="text-sm text-neutral-500">Add teachers and admins, and give them a login. <a href="/staff/attendance" className="underline">Gate attendance</a></p>
      </div>

      <section className={`${card} space-y-4`}>
        <h2 className="text-base font-semibold">Add a staff member</h2>
        <ActionForm action={addStaff} resetOnSuccess className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>
              Full name
              <input name="full_name" required maxLength={120} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Role
              <select name="role" className={`${input} mt-1`} defaultValue="teacher">
                <option value="teacher">Teacher</option>
                <option value="secretary">Secretary (exam printing)</option>
                {user.role === "proprietor" && <option value="admin">Admin</option>}
              </select>
            </label>
            <label className={label}>
              Phone (optional)
              <input name="phone" type="tel" inputMode="tel" placeholder="0801 234 5678" className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Email (creates their login)
              <input name="email" type="email" placeholder="Leave empty for no login yet" className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Staff number (optional)
              <input name="staff_no" maxLength={40} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Position (optional)
              <input name="position" maxLength={80} placeholder="Mathematics teacher" className={`${input} mt-1`} />
            </label>
          </div>
          <button className={btnPrimary}>Add staff member</button>
        </ActionForm>
      </section>

      <section className="space-y-3">
        {staff.map((s) => {
          const manageable = s.role === "teacher" || s.role === "secretary" || (s.role === "admin" && user.role === "proprietor");
          return (
            <div key={s.id} className={`${card} space-y-3`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{s.full_name}</p>
                  <p className="truncate text-sm text-neutral-500">
                    {[s.position, s.staff_no, s.phone, s.email].filter(Boolean).join(" · ") || "No contact details"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <span className={`${badge} capitalize`}>{s.role}</span>
                  {!s.has_login && <span className={badge}>No login</span>}
                  {!s.is_active && <span className={`${badge} bg-red-50 text-red-700`}>Inactive</span>}
                </div>
              </div>

              {manageable && (
                <div className="space-y-2 border-t border-neutral-100 pt-3">
                  {/* One form for both cases, so the temporary password stays on screen after the list refreshes. */}
                  <ActionForm
                    key="login"
                    action={s.has_login ? resetPassword : giveLogin}
                    confirm={s.has_login ? `Reset the password for ${s.full_name}? They will be signed out.` : undefined}
                    className="flex flex-wrap items-end gap-2"
                  >
                    <input type="hidden" name="user_id" value={s.id} />
                    {s.has_login ? (
                      <button className={btnSmall}>Reset password</button>
                    ) : (
                      <>
                        <label className="min-w-0 flex-1 text-xs font-medium text-neutral-600">
                          Email for their login
                          <input
                            name="email"
                            type="email"
                            required
                            defaultValue={s.email ?? ""}
                            className={`${input} mt-1 py-1.5 text-sm`}
                          />
                        </label>
                        <button className={btnSmall}>Create login</button>
                      </>
                    )}
                  </ActionForm>

                  {s.id !== user.userId && (
                    <ActionForm
                      action={setActive}
                      confirm={s.is_active ? `Deactivate ${s.full_name}? They will be signed out and can't sign in.` : undefined}
                    >
                      <input type="hidden" name="user_id" value={s.id} />
                      <input type="hidden" name="active" value={s.is_active ? "false" : "true"} />
                      <button className={s.is_active ? btnDanger : btnSmall}>{s.is_active ? "Deactivate" : "Reactivate"}</button>
                    </ActionForm>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}
