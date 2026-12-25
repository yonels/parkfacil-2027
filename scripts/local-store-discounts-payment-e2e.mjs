// Descuentos por locatario, etapa 2 (SOL-2026-11-12-001): cotización firmada y registro en
// efectivo y tarjeta por las mismas rutas que usa el POS. Solo base y app locales. No abre
// TUU: la aprobación de tarjeta es simulada. Usa un estacionamiento propio (E2E-LOC) y al
// terminar borra sus estadías, intentos y locatarios.
// Uso: LOCAL_APP_URL=http://127.0.0.1:3199 node --env-file=.env.local scripts/local-store-discounts-payment-e2e.mjs
import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const appUrl = process.env.LOCAL_APP_URL || "http://127.0.0.1:3199";
for (const url of [supabaseUrl, appUrl]) assert(["127.0.0.1", "localhost"].includes(new URL(url).hostname), "Solo local");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, options);
const sql = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:6543/postgres" });
await sql.connect();

const COMPANY = "emp-ramis";
const PARKING = "10c00000-0000-4000-8000-000000000001";
const RATE = "10c00000-0000-4000-8000-0000000000a1";
const EMAIL = "loc.pos@parkfacil.test";
let failed = 0;
let keep = false;
async function check(name, fn) {
  try { await fn(); console.log(`OK    ${name}`); }
  catch (error) { failed += 1; console.log(`FALLA ${name} — ${error.message}`); }
}

