"use server";
import { revalidatePath } from "next/cache";
import { requireUser, type CurrentUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { cleanEmail, createAuthLogin, emailClash, phoneClash, setLoginPassword, tempPassword } from "@/lib/accounts";
import { normalisePhone } from "@/lib/phone";
import { dbError, str, UUID_RE, type FormState } from "@/lib/form";

const NOTE = "Share it with them privately. They must choose their own password when they first sign in. It will not be shown again.";
const EMAIL_TAKEN = "That email already has an account. Use a different email.";
const PHONE_TAKEN = "Someone in your school already has that phone number.";

/** Proprietors can't be changed here. Only the proprietor can manage admins. Teachers and parents: any admin. */
function canManage(actor: CurrentUser, target: { role: string }) {
  if (target.role === "proprietor") return false;
  if (target.role === "admin") return actor.role === "proprietor";
  return true;
}

export async function addStaff(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const fullName = str(fd, "full_name");
  const role = str(fd, "role");
  const phoneRaw = str(fd, "phone");
  const emailRaw = str(fd, "email");
  const staffNo = str(fd, "staff_no");
  const position = str(fd, "position");

  if (fullName.length < 2 || fullName.length > 120) return { error: "Enter the person's full name." };
  if (role !== "teacher" && role !== "admin" && role !== "secretary") return { error: "Choose teacher, secretary or admin." };
  if (role === "admin" && actor.role !== "proprietor") return { error: "Only the proprietor can add an admin." };
  const phone = phoneRaw ? normalisePhone(phoneRaw) : null;
  if (phoneRaw && !phone) return { error: "That phone number doesn't look right. Example: 0801 234 5678." };
  const email = emailRaw ? cleanEmail(emailRaw) : null;
  if (emailRaw && !email) return { error: "That email address doesn't look right." };
  if (staffNo.length > 40 || position.length > 80) return { error: "Staff number or position is too long." };

  const password = email ? tempPassword() : null;
  try {
    await withTenant(actor.schoolId, async (c) => {
      const authId = email ? await createAuthLogin(c, fullName, email, password!) : null;
      const u = await c.query(
        `insert into users (school_id, auth_user_id, role, full_name, email, phone, must_change_password)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [actor.schoolId, authId, role, fullName, email, phone, !!email]
      );
      await c.query(
        `insert into staff_profiles (user_id, school_id, staff_no, position, date_joined)
         values ($1, $2, $3, $4, current_date)`,
        [u.rows[0].id, actor.schoolId, staffNo || null, position || null]
      );
    });
  } catch (e) {
    if (emailClash(e)) return { error: EMAIL_TAKEN };
    if (phoneClash(e)) return { error: PHONE_TAKEN };
    return { error: dbError(e) };
  }

  revalidatePath("/staff");
  return {
    message: email
      ? `Added ${fullName}. Sign-in email: ${email}\nTemporary password: ${password}\n${NOTE}`
      : `Added ${fullName}. They have no login yet. Add their email in the list below to create one.`,
  };
}

export async function giveLogin(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const id = str(fd, "user_id");
  const email = cleanEmail(str(fd, "email"));
  if (!UUID_RE.test(id)) return { error: "Person not found." };
  if (!email) return { error: "Enter a valid email address." };

  const password = tempPassword();
  try {
    const result = await withTenant(actor.schoolId, async (c) => {
      const t = await c.query("select full_name, role, auth_user_id from users where id = $1", [id]);
      const target = t.rows[0];
      if (!target) return "missing" as const;
      if (!canManage(actor, target)) return "forbidden" as const;
      if (target.auth_user_id) return "has-login" as const;

      const authId = await createAuthLogin(c, target.full_name, email, password);
      await c.query("update users set auth_user_id = $2, email = $3, must_change_password = true where id = $1", [
        id,
        authId,
        email,
      ]);
      return target.full_name as string;
    });
    if (result === "missing") return { error: "Person not found." };
    if (result === "forbidden") return { error: "You can't change that account." };
    if (result === "has-login") return { error: "They already have a login." };

    revalidatePath("/staff");
    return { message: `Login created for ${result}. Sign-in email: ${email}\nTemporary password: ${password}\n${NOTE}` };
  } catch (e) {
    if (emailClash(e)) return { error: EMAIL_TAKEN };
    return { error: dbError(e) };
  }
}

export async function resetPassword(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const id = str(fd, "user_id");
  if (!UUID_RE.test(id)) return { error: "Person not found." };

  const password = tempPassword();
  try {
    const result = await withTenant(actor.schoolId, async (c) => {
      const t = await c.query("select full_name, role, auth_user_id, email from users where id = $1", [id]);
      const target = t.rows[0];
      if (!target || !target.auth_user_id) return "missing" as const;
      if (!canManage(actor, target)) return "forbidden" as const;

      await setLoginPassword(c, target.auth_user_id, password);
      await c.query("update users set must_change_password = true where id = $1", [id]);
      return target as { full_name: string; email: string | null };
    });
    if (result === "missing") return { error: "Person not found, or they have no login yet." };
    if (result === "forbidden") return { error: "You can't change that account." };

    revalidatePath("/staff");
    return {
      message: `New temporary password for ${result.full_name} (${result.email}): ${password}\nThey were signed out everywhere. ${NOTE}`,
    };
  } catch (e) {
    return { error: dbError(e) };
  }
}

export async function setActive(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const id = str(fd, "user_id");
  const active = str(fd, "active") === "true";
  if (!UUID_RE.test(id)) return { error: "Person not found." };
  if (id === actor.userId) return { error: "You can't deactivate your own account." };

  try {
    const result = await withTenant(actor.schoolId, async (c) => {
      const t = await c.query("select role, auth_user_id from users where id = $1", [id]);
      const target = t.rows[0];
      if (!target) return "missing" as const;
      if (!canManage(actor, target)) return "forbidden" as const;

      await c.query("update users set is_active = $2 where id = $1", [id, active]);
      // Kick them out straight away; the sign-in hook stops them coming back while inactive.
      if (!active && target.auth_user_id) await c.query(`delete from "session" where "userId" = $1`, [target.auth_user_id]);
      return "ok" as const;
    });
    if (result === "missing") return { error: "Person not found." };
    if (result === "forbidden") return { error: "You can't change that account." };
  } catch (e) {
    return { error: dbError(e) };
  }
  revalidatePath("/staff");
  revalidatePath("/students", "layout");
  return { message: active ? "Account reactivated." : "Account deactivated. They were signed out." };
}
