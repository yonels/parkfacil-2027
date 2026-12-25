// Descuentos por locatario, etapa 1 (SOL-2026-11-12-001). Solo base y app locales.
// Uso: LOCAL_APP_URL=http://127.0.0.1:3199 node --env-file=.env.local scripts/local-store-discounts-e2e.mjs
// Borra al final los locatarios que crea. Deja las cuentas de prueba en .env.locatarios-test.local (ignorado por Git).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const apiUrl = process.env.LOCAL_SUPABASE_URL || "http://127.0.0.1:54321";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const appUrl = process.env.LOCAL_APP_URL || "http://127.0.0.1:3199";
const isLocal = (url) => ["127.0.0.1", "localhost"].includes(new URL(url).hostname);
assert(serviceKey && isLocal(apiUrl) && isLocal(appUrl), "Solo local");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(apiUrl, serviceKey, options);
const sql = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:6543/postgres" });
await sql.connect();

const password = `Local-${randomBytes(9).toString("base64url")}!9a`;
const chileDay = (days) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + days * 86400000));
const tag = randomBytes(3).toString("hex");
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`OK    ${name}`); }
  catch (error) { failed += 1; console.log(`FALLA ${name} — ${error.message}`); }
}
async function user(email, role, companyId) {
  const attributes = { password, app_metadata: role ? {} : { role: "platform_admin" } };
  const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listed.error) throw listed.error;
  const found = listed.data.users.find((item) => item.email === email);
  const saved = found ? await admin.auth.admin.updateUserById(found.id, attributes) : await admin.auth.admin.createUser({ email, email_confirm: true, ...attributes });
  if (saved.error) throw saved.error;
  const id = saved.data.user.id;
  if (role) {
    const member = await admin.from("company_members").upsert({ user_id: id, company_id: companyId, full_name: email.split("@")[0], role, status: "active", must_change_password: false }, { onConflict: "user_id" });
    if (member.error) throw member.error;
  }
  const login = await createClient(apiUrl, serviceKey, options).auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { id, email, client: Boolean(role), token: login.data.session.access_token };
}
async function call(who, path, body, method = body ? "POST" : "GET") {
  const response = await fetch(`${appUrl}/api/descuentos-locatario${path}`, { method, headers: { "Content-Type": "application/json", ...(who ? { Authorization: `Bearer ${who.token}` } : {}), ...(who?.client ? { "x-forwarded-host": "cliente.localhost" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const payload = await response.json().catch(() => null);
  return { status: response.status, data: payload?.data, body: payload };
}

let parking;
let before;
try {
  parking = (await sql.query("select id from public.parkings where code='QA-PL-001'")).rows[0].id;
  before = (await sql.query("select enabled from public.store_discount_parking_settings where parking_id=$1", [parking])).rows[0];
  const foreignParking = (await sql.query("select id from public.parkings where code='PF-001'")).rows[0].id;
  const onStreet = (await sql.query("select id from public.parkings where code='PF-006'")).rows[0].id;
  const owner = await user("loc.admin@parkfacil.test", "company_admin", "emp-5q");
  const other = await user("loc.otra@parkfacil.test", "company_admin", "emp-ramis");
  const operator = await user("loc.operador@parkfacil.test", "operator", "emp-5q");
  const root = await user("loc.root@parkfacil.test");
  writeFileSync(".env.locatarios-test.local", `ADMIN_EMAIL=${owner.email}\nROOT_EMAIL=${root.email}\nTEST_PASSWORD=${password}\n`);
  const make = (extra = {}) => ({ parkingId: parking, name: `Café Prueba ${tag}`, category: "RESTAURANT", discountPercent: 20, expiresOn: chileDay(30), ...extra });
  let store;

  await check("El administrador crea un locatario y lo ve en la lista", async () => {
    const created = await call(owner, "", make());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    store = created.data;
    const list = await call(owner, "");
    assert.equal(list.data.stores.find((item) => item.id === store.id).discountPercent, 20);
    assert.equal(list.data.readOnly, false);
    assert.equal(store.expiresOn, chileDay(30));
    assert.ok(Math.abs(Date.now() - Date.parse(store.createdAt)) < 60000, "fecha de creación automática");
  });
  await check("Nombre repetido (sin tilde y en mayúsculas) se rechaza", async () => {
    const repeated = await call(owner, "", make({ name: `  CAFE   PRUEBA ${tag.toUpperCase()} ` }));
    assert.deepEqual([repeated.status, repeated.body.code], [409, "STORE_DISCOUNT_DUPLICATE"]);
  });
  await check("0 % y 100 % se aceptan; -1, 101, 12.5, texto y vacío se rechazan", async () => {
    for (const discountPercent of [0, 100]) assert.equal((await call(owner, "", make({ name: `Límite ${discountPercent} ${tag}`, discountPercent }))).status, 201);
    for (const discountPercent of [-1, 101, 12.5, "abc", ""]) assert.equal((await call(owner, "", make({ name: `Malo ${tag}`, discountPercent }))).status, 400, String(discountPercent));
  });
  await check("Expiración: hoy se acepta; vacía, inválida o pasada se rechaza", async () => {
    assert.equal((await call(owner, "", make({ name: `Hoy ${tag}`, expiresOn: chileDay(0) }))).status, 201);
    for (const expiresOn of ["", "2026-02-30", chileDay(-1)]) assert.equal((await call(owner, "", make({ name: `Malo ${tag}`, expiresOn }))).status, 400, expiresOn);
  });
  await check("Un descuento vencido se corrige sin renovarlo o se renueva; no acepta otra fecha pasada", async () => {
    const item = (await call(owner, "", make({ name: `Vencido ${tag}` }))).data;
    await sql.query("update public.store_discount_stores set expires_on=$2 where id=$1", [item.id, chileDay(-5)]);
    const patch = (expiresOn, expectedUpdatedAt, discountPercent) => call(owner, `/${item.id}`, { ...make({ name: item.name, discountPercent, expiresOn }), expectedUpdatedAt }, "PATCH");
    const kept = await patch(chileDay(-5), item.updatedAt, 21);
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.equal((await patch(chileDay(-2), kept.data.updatedAt, 21)).status, 400);
    const renewed = await patch(chileDay(10), kept.data.updatedAt, 21);
    assert.deepEqual([renewed.data?.expiresOn, renewed.data?.createdAt], [chileDay(10), item.createdAt]);
  });
  await check("Modifica el %; una edición con datos antiguos da 409", async () => {
    const edited = await call(owner, `/${store.id}`, { ...make({ discountPercent: 35 }), expectedUpdatedAt: store.updatedAt }, "PATCH");
    assert.deepEqual([edited.status, edited.data?.discountPercent], [200, 35], JSON.stringify(edited.body));
    const stale = await call(owner, `/${store.id}`, { ...make({ discountPercent: 50 }), expectedUpdatedAt: store.updatedAt }, "PATCH");
    assert.deepEqual([stale.status, stale.body.code], [409, "STORE_DISCOUNT_CONFLICT"]);
    store = edited.data;
  });
  await check("Desactiva y vuelve a activar", async () => {
    for (const active of [false, true]) assert.equal((await call(owner, `/${store.id}`, { active }, "PATCH")).data.active, active);
  });
  await check("El historial guarda cada cambio con su autor y no se puede alterar", async () => {
    const events = (await sql.query("select event_type, actor_email, previous_values, new_values from public.store_discount_events where store_id=$1 order by created_at", [store.id])).rows;
    assert.deepEqual(events.map((event) => event.event_type), ["CREATED", "UPDATED", "DEACTIVATED", "ACTIVATED"]);
    assert.ok(events.every((event) => event.actor_email === owner.email));
    assert.deepEqual([events[1].previous_values.discount_percent, events[1].new_values.discount_percent], [20, 35]);
    await assert.rejects(sql.query("update public.store_discount_events set actor_email='x' where store_id=$1", [store.id]), /IMMUTABLE/);
    await assert.rejects(sql.query("delete from public.store_discount_stores where id=$1", [store.id]), /IMMUTABLE/);
  });
  await check("El módulo lo activan el administrador y Root; queda quién fue", async () => {
    for (const who of [owner, root]) {
      for (const enabled of [false, true]) {
        const result = await call(who, "/estacionamientos", { parkingId: parking, enabled });
        assert.deepEqual([result.status, result.data?.enabled], [200, enabled], JSON.stringify(result.body));
      }
      assert.equal((await call(owner, "")).data.parkings.find((item) => item.id === parking).updatedByEmail, who === owner ? owner.email : root.email);
    }
  });
  await check("Root consulta la empresa elegida, pero no crea ni modifica locatarios", async () => {
    const list = await call(root, "?companyId=emp-5q");
    assert.equal(list.data.readOnly, true);
    assert.ok(list.data.stores.some((item) => item.id === store.id));
    assert.deepEqual([(await call(root, "", make({ name: `Root ${tag}` }))).status, (await call(root, `/${store.id}`, { active: false }, "PATCH")).status, (await call(root, "?companyId=no-existe")).status], [403, 403, 404]);
  });
  await check("Otra empresa no ve, no crea, no modifica ni activa", async () => {
    assert.ok(!(await call(other, "?companyId=emp-5q")).data.stores.some((item) => item.id === store.id));
    assert.deepEqual([(await call(other, "", make({ name: `Ajeno ${tag}` }))).status, (await call(other, `/${store.id}`, { active: false }, "PATCH")).status, (await call(other, "/estacionamientos", { parkingId: parking, enabled: false })).status, (await call(owner, "", make({ parkingId: foreignParking }))).status], [404, 404, 404, 404]);
  });
  await check("Un estacionamiento On Street se rechaza", async () => {
    assert.deepEqual([(await call(owner, "", make({ parkingId: onStreet }))).status, (await call(owner, "/estacionamientos", { parkingId: onStreet, enabled: true })).status], [404, 404]);
  });
  await check("El operador recibe 403 y sin sesión 401", async () => {
    for (const [who, status] of [[operator, 403], [null, 401]]) {
      assert.deepEqual([(await call(who, "")).status, (await call(who, "", make())).status, (await call(who, `/${store.id}`, { discountPercent: 100 }, "PATCH")).status, (await call(who, "/estacionamientos", { parkingId: parking, enabled: false })).status], Array(4).fill(status));
    }
  });
  await check("La base rechaza a otra empresa y la escritura directa aunque se salte la ruta", async () => {
    const rpc = await admin.rpc("store_discount_save", { p_actor_id: other.id, p_company_id: "emp-5q", p_parking_id: parking, p_store_id: null, p_expected_updated_at: null, p_name: `Salto ${tag}`, p_category: "STORE", p_discount_percent: 100, p_expires_on: chileDay(1) });
    assert.match(rpc.error?.message || "", /STORE_DISCOUNT_FORBIDDEN/);
    assert.equal((await admin.from("store_discount_stores").update({ discount_percent: 100 }).eq("id", store.id)).error?.code, "42501");
  });
  console.log(failed ? `\n${failed} comprobaciones con falla` : "\nTodo correcto");
} finally {
  // Limpieza local: los triggers impiden borrar, por eso se omiten solo en esta transacción.
  await sql.query("begin");
  await sql.query("set local session_replication_role = replica");
  await sql.query("delete from public.store_discount_events where store_id in (select id from public.store_discount_stores where name ilike $1)", [`%${tag}`]);
  await sql.query("delete from public.store_discount_stores where name ilike $1", [`%${tag}`]);
  if (!before && parking) {
    await sql.query("delete from public.store_discount_events where store_id is null and parking_id=$1", [parking]);
    await sql.query("delete from public.store_discount_parking_settings where parking_id=$1", [parking]);
  }
  await sql.query("commit");
  await sql.end();
}
process.exitCode = failed ? 1 : 0;
