"use server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/db";
import { normalisePhone } from "@/lib/phone";
import { PIN_RE, pinToPassword } from "@/lib/pin";
import { str, type FormState } from "@/lib/form";

const WRONG = "Wrong phone number or PIN.";

/** Parent sign-in with phone number + 6-digit PIN. Five wrong PINs lock the account for 15 minutes. */
export async function signInWithPhone(_: FormState, fd: FormData): Promise<FormState> {
  const phone = normalisePhone(str(fd, "phone"));
  const pin = String(fd.get("pin") ?? "");
  if (!phone || !PIN_RE.test(pin)) return { error: WRONG };

  const { rows } = await pool.query("select l_user_id, l_email, l_locked from phone_login_lookup($1)", [phone]);
  if (rows.length === 0) return { error: WRONG };
  if (rows.length > 1) return { error: "This number is linked to more than one account. Please ask your school for help." };
  const acct = rows[0];
  if (acct.l_locked) return { error: "Too many wrong PINs. Try again in 15 minutes, or ask your school for a new invite link." };

  try {
    await auth.api.signInEmail({ body: { email: acct.l_email, password: pinToPassword(pin) }, headers: await headers() });
  } catch {
    await pool.query("select phone_login_failed($1)", [acct.l_user_id]);
    return { error: WRONG };
  }
  await pool.query("select phone_login_ok($1)", [acct.l_user_id]);
  return { message: "ok" };
}
