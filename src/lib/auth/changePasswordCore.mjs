// Cambio de la clave temporal por el propio administrador de empresa
// (SOL-2026-12-24-002). Lógica pura: el cliente de Supabase y la comprobación
// de la clave vigente se inyectan.
import { validateDirectPassword } from "../userCredentialCore.mjs";

export async function changeTemporaryPassword({ db, context, password, isCurrentPassword }) {
  if (!context?.mustChangePassword) {
    return { status: 409, body: { error: "Esta cuenta no tiene una clave temporal pendiente.", code: "PASSWORD_CHANGE_NOT_REQUIRED" } };
  }
  const errors = validateDirectPassword(password);
  if (errors.length) return { status: 400, body: { error: errors[0], details: errors, code: "PASSWORD_POLICY_INVALID" } };
  if (await isCurrentPassword(context.email, password)) {
    return { status: 400, body: { error: "La clave nueva debe ser distinta de la clave temporal.", code: "PASSWORD_UNCHANGED" } };
  }

  const failed = { status: 500, body: { error: "No fue posible guardar la clave. Inténtalo nuevamente.", code: "PASSWORD_CHANGE_FAILED" } };
  const current = await db.auth.admin.getUserById(context.userId);
  if (current.error || !current.data?.user) return failed;
  const updated = await db.auth.admin.updateUserById(context.userId, {
    password,
    user_metadata: { ...(current.data.user.user_metadata || {}), must_change_password: false },
  });
  if (updated.error) return failed;
  const member = await db.from("company_members").update({ must_change_password: false, updated_at: new Date().toISOString() }).eq("user_id", context.userId);
  if (member.error) return failed;
  return { status: 200, body: { data: { changed: true } } };
}
