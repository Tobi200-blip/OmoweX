"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { audit } from "@/lib/audit";
import { createAuthLogin, tempPassword } from "@/lib/accounts";
import { newInviteToken } from "@/lib/pin";
import { dbError, str, UUID_RE, type FormState } from "@/lib/form";

const INVITE_DAYS = 7;

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (host) return `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
  return process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
}

/**
 * Makes a one-time link for a parent to choose a PIN. After that they sign in with phone number + PIN.
 * Making a new link cancels any earlier unused one, and lets the parent choose a new PIN if they forgot theirs.
 */
export async function inviteParent(_: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireUser("proprietor", "admin");
  const id = str(fd, "user_id");
  if (!UUID_RE.test(id)) return { error: "Parent not found." };

  const { token, hash } = newInviteToken();
  try {
    const result = await withTenant(actor.schoolId, async (c) => {
      const t = await c.query("select full_name, role, phone, email, is_active, auth_user_id from users where id = $1", [id]);
      const p = t.rows[0];
      if (!p || p.role !== "parent") return "missing" as const;
      if (!p.phone) return "no-phone" as const;
      if (!p.is_active) return "inactive" as const;
      if (p.auth_user_id && p.email) return "has-email" as const;

      if (!p.auth_user_id) {
        // PIN-only parents have no real email. The login needs one internally, so we make a private placeholder.
        const authId = await createAuthLogin(c, p.full_name, `${id}@parents.omowex.invalid`, tempPassword());
        await c.query("update users set auth_user_id = $2 where id = $1", [id, authId]);
      }
      await c.query("delete from parent_invites where user_id = $1 and used_at is null", [id]);
      await c.query(
        `insert into parent_invites (school_id, user_id, token_hash, expires_at)
         values ($1, $2, $3, now() + make_interval(days => $4))`,
        [actor.schoolId, id, hash, INVITE_DAYS]
      );
      await audit(c, actor, {
        action: "parent.invite",
        entity: "user",
        entityId: id,
        summary: `Made a sign-in invite link for ${p.full_name}`,
      });
      return p as { full_name: string };
    });
    if (result === "missing") return { error: "Parent not found." };
    if (result === "no-phone") return { error: "This parent has no phone number. Add one first." };
    if (result === "has-email") return { error: "This parent signs in with email. Use Reset password instead." };
    if (result === "inactive") return { error: "This parent is deactivated. Reactivate them first." };

    revalidatePath("/students");
    const link = `${await origin()}/invite/${token}`;
    return {
      message: `Invite link for ${result.full_name} (valid ${INVITE_DAYS} days, works once):\n${link}\nSend it to them on WhatsApp or SMS. They choose a 6-digit PIN, then sign in with their phone number and PIN. It will not be shown again.`,
    };
  } catch (e) {
    return { error: dbError(e) };
  }
}
