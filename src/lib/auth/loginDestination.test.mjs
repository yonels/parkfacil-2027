import test from "node:test";
import assert from "node:assert/strict";
import { getSafeDestination, getProductLoginDestination } from "./loginDestination.mjs";

test("sin next, degrada a la raiz", () => {
  assert.equal(getSafeDestination(null), "/");
  assert.equal(getSafeDestination(undefined), "/");
  assert.equal(getSafeDestination(""), "/");
});

test("respeta un next interno valido", () => {
  assert.equal(getSafeDestination("/data-entry"), "/data-entry");
  assert.equal(getSafeDestination("/dispositivos"), "/dispositivos");
});

test("rechaza destinos externos o protocolo-relativos", () => {
  assert.equal(getSafeDestination("https://otro-dominio.cl"), "/");
  assert.equal(getSafeDestination("//otro-dominio.cl"), "/");
  assert.equal(getSafeDestination("javascript:alert(1)"), "/");
});

const alIngresar = (enabledProducts, extra = {}) => getProductLoginDestination({
  portal: "cliente", destination: "/dashboard-off-street", role: "company_admin", enabledProducts, ...extra,
});

test("con un solo producto, el ingreso lleva al Dashboard de ese producto", () => {
  assert.equal(alIngresar(["ON_STREET"]), "/on-street-qr");
  assert.equal(alIngresar(["ON_STREET"], { destination: "/" }), "/on-street-qr");
  assert.equal(alIngresar(["OFF_STREET"]), "/dashboard-off-street");
});

test("el operador Off Street no llega a un Dashboard que no puede abrir", () => {
  assert.equal(alIngresar(["OFF_STREET"], { role: "operator" }), "/estacionamientos");
});

test("con ambos productos o ninguno se conserva el destino por defecto", () => {
  assert.equal(alIngresar(["OFF_STREET", "ON_STREET"]), "/dashboard-off-street");
  assert.equal(alIngresar([]), "/dashboard-off-street");
});

test("respeta una ruta pedida y no afecta a los otros portales", () => {
  assert.equal(alIngresar(["ON_STREET"], { destination: "/centro-sms" }), "/centro-sms");
  for (const portal of ["root", "terminal", "inspector"]) assert.equal(alIngresar(["ON_STREET"], { portal }), "/dashboard-off-street");
});