function api(token) {
  return async (path, { method = "GET", body } = {}) => {
    const response = await fetch(`${appUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "x-parkfacil-portal": "terminal", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.json().catch(() => ({}));
    // data-entry devuelve el código en details.code; la ruta de cálculo, en code.
    if (payload && !payload.code && payload.details?.code) payload.code = payload.details.code;
    return { status: response.status, body: payload };
  };
}

let plateSeq = 0;
function nextPlate() {
  plateSeq += 1;
  const letters = "BCDFGHJKLPRSTVWXYZ";
  const n = Date.now() % 100;
  return `${letters[plateSeq % letters.length]}${letters[(plateSeq + 3) % letters.length]}${letters[(plateSeq + 7) % letters.length]}${letters[(n + plateSeq) % letters.length]}${String((n + plateSeq * 7) % 90 + 10)}`;
}

// Ingreso por la API del POS y entrada adelantada `minutes` (solo base local).
async function openStay(call, minutes) {
  const entry = await call("/api/data-entry", { method: "POST", body: { action: "ENTRY", plate: nextPlate() } });
  assert.equal(entry.status, 201, `ENTRY ${entry.status} ${entry.body?.error || ""}`);
  const stay = entry.body.data.stay;
  await sql.query("update parking_stays set entry_at = now() - ($2 || ' minutes')::interval, updated_at = now() where id = $1", [stay.id, String(minutes)]);
  return stay;
}

const quote = (call, stayId, body) => call(`/api/pos/stays/${stayId}/quote`, body ? { method: "POST", body } : {});
const snapshotOf = (response) => { assert.equal(response.status, 200, `${response.status} ${response.body?.error}`); return response.body.data.quote.snapshot; };
const cash = (call, stayId, quoteSnapshot) => call("/api/data-entry", { method: "POST", body: { action: "EXIT", stayId, paymentMethod: "CASH", quoteSnapshot } });
const reserve = (call, stayId, quoteSnapshot) => call("/api/data-entry", { method: "POST", body: { action: "CARD_PAYMENT_RESERVE", stayId, quoteSnapshot, paymentCardType: "DEBIT", deviceId: "e2e-locatario-device", idempotencyKey: randomUUID(), tuuEnvironment: "DEV" } });
async function row(stayId) {
  const { rows } = await sql.query("select status, subtotal_amount, discount_amount, net_amount, tax_amount, total_amount, payment_method, coupon_id, exit_operator_name, store_discount_store_id as id, store_discount_name as name, store_discount_category as category, store_discount_percent as percent from parking_stays where id=$1", [stayId]);
  return Object.fromEntries(Object.entries(rows[0]).map(([key, value]) => [key, key.endsWith("amount") ? Number(value) : value]));
}
async function store(name, percent, extra = {}) {
  const { rows } = await sql.query("insert into store_discount_stores (parking_id, company_id, name, category, discount_percent, expires_on, status) values ($1,$2,$3,'RESTAURANT',$4,(now() at time zone 'America/Santiago')::date + $5::int,$6) returning id", [extra.parking || PARKING, extra.company || COMPANY, name, percent, extra.days ?? 30, extra.status || "ACTIVE"]);
  return rows[0].id;
}
async function cleanup() {
  await sql.query("begin");
  await sql.query("set local session_replication_role = replica");
  for (const table of ["pos_card_payment_attempts", "parking_stays", "store_discount_events", "store_discount_stores", "store_discount_parking_settings"]) await sql.query(`delete from ${table} where parking_id=$1`, [PARKING]);
  await sql.query("delete from store_discount_stores where name = 'E2E ajeno'");
  await sql.query("commit");
}

try {
  await sql.query("insert into parkings (id, company_id, code, name, type, status, address, city) values ($1,$2,'E2E-LOC','E2E Locatarios (local)','OFF_STREET','ACTIVE','Calle Ficticia 123','Santiago') on conflict (id) do update set status='ACTIVE'", [PARKING, COMPANY]);
  await sql.query("insert into parking_rates (id, parking_id, name, billing_mode, currency, minute_amount, free_period_seconds, valid_from, status) values ($1,$2,'Tarifa E2E Locatarios','EFFECTIVE_MINUTE','CLP',21,0,'2026-01-01T00:00:00Z','ACTIVE') on conflict (id) do nothing", [RATE, PARKING]);
  await cleanup();
  await sql.query("insert into store_discount_parking_settings (parking_id, company_id, enabled) values ($1,$2,true)", [PARKING, COMPANY]);
  const password = `E2e-${randomBytes(12).toString("base64url")}!`;
  const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const found = listed.data.users.find((item) => item.email === EMAIL);
  const saved = found ? await admin.auth.admin.updateUserById(found.id, { password }) : await admin.auth.admin.createUser({ email: EMAIL, password, email_confirm: true });
  if (saved.error) throw saved.error;
  const userId = saved.data.user.id;
  await sql.query("insert into company_members (user_id, company_id, full_name, role, status, pos_only, must_change_password, product_scope) values ($1,$2,'Operador E2E Locatarios','operator','active',true,false,'OFF_STREET') on conflict (user_id) do update set status='active'", [userId, COMPANY]);
  await sql.query("delete from company_member_parkings where user_id=$1", [userId]);
  await sql.query("insert into company_member_parkings (user_id, parking_id, access_level) values ($1,$2,'POS_OPERATOR')", [userId, PARKING]);
  const session = await createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, options).auth.signInWithPassword({ email: EMAIL, password });
  if (session.error) throw session.error;
  const call = api(session.data.session.access_token);
  const ensureShift = async () => {
    if (!(await sql.query("select 1 from operator_shifts where operator_id=$1 and parking_id=$2 and status='OPEN'", [userId, PARKING])).rows.length) {
      const shift = await call("/api/pos/shift/start", { method: "POST", body: { onDemand: true, parkingId: PARKING } });
      assert.ok([200, 201].includes(shift.status), `turno ${shift.status} ${shift.body?.error}`);
    }
  };
  await ensureShift();
  const cafe = await store("Café Ñandú", 15);

  // 95 minutos a $21 = $1.995; 15 % = 299,25 -> $299.
  await check("Efectivo: 15 % de $1.995 = $299, total $1.696; guarda locatario, tipo, % y operador", async () => {
    const stay = await openStay(call, 95);
    const snapshot = snapshotOf(await quote(call, stay.id, { storeId: cafe }));
    assert.deepEqual([snapshot.subtotalAmount, snapshot.discountAmount, snapshot.totalAmount, snapshot.netAmount + snapshot.taxAmount], [1995, 299, 1696, 1696]);
    const exit = await cash(call, stay.id, snapshot);
    assert.equal(exit.status, 200, exit.body?.error);
    assert.deepEqual(exit.body.data.quote.storeDiscount, { id: cafe, name: "Café Ñandú", category: "RESTAURANT", percent: 15 });
    const paid = await row(stay.id);
    assert.deepEqual([paid.status, paid.payment_method, paid.subtotal_amount, paid.discount_amount, paid.total_amount, paid.id, paid.name, paid.category, paid.percent, paid.coupon_id, paid.exit_operator_name], ["PAID", "CASH", 1995, 299, 1696, cafe, "Café Ñandú", "RESTAURANT", 15, null, "Operador E2E Locatarios"]);
  });
  await check("Tarjeta: reserva $1.696, registra el locatario y repetir no duplica", async () => {
    const stay = await openStay(call, 95);
    const reserved = await reserve(call, stay.id, snapshotOf(await quote(call, stay.id, { storeId: cafe })));
    assert.equal(reserved.status, 200, reserved.body?.error);
    const attempt = reserved.body.data.attempt;
    assert.equal(attempt.amount, 1696);
    const sent = await call("/api/data-entry", { method: "POST", body: { action: "CARD_PAYMENT_SENT", attemptId: attempt.id, deviceId: "e2e-locatario-device" } });
    assert.equal(sent.status, 200, sent.body?.error);
    // Vence y se desactiva con el cobro ya iniciado: vale lo reservado.
    await sql.query("update store_discount_stores set status='INACTIVE', discount_percent=90 where id=$1", [cafe]);
    const reference = Array.from({ length: 12 }, () => randomInt(10)).join("");
    const register = () => call("/api/data-entry", { method: "POST", body: { action: "EXIT", paymentMethod: "CARD", stayId: stay.id, cardPayment: { attemptId: attempt.id, result: { outcome: "APPROVED", deviceId: "e2e-locatario-device", reference } } } });
    const first = await register();
    await sql.query("update store_discount_stores set status='ACTIVE', discount_percent=15 where id=$1", [cafe]);
    assert.equal(first.status, 200, first.body?.error);
    assert.equal((await register()).body.data?.alreadyRegistered, true);
    const paid = await row(stay.id);
    assert.deepEqual([paid.status, paid.payment_method, paid.discount_amount, paid.total_amount, paid.id, paid.name, paid.percent], ["PAID", "CARD", 299, 1696, cafe, "Café Ñandú", 15]);
  });
  await check("100 %: salida en efectivo $0 sin boleta; la tarjeta se rechaza. 0 %: el total no cambia", async () => {
    const stay = await openStay(call, 95);
    const free = snapshotOf(await quote(call, stay.id, { storeId: await store("Gratis", 100) }));
    assert.equal(free.totalAmount, 0);
    assert.equal((await reserve(call, stay.id, free)).body.code, "CARD_ATTEMPT_AMOUNT_INVALID");
    const exit = await cash(call, stay.id, free);
    assert.deepEqual([exit.status, exit.body.data?.stay.total_amount, Boolean(exit.body.data?.boleta)], [200, 0, false], exit.body?.error);
    const other = await openStay(call, 95);
    const none = snapshotOf(await quote(call, other.id, { storeId: await store("Sin descuento", 0) }));
    assert.deepEqual([none.discountAmount, none.totalAmount], [0, 1995]);
  });
  await check("Rechaza vencido, inactivo, de otro estacionamiento, inexistente e id inválido", async () => {
    const stay = await openStay(call, 95);
    const foreign = (await sql.query("select id from parkings where code='QA-PL-001'")).rows[0].id;
    const cases = [
      [await store("Vencido ayer", 50, { days: -1 }), 409, "STORE_DISCOUNT_EXPIRED"], [await store("Inactivo", 50, { status: "INACTIVE" }), 409, "STORE_DISCOUNT_INACTIVE"],
      [await store("E2E ajeno", 50, { parking: foreign, company: "emp-5q" }), 409, "STORE_DISCOUNT_NOT_FOUND"], [randomUUID(), 409, "STORE_DISCOUNT_NOT_FOUND"], ["x", 400, "STORE_DISCOUNT_NOT_FOUND"],
    ];
    for (const [storeId, status, code] of cases) { const response = await quote(call, stay.id, { storeId }); assert.deepEqual([response.status, response.body.code], [status, code]); }
    snapshotOf(await quote(call, stay.id, { storeId: await store("Vence hoy", 50, { days: 0 }) }));
  });
  await check("Con el módulo desactivado no se cotiza con locatario; el cobro normal sigue igual", async () => {
    const stay = await openStay(call, 95);
    await sql.query("update store_discount_parking_settings set enabled=false where parking_id=$1", [PARKING]);
    const off = await quote(call, stay.id, { storeId: cafe });
    const plain = snapshotOf(await quote(call, stay.id));
    await sql.query("update store_discount_parking_settings set enabled=true where parking_id=$1", [PARKING]);
    assert.deepEqual([off.status, off.body.code], [409, "STORE_DISCOUNT_DISABLED"]);
    assert.equal(plain.totalAmount, 1995);
    assert.equal((await cash(call, stay.id, plain)).status, 200);
    const paid = await row(stay.id);
    assert.deepEqual([paid.discount_amount, paid.total_amount, paid.id, paid.percent], [0, 1995, null, null]);
  });
  await check("El % enviado por el equipo se ignora y un cálculo alterado no cobra (efectivo ni tarjeta)", async () => {
    const stay = await openStay(call, 95);
    const snapshot = snapshotOf(await quote(call, stay.id, { storeId: cafe, percent: 100, discountPercent: 100 }));
    assert.equal(snapshot.storeDiscountPercent, 15);
    const { storeDiscountId, ...withoutStore } = snapshot;
    assert.ok(storeDiscountId);
    for (const altered of [{ ...snapshot, storeDiscountPercent: 100 }, { ...snapshot, storeDiscountName: "Otro" }, { ...snapshot, discountAmount: 1995, totalAmount: 0 }, withoutStore]) {
      assert.equal((await cash(call, stay.id, altered)).body.code, "QUOTE_SNAPSHOT_INVALID");
    }
    assert.equal((await reserve(call, stay.id, { ...snapshot, storeDiscountPercent: 1 })).body.code, "QUOTE_SNAPSHOT_INVALID");
    assert.equal((await row(stay.id)).status, "OPEN");
  });
  await check("Cupón y locatario juntos se rechazan; cambiar o quitar el locatario recalcula", async () => {
    const stay = await openStay(call, 95);
    const both = await quote(call, stay.id, { storeId: cafe, couponToken: "ABCD" });
    assert.deepEqual([both.status, both.body.code], [400, "DISCOUNT_NOT_COMBINABLE"]);
    assert.equal(snapshotOf(await quote(call, stay.id, { storeId: await store("Otra tienda", 20) })).totalAmount, 1596);
    assert.equal(snapshotOf(await quote(call, stay.id)).storeDiscountId, undefined);
  });
  await check("Patente liberada: no admite descuento de locatario", async () => {
    const stay = await openStay(call, 95);
    const authorization = (await sql.query("select id from released_plate_authorizations limit 1")).rows[0];
    assert.ok(authorization, "falta una autorización local para esta prueba");
    await sql.query("update parking_stays set released_plate_authorization_id=$2, released_plate_snapshot='{}' where id=$1", [stay.id, authorization.id]);
    const response = await quote(call, stay.id, { storeId: cafe });
    assert.deepEqual([response.status, response.body.code], [409, "RELEASED_PAYMENT_NO_STORE_DISCOUNT"]);
  });
  await check("Dos pagos simultáneos del mismo ticket: solo uno se registra", async () => {
    const stay = await openStay(call, 95);
    const snapshot = snapshotOf(await quote(call, stay.id, { storeId: cafe }));
    const results = await Promise.all([cash(call, stay.id, snapshot), cash(call, stay.id, snapshot)]);
    assert.equal(results.filter((result) => result.status === 200).length, 1);
  });
  await check("Lista del POS: solo vigentes de su estacionamiento, ordenados; vacía si el módulo se desactiva", async () => {
    const list = await call("/api/pos/locatarios");
    assert.equal(list.status, 200, list.body?.error);
    const names = list.body.data.stores.map((item) => item.name);
    assert.ok(names.includes("Café Ñandú") && names.includes("Vence hoy") && names.includes("Sin descuento"));
    for (const hidden of ["Vencido ayer", "Inactivo", "E2E ajeno"]) assert.ok(!names.includes(hidden), hidden);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, "es")));
    assert.deepEqual(list.body.data.stores.find((item) => item.id === cafe), { id: cafe, name: "Café Ñandú", category: "RESTAURANT", percent: 15 });
    assert.equal((await call("/api/pos/stays")).body.data.storeDiscountsEnabled, true);
    await sql.query("update store_discount_parking_settings set enabled=false where parking_id=$1", [PARKING]);
    const off = await call("/api/pos/locatarios");
    const terminal = await call("/api/pos/stays");
    await sql.query("update store_discount_parking_settings set enabled=true where parking_id=$1", [PARKING]);
    assert.deepEqual([off.body.data, terminal.body.data.storeDiscountsEnabled], [{ enabled: false, stores: [] }, false]);
    assert.equal((await api("invalido")("/api/pos/locatarios")).status, 401);
  });
  // Etapa 4: reporte y cierre. Parte de cero para comparar totales exactos.
  await check("Reporte y cierre de turno: detalle, por locatario, por operador, recaudación, permisos y cierre", async () => {
    await cleanup();
    await sql.query("insert into store_discount_parking_settings (parking_id, company_id, enabled) values ($1,$2,true)", [PARKING, COMPANY]);
    const a = await store("Tienda A", 15);
    const b = await store("Tienda B", 0);
    // 1.995 con 15 % (299), 1.995 con 20 % (399), 1.995 con 0 % y 1.995 sin locatario.
    const pay = async (storeId) => { const stay = await openStay(call, 95); const paid = await cash(call, stay.id, snapshotOf(await quote(call, stay.id, storeId ? { storeId } : undefined))); assert.equal(paid.status, 200, paid.body?.error); return stay.id; };
    const first = await pay(a);
    await sql.query("update store_discount_stores set discount_percent=20 where id=$1", [a]);
    await pay(a); await pay(b); await pay(null);

    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
    const ownerEmail = "loc.reportes@parkfacil.test";
    const users = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const known = users.data.users.find((item) => item.email === ownerEmail);
    const owner = known ? await admin.auth.admin.updateUserById(known.id, { password }) : await admin.auth.admin.createUser({ email: ownerEmail, password, email_confirm: true });
    if (owner.error) throw owner.error;
    await sql.query("insert into company_members (user_id, company_id, full_name, role, status, pos_only, must_change_password, product_scope) values ($1,$2,'Administrador E2E Locatarios','company_admin','active',false,false,'OFF_STREET') on conflict (user_id) do update set status='active', role='company_admin', company_id=$2", [owner.data.user.id, COMPANY]);
    const login = await createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, options).auth.signInWithPassword({ email: ownerEmail, password });
    if (login.error) throw login.error;
    const portal = async (path) => { const response = await fetch(`${appUrl}${path}`, { headers: { authorization: `Bearer ${login.data.session.access_token}`, "x-forwarded-host": "cliente.localhost" } }); return { status: response.status, body: await response.json().catch(() => ({})) }; };
    const report = (view, extra = "") => portal(`/api/reportes-off-street?type=storeDiscounts&view=${view}&all=true&dateFrom=${day}&dateTo=${day}&parkingId=E2E-LOC${extra}`);

    const detail = await report("detail");
    assert.equal(detail.status, 200, detail.body?.error);
    assert.deepEqual(detail.body.data.rows.map((item) => [item.storeName, item.storePercent, item.discountAmount]).sort(), [["Tienda A", 15, 299], ["Tienda A", 20, 399], ["Tienda B", 0, 0]]);
    const stores = (await report("store")).body.data.rows;
    assert.deepEqual(stores.map((item) => [item.storeName, item.percentApplied, item.storeExits, item.subtotalAmount, item.discountAmount, item.amount]), [["Tienda A", "15 % a 20 %", 2, 3990, 698, 3292], ["Tienda B", "0 %", 1, 1995, 0, 1995]]);
    const operators = (await report("operator")).body.data.rows;
    assert.deepEqual(operators.map((item) => [item.operator, item.paidExits, item.storeExits, item.storeRate, item.discountAmount, item.topStore]), [["Operador E2E Locatarios", 4, 3, 75, 698, "Tienda A (2)"]]);
    assert.equal((await report("detail", `&operatorId=${randomUUID()}`)).body.data.rows.length, 0);
    assert.equal((await report("otra")).status, 400);
    const other = (await sql.query("select code from parkings where company_id <> $1 and type='OFF_STREET' limit 1", [COMPANY])).rows[0].code;
    assert.equal((await portal(`/api/reportes-off-street?type=storeDiscounts&dateFrom=${day}&dateTo=${day}&parkingId=${encodeURIComponent(other)}`)).status, 404);
    assert.equal((await call("/api/reportes-off-street?type=storeDiscounts")).status, 403);

    const revenue = await portal(`/api/recaudacion?all=true&dateFrom=${day}&dateTo=${day}&parkingId=E2E-LOC`);
    assert.deepEqual(revenue.body.data.rows.filter((item) => item.storeDiscount).map((item) => item.storeDiscount).sort(), ["Tienda A (15 %)", "Tienda A (20 %)"]);
    assert.equal((await portal(`/api/operacion/${first}`)).body.data?.storeDiscount?.percent, 15);

    // Turno propio con estos cuatro pagos: se ve antes y después de cerrar.
    const shiftId = (await sql.query("select payment_shift_id from parking_stays where id=$1", [first])).rows[0].payment_shift_id;
    const before = await call("/api/pos/shift");
    assert.deepEqual(before.body.data.preview.storeDiscounts, { count: 3, discountAmount: 698 });
    const form = await portal(`/api/turnos/${shiftId}/cerrar`);
    assert.equal(form.status, 200, form.body?.error);
    assert.deepEqual(form.body.data.summary.storeDiscounts, { count: 3, discountAmount: 698 });
    const closed = await call("/api/pos/shift/close", { method: "POST", body: { confirm: true, declaredCashAmount: before.body.data.preview.cashAmount } });
    assert.equal(closed.status, 200, closed.body?.error);
    assert.deepEqual(closed.body.data.closure.storeDiscounts, { count: 3, discountAmount: 698 });
    assert.equal(closed.body.data.closure.cashAmount, before.body.data.preview.cashAmount);
    const closures = await portal(`/api/recaudacion/cierres?all=true&dateFrom=${day}&dateTo=${day}&parkingId=E2E-LOC`);
    const own = closures.body.data.rows.find((item) => item.shiftId === shiftId);
    const { rows: saved } = await sql.query("select id from shift_closures where shift_id=$1", [shiftId]);
    assert.deepEqual((await portal(`/api/cierres-turno/${saved[0].id}`)).body.data.storeDiscounts, { count: 3, discountAmount: 698 });
    assert.deepEqual([own.storeDiscountCount, own.storeDiscountAmount, own.couponCount], [3, 698, 0]);
  });
  // PREPARAR_NAVEGADOR=1: deja tickets, locatarios y la cuenta local para probar la pantalla del POS.
  if (process.env.PREPARAR_NAVEGADOR) {
    await cleanup();
    await sql.query("insert into store_discount_parking_settings (parking_id, company_id, enabled) values ($1,$2,true)", [PARKING, COMPANY]);
    for (const [name, percent] of [["Café Ñandú", 15], ["Óptica Central", 20], ["Gratis total", 100], ["Librería sin descuento", 0]]) await store(name, percent);
    await sql.query("update store_discount_stores set category='STORE' where parking_id=$1 and name <> 'Café Ñandú'", [PARKING]);
    await ensureShift();
    const { rows: shown } = await sql.query("select id from store_discount_stores where parking_id=$1 order by name", [PARKING]);
    for (const storeId of [shown[0].id, shown[0].id, shown[3].id, shown[2].id, null]) {
      const stay = await openStay(call, 95);
      assert.equal((await cash(call, stay.id, snapshotOf(await quote(call, stay.id, storeId ? { storeId } : undefined)))).status, 200);
    }
    for (let index = 0; index < 2; index += 1) await openStay(call, 95);
    writeFileSync(".env.pos-navegador.local", `POS_EMAIL=${EMAIL}\nPORTAL_EMAIL=loc.reportes@parkfacil.test\nPASSWORD=${password}\n`);
    keep = true;
  }
  console.log(failed ? `\n${failed} comprobaciones con falla` : "\nTodo correcto");
} finally {
  await sql.query("rollback").catch(() => {});
  if (!keep) {
    await cleanup();
    await sql.query("begin");
    await sql.query("set local session_replication_role = replica");
    await sql.query("delete from shift_closures where parking_id=$1", [PARKING]);
    await sql.query("delete from operator_shifts where parking_id=$1 and status='CLOSED'", [PARKING]);
    await sql.query("commit");
    // La cuenta del Portal solo existe para esta prueba.
    const { rows: temporal } = await sql.query("select id from auth.users where email='loc.reportes@parkfacil.test'");
    for (const user of temporal) {
      await sql.query("delete from company_members where user_id=$1", [user.id]);
      await admin.auth.admin.deleteUser(user.id);
    }
  }
  await sql.end();
}
process.exitCode = failed ? 1 : 0;
