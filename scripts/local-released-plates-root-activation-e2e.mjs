// Pago liberado: activación por Root (SOL-2026-12-24-006). Solo base y app locales.
// Uso: LOCAL_APP_URL=http://127.0.0.1:3198 node --env-file=.env.local scripts/local-released-plates-root-activation-e2e.mjs
// Deja el usuario Root de prueba en .env.root-test.local (ignorado por Git) para la revisión en pantalla.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const apiUrl = process.env.LOCAL_SUPABASE_URL || "http://127.0.0.1:54321";
const serviceKey = process.env.LOCAL_SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const appUrl = process.env.LOCAL_APP_URL || "http://127.0.0.1:3060";
const isLocal = (url) => ["127.0.0.1", "localhost"].includes(new URL(url).hostname);
assert(serviceKey && isLocal(apiUrl) && isLocal(appUrl), "Solo local");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(apiUrl, serviceKey, options);
const sql = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:6543/postgres" });
await sql.connect();

const password = `Local-${randomBytes(9).toString("base64url")}!9a`;
let failed = 0;
async function check(name, fn) {
  try { const detail = await fn(); console.log(`OK    ${name}${detail ? ` — ${detail}` : ""}`); }
  catch (error) { failed += 1; console.log(`FALLA ${name} — ${error.message}`); }
}
async function user(email, { root = false, role, companyId, fakeRoot = false } = {}) {
  const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listed.error) throw listed.error;
  const attributes = { password, app_metadata: root ? { role: "platform_admin" } : {}, user_metadata: fakeRoot ? { role: "platform_admin" } : {} };
  let found = listed.data.users.find((item) => item.email === email);
  const saved = found ? await admin.auth.admin.updateUserById(found.id, attributes) : await admin.auth.admin.createUser({ email, email_confirm: true, ...attributes });
  if (saved.error) throw saved.error;
  found = saved.data.user;
  if (role) {
    const member = await admin.from("company_members").upsert({ user_id: found.id, company_id: companyId, full_name: email, role, status: "active", must_change_password: false }, { onConflict: "user_id" });
    if (member.error) throw member.error;
  }
  const login = await createClient(apiUrl, serviceKey, options).auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  if (role) clientTokens.add(login.data.session.access_token);
  return { id: found.id, email, token: login.data.session.access_token };
}
// Cada cuenta entra por su portal: los clientes, por el Portal Cliente.
const clientTokens = new Set();
async function call(token, path, body, method = "POST") {
  const response = await fetch(`${appUrl}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", ...(clientTokens.has(token) ? { "x-forwarded-host": "cliente.localhost" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: await response.json().catch(() => null) };
}

try {
  const parking = (await sql.query("select id from public.parkings where code='QA-PL-001'")).rows[0];
  const root = await user("pl.root.activa@parkfacil.test", { root: true });
  const owner = await user("pl.cliente.admin@parkfacil.test", { role: "company_admin", companyId: "emp-5q" });
  const other = await user("pl.cliente.otra@parkfacil.test", { role: "company_admin", companyId: "emp-ramis", fakeRoot: true });
  writeFileSync(".env.root-test.local", `ROOT_TEST_EMAIL=${root.email}\nROOT_TEST_PASSWORD=${password}\n`);
  const URL_ACTIVATION = "/api/pago-liberado/patentes/estacionamientos";
  const set = (token, enabled, parkingId = parking.id) => call(token, URL_ACTIVATION, { parkingId, enabled });
  const state = async () => (await sql.query("select enabled, updated_by_email from public.released_plate_parking_settings where parking_id=$1", [parking.id])).rows[0];

  await check("Root desactiva y activa; queda su correo", async () => {
    for (const enabled of [false, true]) {
      const result = await set(root.token, enabled);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.deepEqual(await state(), { enabled, updated_by_email: root.email });
    }
  });
  await check("Root ve en la pantalla el último cambio", async () => {
    const list = await call(root.token, "/api/pago-liberado/patentes?companyId=emp-5q", null, "GET");
    assert.equal(list.body.data.parkings.find((p) => p.id === parking.id).updatedByEmail, root.email);
  });
  await check("El administrador de la empresa sigue pudiendo", async () => {
    assert.equal((await set(owner.token, true)).status, 200);
    assert.equal((await state()).updated_by_email, owner.email);
  });
  await check("Otra empresa 404 (aunque declare ser Root en su perfil); sin sesión 401; datos inválidos 400; inexistente 404", async () => {
    const got = [(await set(other.token, false)).status, (await set(null, false)).status, (await set(root.token, "si")).status, (await set(root.token, true, "00000000-0000-4000-8000-000000000000")).status];
    assert.deepEqual(got, [404, 401, 400, 404]);
    assert.equal((await state()).enabled, true);
  });
  await check("La base rechaza a otra empresa aunque se salte la ruta", async () => {
    const { error } = await admin.rpc("released_plate_set_parking", { p_actor_id: other.id, p_parking_id: parking.id, p_enabled: false });
    assert.match(error?.message || "", /RELEASED_PLATE_FORBIDDEN/);
  });
  await check("Empresa inactiva: Root no puede activar", async () => {
    await sql.query("update public.companies set status='inactive' where id='emp-5q'");
    try { assert.equal((await set(root.token, false)).status, 404); }
    finally { await sql.query("update public.companies set status='active' where id='emp-5q'"); }
  });
  await check("Root no crea patentes, no importa ni regulariza (403)", async () => {
    const stay = (await sql.query("select id from public.parking_stays limit 1")).rows[0];
    const got = [(await call(root.token, "/api/pago-liberado/patentes", {})).status, (await call(root.token, "/api/pago-liberado/patentes/importar", {})).status,
      (await call(root.token, `/api/pago-liberado/patentes/estadias/${stay.id}/regularizacion`, {})).status];
    assert.deepEqual(got, [403, 403, 403]);
  });
  console.log(failed ? `\n${failed} comprobaciones con falla` : "\nTodo correcto");
} finally {
  await sql.end();
}
process.exitCode = failed ? 1 : 0;
