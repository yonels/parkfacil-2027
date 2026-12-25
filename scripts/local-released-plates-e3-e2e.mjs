// E2E LOCAL de la etapa E3 de Pago liberado (SOL-2026-11-04-001): minutos previos,
// regularización, aislamiento e importador.
// Solo contra la base local (127.0.0.1) y el servidor de desarrollo local.
// Uso: LOCAL_SUPABASE_SERVICE_KEY=… LOCAL_APP_URL=http://127.0.0.1:3060 node scripts/local-released-plates-e3-e2e.mjs
// Usuarios de prueba propios (emp-5q, estacionamiento QA-PL-001); la contraseña
// se genera en cada ejecución y no se guarda.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { IMPORT_COLUMNS } from "../src/lib/releasedPlates/releasedPlateCore.mjs";

const apiUrl = process.env.LOCAL_SUPABASE_URL || "http://127.0.0.1:54321";
const serviceKey = process.env.LOCAL_SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const appUrl = process.env.LOCAL_APP_URL || "http://127.0.0.1:3060";
assert(serviceKey, "LOCAL_SUPABASE_SERVICE_KEY es requerida");
assert(/^http:\/\/(127\.0\.0\.1|localhost)/.test(apiUrl) && /^http:\/\/(127\.0\.0\.1|localhost|[a-z]+\.localhost)/.test(appUrl), "Solo local");
const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const sql = new pg.Client({ connectionString: process.env.LOCAL_DB_URL || "postgresql://postgres:postgres@127.0.0.1:6543/postgres" });
await sql.connect();

const COMPANY = "emp-5q";
const PARKING_CODE = "QA-PL-001";
const password = `Local-${randomBytes(9).toString("base64url")}!9a`;
let passed = 0;
let failed = 0;
async function check(name, fn) {
  try { const detail = await fn(); passed += 1; console.log(`OK    ${name}${detail ? ` — ${detail}` : ""}`); }
  catch (error) { failed += 1; console.log(`FALLA ${name} — ${error.message}`); }
}
// JPEG mínimo válido (1×1) para la foto obligatoria de la patente liberada.
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";
const sheetDate = (days) => { const [d] = toLocal(Date.now() + days * 86400000).split("T"); return `${d.split("-").reverse().join("-")} 08:00`; };
const letters = () => Array.from({ length: 4 }, () => "BCDFGHJKLPRSTVWXYZ"[Math.floor(Math.random() * 18)]).join("");

async function user(email, role, parkingId, companyId = COMPANY) {
  const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listed.error) throw listed.error;
  let found = listed.data.users.find((item) => item.email === email);
  if (!found) {
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    found = created.data.user;
  } else {
    const updated = await admin.auth.admin.updateUserById(found.id, { password });
    if (updated.error) throw updated.error;
  }
  const member = await admin.from("company_members").upsert({ user_id: found.id, company_id: companyId, full_name: email, role, status: "active", pos_only: role === "operator", must_change_password: false }, { onConflict: "user_id" });
  if (member.error) throw member.error;
  if (parkingId) {
    const assignment = await admin.from("company_member_parkings").upsert({ user_id: found.id, parking_id: parkingId, access_level: "POS_OPERATOR" });
    if (assignment.error) throw assignment.error;
  }
  // Cliente aparte: iniciar sesión en `admin` lo dejaría actuando como el usuario.
  const login = await createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }).auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { id: found.id, token: login.data.session.access_token };
}

