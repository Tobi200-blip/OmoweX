import type { CurrentUser, Role } from "@/lib/session";
import { redirect } from "next/navigation";

/**
 * One place that says who may do what. Features ask can(user, "action", facts) instead of repeating role checks.
 * "facts" are things only the database knows (is this teacher the form teacher of the class?), looked up by the caller.
 * Parents only ever see their own children, which is enforced where the data is read.
 */
export type Action =
  | "staff:manage"
  | "fees:read"
  | "fees:write"
  | "scores:write"
  | "attendance:mark"
  | "calendar:write"
  | "roster:manage"
  | "roster:view"
  | "roster:swap"
  | "exam:submit"
  | "exam:review"
  | "exam:print"
  | "gate:scan";

export type Facts = { teachesSubject?: boolean; isFormTeacher?: boolean };

const ADMIN: Role[] = ["proprietor", "admin"];
const STAFF: Role[] = ["proprietor", "admin", "teacher"];

const RULES: Record<Action, (role: Role, f: Facts) => boolean> = {
  "staff:manage": (r) => ADMIN.includes(r),
  "fees:read": (r) => ADMIN.includes(r),
  "fees:write": (r) => ADMIN.includes(r),
  "scores:write": (r, f) => ADMIN.includes(r) || (r === "teacher" && !!f.teachesSubject),
  "attendance:mark": (r, f) => ADMIN.includes(r) || (r === "teacher" && !!f.isFormTeacher),
  "calendar:write": (r) => ADMIN.includes(r),
  "roster:manage": (r) => ADMIN.includes(r),
  "roster:view": (r) => STAFF.includes(r),
  "roster:swap": (r) => r === "teacher" || r === "admin",
  "exam:submit": (r) => r === "teacher",
  "exam:review": (r) => ADMIN.includes(r),
  "exam:print": (r) => ADMIN.includes(r) || r === "secretary",
  "gate:scan": (r) => ADMIN.includes(r),
};

export function can(user: Pick<CurrentUser, "role">, action: Action, facts: Facts = {}): boolean {
  return RULES[action](user.role, facts);
}

/** For server actions: sends the person back to their dashboard if they may not do this. */
export function requireCan(user: Pick<CurrentUser, "role">, action: Action, facts: Facts = {}) {
  if (!can(user, action, facts)) redirect("/dashboard");
}
