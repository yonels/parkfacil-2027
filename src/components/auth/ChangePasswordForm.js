"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authenticatedFetch, getSupabaseBrowserClient } from "@/lib/supabaseBrowser";
import { validateDirectPassword } from "@/lib/userCredentialCore.mjs";

const INPUT = "mt-2 w-full rounded-2xl border border-white/35 bg-white/10 px-4 py-3.5 text-sm text-white outline-none focus:border-white/80 focus:ring-4 focus:ring-white/20";

export default function ChangePasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const [policyError] = validateDirectPassword(password);
    if (policyError) { setError(policyError); return; }
    if (password !== confirmation) { setError("Las claves no coinciden."); return; }
    setSaving(true);
    setError("");
    try {
      const supabase = getSupabaseBrowserClient();
      const { data } = await supabase.auth.getSession();
      const email = data.session?.user?.email;
      const response = await authenticatedFetch("/api/auth/cambiar-clave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "No fue posible guardar la clave.");
      // Al cambiar la clave, Supabase cierra la sesión anterior: se abre una nueva.
      const login = await supabase.auth.signInWithPassword({ email, password });
      const session = login.error ? null : await fetch("/api/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accessToken: login.data.session.access_token }) });
      router.replace(session?.ok ? "/" : "/login");
    } catch (cause) {
      setError(cause.message);
      setSaving(false);
    }
  }

  async function signOut() {
    await getSupabaseBrowserClient().auth.signOut();
    await fetch("/api/auth/session", { method: "DELETE" });
    router.replace("/login");
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5">
      <label className="block text-sm font-semibold">Clave nueva
        <input type={visible ? "text" : "password"} autoComplete="new-password" required value={password} onChange={(event) => setPassword(event.target.value)} className={INPUT} />
      </label>
      <label className="block text-sm font-semibold">Repite la clave nueva
        <input type={visible ? "text" : "password"} autoComplete="new-password" required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className={INPUT} />
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visible} onChange={(event) => setVisible(event.target.checked)} />Mostrar clave</label>
      <p className="text-xs leading-5 text-white/80">Mínimo 12 caracteres, con mayúscula, minúscula, número y símbolo.</p>
      {error ? <p role="alert" className="rounded-2xl border border-red-200/50 bg-red-500/25 px-4 py-3 text-sm font-medium">{error}</p> : null}
      <button disabled={saving} className="w-full rounded-2xl border border-white/35 bg-[var(--pf-color-brand-primary-700)] px-4 py-3.5 text-sm font-bold text-white hover:bg-[var(--pf-color-brand-primary-800)] disabled:cursor-wait disabled:opacity-70">{saving ? "Guardando…" : "Guardar y continuar"}</button>
      <button type="button" onClick={() => void signOut()} className="w-full text-sm font-semibold underline underline-offset-4">Cerrar sesión</button>
    </form>
  );
}