async function call(token, path, { method = "GET", body, terminal = false } = {}) {
  const response = await fetch(`${appUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(terminal ? { "x-parkfacil-portal": "terminal" } : { "x-forwarded-host": "cliente.localhost" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const toLocal = (ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

const pos = (token, body) => call(token, "/api/data-entry", { method: "POST", body, terminal: true });
const newPlate = () => `${letters()}${String(Math.floor(Math.random() * 90) + 10)}`;
const stays = [];

try {
  const parking = (await sql.query("select id from public.parkings where code=$1", [PARKING_CODE])).rows[0];
  assert(parking, "Falta el estacionamiento QA-PL-001");
  const adminUser = await user("pl.cliente.admin@parkfacil.test", "company_admin");
  const operator = await user("pl.cliente.op@parkfacil.test", "operator", parking.id);
  const otherAdmin = await user("pl.cliente.otra@parkfacil.test", "company_admin", null, "emp-ramis");
  await sql.query("update public.operator_shifts set status='CLOSED', closed_at=now() where operator_id=$1 and status='OPEN'", [operator.id]);
  const started = await call(operator.token, "/api/pos/shift/start", { method: "POST", body: { onDemand: true, parkingId: parking.id }, terminal: true });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const enabled = await call(adminUser.token, "/api/pago-liberado/patentes/estacionamientos", { method: "POST", body: { parkingId: parking.id, enabled: true } });
  assert.equal(enabled.status, 200);

  const create = async (fromMs, toMs, extra = {}) => {
    const plate = newPlate();
    const result = await call(adminUser.token, "/api/pago-liberado/patentes", { method: "POST", body: {
      plate, validFrom: toLocal(fromMs), validTo: toLocal(toMs), durationQuantity: 3, durationUnit: "HOUR",
      beneficiaryName: "Prueba E3", beneficiaryRut: "12.345.678-5", beneficiaryPhone: "912345678", beneficiaryEmail: "e3@prueba.cl",
      reason: "E2E E3", modality: "FREE", usageMode: "MULTIPLE", ...extra } });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return { plate, auth: result.body.data };
  };
  const enter = async (plate) => {
    const entry = await pos(operator.token, { action: "ENTRY", plate, expectReleased: true, platePhotoBase64: PHOTO });
    assert.equal(entry.status, 201, JSON.stringify(entry.body));
    stays.push(entry.body.data.stay.id);
    return entry.body.data.stay;
  };
  const regularize = (token, stayId, body) => call(token, `/api/pago-liberado/patentes/estadias/${stayId}/regularizacion`, { method: "POST", body });
  const row = async (id) => (await sql.query("select * from public.parking_stays where id=$1", [id])).rows[0];
  const now = Date.now();
  const H = 3600000;
  assert.equal(toLocal(now).slice(0, 10), toLocal(now + 2 * H).slice(0, 10), "Ejecutar antes de las 22:00: el inicio debe caer el mismo día.");

  let pre;
  await check("D1: antes del inicio, mismo día: el POS avisa minutos previos y deja ingresar", async () => {
    pre = await create(now + H, now + 4 * H);
    const seen = await pos(operator.token, { action: "RELEASED_CHECK", plate: pre.plate });
    assert.equal(seen.body.data.released, true, JSON.stringify(seen.body));
    assert.equal(seen.body.data.beforeStart, true);
    assert.match(seen.body.data.message, /DESDE LAS \d{2}:\d{2}/);
    pre.stay = await enter(pre.plate);
    const event = (await sql.query("select new_values from public.released_plate_authorization_events where stay_id=$1", [pre.stay.id])).rows[0];
    assert.equal(event.new_values.before_start, true);
    return seen.body.data.message;
  });
  await check("D1: la salida cobra solo los minutos previos (60 de 120)", async () => {
    // Entró hace 2 h y el período empezó hace 1 h.
    await sql.query(`update public.parking_stays set entry_at = now() - interval '2 hours',
      released_plate_snapshot = jsonb_set(released_plate_snapshot, '{authorizations,0,validFrom}', to_jsonb(to_char((now() - interval '1 hour') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) where id=$1`, [pre.stay.id]);
    const quote = await pos(operator.token, { action: "QUOTE", stayId: pre.stay.id });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const q = quote.body.data.quote;
    assert.ok(Math.abs(q.released.chargeableMinutes - 60) <= 1, `cobrables ${q.released.chargeableMinutes}`);
    assert.ok(Math.abs(q.released.coveredMinutes - 60) <= 1, `cubiertos ${q.released.coveredMinutes}`);
    assert.ok(q.total > 0, "Debe cobrar los minutos previos");
    const exit = await pos(operator.token, { action: "EXIT", stayId: pre.stay.id, paymentMethod: "CASH", quoteSnapshot: q.snapshot });
    assert.equal(exit.status, 200, JSON.stringify(exit.body));
    const paid = await row(pre.stay.id);
    assert.deepEqual([paid.status, Number(paid.total_amount), paid.payment_method], ["PAID", q.total, "CASH"]);
    assert.ok(Math.abs(Number(paid.released_chargeable_seconds) - 3600) <= 60);
    return `$${q.total} en efectivo, ${q.released.chargeableMinutes} min cobrados y ${q.released.coveredMinutes} liberados`;
  });
  await check("D1: si sale antes del inicio, se cobra toda la estadía", async () => {
    const item = await create(now + H, now + 4 * H);
    item.stay = await enter(item.plate);
    await sql.query("update public.parking_stays set entry_at = now() - interval '1 hour' where id=$1", [item.stay.id]);
    const quote = await pos(operator.token, { action: "QUOTE", stayId: item.stay.id });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const q = quote.body.data.quote;
    assert.ok(q.total > 0 && q.released.coveredMinutes === 0, JSON.stringify(q.released));
    return `$${q.total}`;
  });
  await check("D1: período que empieza otro día: cobro normal", async () => {
    const later = await create(now + 26 * H, now + 30 * H);
    const seen = await pos(operator.token, { action: "RELEASED_CHECK", plate: later.plate });
    assert.equal(seen.body.data.released, false);
    const forced = await sql.query("select public.released_plate_register_entry($1,$2,'{}'::jsonb,$3::jsonb)", [parking.id, later.auth.id, JSON.stringify({ code: "E3-X", license_plate: `${later.plate.slice(0, 4)}-${later.plate.slice(4)}` })]).then(() => "aceptado", (error) => error.message);
    assert.equal(forced, "RELEASED_PLATE_NOT_CURRENT");
    return seen.body.data.message;
  });

  const open = await create(now - H, now + 3 * H);
  open.stay = await enter(open.plate);
  await check("D2: sin motivo 400; operador 403; otra empresa 404; sin sesión 401", async () => {
    const input = { action: "CLOSE_OPEN", exitAt: toLocal(Date.now()), reason: "Salió sin registrar" };
    const codes = [
      (await regularize(adminUser.token, open.stay.id, { ...input, reason: "" })).status,
      (await regularize(operator.token, open.stay.id, input)).status,
      (await regularize(otherAdmin.token, open.stay.id, input)).status,
      (await regularize("x", open.stay.id, input)).status,
    ];
    assert.deepEqual(codes, [400, 403, 404, 401]);
    assert.equal((await row(open.stay.id)).status, "OPEN");
  });
  await check("D2: cerrar una abierta: queda en $0, sin medio de pago ni turno, con auditoría", async () => {
    await sql.query("update public.parking_stays set entry_at = now() - interval '30 minutes' where id=$1", [open.stay.id]);
    const done = await regularize(adminUser.token, open.stay.id, { action: "CLOSE_OPEN", exitAt: toLocal(Date.now()), reason: "Salió sin registrar" });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    const after = await row(open.stay.id);
    assert.deepEqual([after.status, Number(after.total_amount), after.payment_method, after.payment_shift_id], ["PAID", 0, null, null]);
    assert.match(after.payment_code, /^REG-/);
    assert.equal((await regularize(adminUser.token, open.stay.id, { action: "CLOSE_OPEN", exitAt: toLocal(Date.now()), reason: "Otra vez" })).status >= 400, true);
    return after.payment_code;
  });
  await check("D2: anular el beneficio de una abierta: el POS la cobra completa", async () => {
    const item = await create(now - H, now + 3 * H);
    item.stay = await enter(item.plate);
    await sql.query("update public.parking_stays set entry_at = now() - interval '2 hours' where id=$1", [item.stay.id]);
    const done = await regularize(adminUser.token, item.stay.id, { action: "VOID_BENEFIT", reason: "Beneficio mal aplicado" });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    const quote = await pos(operator.token, { action: "QUOTE", stayId: item.stay.id });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.ok(quote.body.data.quote.total > 0);
    assert.ok(!quote.body.data.quote.released);
    return `$${quote.body.data.quote.total}`;
  });
  await check("D2: anular una ya cerrada: no cambia la estadía y no se repite", async () => {
    const before = await row(open.stay.id);
    const done = await regularize(adminUser.token, open.stay.id, { action: "VOID_BENEFIT", reason: "No correspondía" });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.deepEqual(await row(open.stay.id), before);
    const repeat = await regularize(adminUser.token, open.stay.id, { action: "VOID_BENEFIT", reason: "Repetida" });
    assert.ok(repeat.status >= 400 && repeat.status < 500, String(repeat.status));
  });
  await check("D2: el registro no se puede modificar ni borrar", async () => {
    for (const text of ["update public.released_plate_stay_regularizations set reason='otro' where stay_id=$1", "delete from public.released_plate_stay_regularizations where stay_id=$1"]) {
      assert.notEqual(await sql.query(text, [open.stay.id]).then(() => "permitido", () => "rechazado"), "permitido");
    }
  });
  await check("D2: el listado muestra lo propio y otra empresa no ve nada de 5Q", async () => {
    const own = await call(adminUser.token, "/api/pago-liberado/patentes/estadias");
    assert.ok(own.body.data.regularizations.some((item) => item.stayId === open.stay.id), JSON.stringify(own.body).slice(0, 300));
    const other = await call(otherAdmin.token, "/api/pago-liberado/patentes/estadias?companyId=emp-5q");
    assert.ok(!JSON.stringify(other.body).includes(open.stay.id));
  });

  const good = () => [newPlate(), sheetDate(1), sheetDate(5), "Importada", "12.345.678-5", "+56 9 1234 5678", "i@c.cl", "Convenio", "", ""];
  const importRows = (body) => call(adminUser.token, "/api/pago-liberado/patentes/importar", { method: "POST", body: { ...body, dryRun: true } });
  await check("Importador: otras columnas se rechazan con aviso; sin encabezado también", async () => {
    const wrong = await importRows({ header: ["Nombre", "Patente"], rows: [good()] });
    assert.deepEqual([wrong.status, wrong.body.code || wrong.body.details?.code], [400, "IMPORT_TEMPLATE_MISMATCH"]);
    assert.equal((await importRows({ rows: [good()] })).status, 400);
  });
  await check("Importador: «1» no es fecha, «Uso» desconocido se rechaza y se ven todos los errores", async () => {
    const bad = good(); bad[1] = "1"; bad[4] = "12.345.678-9"; bad[8] = "siempre";
    const result = await importRows({ header: IMPORT_COLUMNS, rows: [good(), bad] });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.results[0].error || null, null);
    assert.ok(result.body.data.results[1].error);
    return result.body.data.results[1].error;
  });
  await check("Plantilla descargada, completada en Excel e importada (validación)", async () => {
    const response = await fetch(`${appUrl}/api/pago-liberado/patentes/importar`, { headers: { authorization: `Bearer ${adminUser.token}`, "x-forwarded-host": "cliente.localhost" } });
    assert.equal(response.status, 200);
    const ExcelJS = (await import("exceljs")).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await response.arrayBuffer()));
    assert.equal(book.worksheets[0].name, "Patentes");
    const values = good();
    values.forEach((value, index) => { book.worksheets[0].getCell(2, index + 1).value = value; });
    const fileBase64 = Buffer.from(await book.xlsx.writeBuffer()).toString("base64");
    const result = await importRows({ fileBase64 });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body.data.results.map((item) => item.error || "OK"), ["OK"]);
  });
} finally {
  if (stays.length) await sql.query("update public.parking_stays set status='CANCELLED' where id = any($1::uuid[]) and status='OPEN'", [stays]);
  await sql.end();
}
console.log(`\n${passed}/${passed + failed} comprobaciones correctas`);
if (failed) process.exitCode = 1;
