import ActionForm from "@/components/ActionForm";
import { badge, btnDanger, btnPrimary, btnSmall, card, input, label } from "@/lib/ui";
import { giveLogin, resetPassword, setActive } from "@/app/(app)/staff/actions";
import { addGuardian, removeGuardian } from "../../guardian-actions";
import ParentInvite from "./ParentInvite";

export type Guardian = {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  has_login: boolean;
  is_active: boolean;
  pin_set: boolean;
  relationship: string | null;
  is_primary: boolean;
};

export default function Guardians({ studentId, guardians }: { studentId: string; guardians: Guardian[] }) {
  return (
    <section className={`${card} space-y-4`}>
      <div>
        <h2 className="text-base font-semibold">Parents and guardians</h2>
        <p className="text-sm text-neutral-500">
          They get attendance, results and fee notifications on the phone number you enter. Add an email to give them a
          parent-portal login.
        </p>
      </div>

      {guardians.length === 0 ? (
        <p className="text-sm text-neutral-500">No guardian added yet.</p>
      ) : (
        <ul className="space-y-3">
          {guardians.map((g) => (
            <li key={g.id} className="space-y-2 rounded-lg border border-neutral-200 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{g.full_name}</p>
                  <p className="truncate text-sm text-neutral-500">{[g.phone, g.email].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {g.relationship && <span className={badge}>{g.relationship}</span>}
                  {g.is_primary && <span className={badge}>Primary contact</span>}
                  {!g.has_login && <span className={badge}>No login</span>}
                  {g.has_login && !g.email && <span className={badge}>{g.pin_set ? "Phone + PIN" : "PIN not set yet"}</span>}
                  {g.has_login && !g.is_active && <span className={`${badge} bg-red-50 text-red-700`}>Deactivated</span>}
                </div>
              </div>

              {(!g.has_login || g.email) && (
              <ActionForm
                key="login"
                action={g.has_login ? resetPassword : giveLogin}
                confirm={g.has_login ? `Reset the password for ${g.full_name}? They will be signed out.` : undefined}
                className="flex flex-wrap items-end gap-2"
              >
                <input type="hidden" name="user_id" value={g.id} />
                {g.has_login ? (
                  <button className={btnSmall}>Reset password</button>
                ) : (
                  <>
                    <label className="min-w-0 flex-1 text-xs font-medium text-neutral-600">
                      Email for their login
                      <input name="email" type="email" required defaultValue={g.email ?? ""} className={`${input} mt-1 py-1.5 text-sm`} />
                    </label>
                    <button className={btnSmall}>Create login</button>
                  </>
                )}
              </ActionForm>
              )}

              {g.is_active && g.phone && !(g.has_login && g.email) && <ParentInvite userId={g.id} pinSet={g.pin_set} />}

              {g.has_login && (
                <ActionForm
                  action={setActive}
                  confirm={g.is_active ? `Deactivate ${g.full_name}? They are signed out and can't sign in until you reactivate them. This applies to all their children.` : undefined}
                >
                  <input type="hidden" name="user_id" value={g.id} />
                  <input type="hidden" name="active" value={g.is_active ? "false" : "true"} />
                  <button className={g.is_active ? btnDanger : btnSmall}>{g.is_active ? "Deactivate login" : "Reactivate login"}</button>
                </ActionForm>
              )}

              <ActionForm action={removeGuardian} confirm={`Remove ${g.full_name} from this student?`}>
                <input type="hidden" name="student_id" value={studentId} />
                <input type="hidden" name="parent_id" value={g.id} />
                <button className={btnDanger}>Remove from this student</button>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}

      <ActionForm action={addGuardian} resetOnSuccess className="space-y-3 border-t border-neutral-100 pt-4">
        <p className="text-sm font-medium">Add a guardian</p>
        <input type="hidden" name="student_id" value={studentId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            Full name
            <input name="full_name" required maxLength={120} className={`${input} mt-1`} />
          </label>
          <label className={label}>
            Phone
            <input name="phone" type="tel" inputMode="tel" required placeholder="0801 234 5678" className={`${input} mt-1`} />
          </label>
          <label className={label}>
            Relationship
            <select name="relationship" defaultValue="Guardian" className={`${input} mt-1`}>
              <option>Mother</option>
              <option>Father</option>
              <option>Guardian</option>
              <option>Other</option>
            </select>
          </label>
          <label className={label}>
            Email (optional)
            <input name="email" type="email" className={`${input} mt-1`} />
          </label>
        </div>
        <button className={btnPrimary}>Add guardian</button>
      </ActionForm>
    </section>
  );
}
