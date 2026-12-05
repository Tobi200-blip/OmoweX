"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { pool, withTenant } from "@/lib/db";
import { setLoginPassword } from "@/lib/accounts";
import { hashToken, PIN_RE, pinToPassword, weakPin } from "@/lib/pin";
import { type FormState } from "@/lib/form";

const BAD_LINK = "This link has expired or was already used. Ask your school for a new one.";

export async function acceptInvite(token: string, _: FormState, fd: FormData): Promise<FormState> {
  const pin = String(fd.get("pin") ?? "");
  const confirm = String(fd.get("confirm") ?? "");
  if (!PIN_RE.test(pin)) return { error: "Your PIN must be exactly 6 digits." };
  if (pin !== confirm) return { error: "The two PINs don't match." };
  if (weakPin(pin)) return { error: "That PIN is too easy to guess. Avoid 123456 or repeated digits." };

  const hash = hashToken(token);
  // Claim the invite first. Only one request can ever claim it.
  const { rows } = await pool.query("select i_school_id, i_user_id, i_auth_user_id from invite_accept($1)", [hash]);
  const inv = rows[0];
  if (!inv) return { error: BAD_LINK };

  const email = await withTenant(inv.i_school_id, async (c) => {
    await setLoginPassword(c, inv.i_auth_user_id, pinToPassword(pin));
    await c.query(
      "update users set pin_set = true, pin_failed = 0, pin_locked_until = null, must_change_password = false where id = $1",
      [inv.i_user_id]
    );
    const r = await c.query(`select email from "user" where id = $1`, [inv.i_auth_user_id]);
    return r.rows[0]?.email as string;
  });

  await auth.api.signInEmail({ body: { email, password: pinToPassword(pin) }, headers: await headers() });
  redirect("/dashboard");
}
