"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { signInWithPhone } from "./actions";
import { Wordmark } from "@/components/Logo";
import { btnPrimary, card, input, label } from "@/lib/ui";
import { BRAND_NAME } from "@/lib/brand";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    if (mode === "phone") {
      const fd = new FormData();
      fd.set("phone", phone);
      fd.set("pin", pin);
      const r = await signInWithPhone({}, fd);
      setLoading(false);
      if (r.error) {
        setError(r.error);
        return;
      }
      router.push("/dashboard");
      router.refresh();
      return;
    }
    const { error } = await authClient.signIn.email({ email, password });
    setLoading(false);
    if (error) {
      setError(error.message ?? "Login failed");
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-50 to-white px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <h1 className="sr-only">{BRAND_NAME}</h1>
          <Wordmark className="text-5xl" />
          <div>
            <p className="text-sm text-neutral-600">Sign in to your school account</p>
          </div>
        </div>

        <form onSubmit={onSubmit} className={`${card} space-y-4`}>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1 text-sm font-medium" role="tablist">
            {(["email", "phone"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => {
                  setMode(m);
                  setError(null);
                }}
                className={`rounded-md py-1.5 ${mode === m ? "bg-white shadow-sm" : "text-neutral-500"}`}
              >
                {m === "email" ? "Email" : "Parent (phone)"}
              </button>
            ))}
          </div>

          {mode === "email" ? (
            <>
              <label className={label}>
                Email
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={`${input} mt-1`} />
              </label>
              <label className={label}>
                Password
                <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${input} mt-1`} />
              </label>
            </>
          ) : (
            <>
              <label className={label}>
                Phone number
                <input type="tel" inputMode="tel" required autoComplete="tel" placeholder="0801 234 5678" value={phone} onChange={(e) => setPhone(e.target.value)} className={`${input} mt-1`} />
              </label>
              <label className={label}>
                6-digit PIN
                <input type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} className={`${input} mt-1 tracking-[0.4em]`} />
              </label>
              <p className="text-xs text-neutral-500">First time? Open the invite link your school sent you to choose a PIN.</p>
            </>
          )}

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button type="submit" disabled={loading} className={`${btnPrimary} w-full py-2.5`}>
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <p className="text-center text-xs text-neutral-500">
          No account? Ask your school office to create one for you.
        </p>
      </div>
    </main>
  );
}
