import test from "node:test";
import assert from "node:assert/strict";
import { canAccessPath, hasEnabledProduct, hasPermission, navigationVisibleForRole, PERMISSIONS, PRODUCTS, resolveEnabledProducts, ROLES } from "./permissions.mjs";

test("platform_admin conserva acceso global solo desde Root", () => {
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/empresas"), true);
  assert.equal(canAccessPath({ portal: "client", role: "platform_admin" }, "/"), false);
});

test("company_admin no entra a módulos exclusivos de Root", () => {
  const context = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET", "ON_STREET"] };
  assert.equal(canAccessPath(context, "/usuarios"), true);
  assert.equal(canAccessPath(context, "/empresas"), false);
  assert.equal(canAccessPath(context, "/contratos/123"), false);
  assert.equal(canAccessPath(context, "/facturacion"), false);
});

test("Facturación queda temporalmente disponible solo para platform_admin desde Root", () => {
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/facturacion"), true);
  assert.equal(canAccessPath({ portal: "client", role: "company_admin" }, "/facturacion"), false);
  assert.equal(canAccessPath({ portal: "client", role: "operator" }, "/facturacion"), false);
});

test("operator queda fuera de administración de usuarios y empresa", () => {
  const context = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(context, "/operacion"), true);
  assert.equal(canAccessPath(context, "/usuarios"), false);
  assert.equal(hasPermission("operator", PERMISSIONS.USERS_MANAGE), false);
  assert.equal(hasPermission("company_admin", PERMISSIONS.USERS_MANAGE), true);
  assert.equal(hasPermission("company_admin", PERMISSIONS.USER_CREDENTIALS_MANAGE), true);
  assert.equal(hasPermission("operator", PERMISSIONS.USER_CREDENTIALS_MANAGE), false);
});

// Dashboard Off Street (Fase 3): visible/alcanzable para platform_admin y
// company_admin, nunca para operator ni inspector -- la API ya exige
// REPORTS_READ (que operator/inspector no tienen); este prefijo asegura que
// el menú y proxy.js (ambos consumen canAccessPath) coincidan con esa regla
// en vez de ofrecer un enlace que la API luego rechazaría con 403.
test("Dashboard Off Street: platform_admin y company_admin acceden, operator e inspector quedan fuera", () => {
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/dashboard-off-street"), true);
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(admin, "/dashboard-off-street"), true);
  const operator = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(operator, "/dashboard-off-street"), false);
  assert.equal(canAccessPath({ portal: "inspector", role: "inspector" }, "/dashboard-off-street"), false);
});

test("Dashboard Off Street: navigationVisibleForRole oculta el ítem del menú para operator", () => {
  const item = { href: "/dashboard-off-street", label: "Dashboard" };
  const operator = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(navigationVisibleForRole(item, operator), false);
  assert.equal(navigationVisibleForRole(item, admin), true);
});

// Reportes Off Street (Fase 4): misma regla que el Dashboard (Fase 3) --
// platform_admin/company_admin permitido, operator/inspector fuera, tanto
// en la ruta (proxy.js) como en la visibilidad del menú.
test("Reportes Off Street: platform_admin y company_admin acceden, operator e inspector quedan fuera", () => {
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/reportes-off-street"), true);
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(admin, "/reportes-off-street"), true);
  const operator = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(operator, "/reportes-off-street"), false);
  assert.equal(canAccessPath({ portal: "inspector", role: "inspector" }, "/reportes-off-street"), false);
});

test("Reportes Off Street: navigationVisibleForRole oculta el ítem del menú para operator", () => {
  const item = { href: "/reportes-off-street", label: "Reportes" };
  const operator = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(navigationVisibleForRole(item, operator), false);
  assert.equal(navigationVisibleForRole(item, admin), true);
});

// Recaudación (Fase 2, defecto real encontrado en la validación Fase 5
// §17): la API (REPORTS_READ) ya rechazaba a operator con 403, pero
// "/recaudacion" faltaba en COMPANY_ADMIN_PREFIXES -- el menú SÍ le ofrecía
// el enlace a operator aunque la API lo fuera a rechazar igual. Mismo
// criterio que Dashboard/Reportes: navegación y API alineadas.
test("Recaudación: platform_admin y company_admin acceden, operator e inspector quedan fuera", () => {
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/recaudacion"), true);
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(admin, "/recaudacion"), true);
  const operator = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(operator, "/recaudacion"), false);
  assert.equal(canAccessPath({ portal: "inspector", role: "inspector" }, "/recaudacion"), false);
});

test("Recaudación: navigationVisibleForRole oculta el ítem del menú para operator", () => {
  const item = { href: "/recaudacion", label: "Recaudación" };
  const operator = { portal: "client", role: "operator", enabledProducts: ["OFF_STREET"] };
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(navigationVisibleForRole(item, operator), false);
  assert.equal(navigationVisibleForRole(item, admin), true);
});

test("creación On Street (área/calle/tramo): Root y company_admin con On Street; operator no (SOL-2026-11-28-001)", () => {
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/on-street-qr/areas/nueva"), true);
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/on-street-qr/calles/nueva"), true);
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, "/on-street-qr/tramos/nuevo"), true);

  const admin = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET", "ON_STREET"] };
  assert.equal(canAccessPath(admin, "/on-street-qr/areas/nueva"), true);
  assert.equal(canAccessPath(admin, "/on-street-qr/calles/nueva"), true);
  assert.equal(canAccessPath(admin, "/on-street-qr/tramos/nuevo"), true);

  const operator = { portal: "client", role: "operator", enabledProducts: ["ON_STREET"] };
  assert.equal(canAccessPath(operator, "/on-street-qr/areas/nueva"), false);

  // El resto de /on-street-qr (fuera de crear área/calle/tramo) sigue
  // disponible para company_admin, sin cambios -- siempre que el producto
  // On Street esté habilitado (ver bloque de acceso por producto abajo).
  assert.equal(canAccessPath(admin, "/on-street-qr/ubicaciones"), true);
  assert.equal(canAccessPath(admin, "/on-street-qr/sesiones"), true);
});

test("Terminal permite solo /pos a roles con operations:use", () => {
  const operator = { portal: "terminal", role: "operator" };
  assert.equal(canAccessPath(operator, "/pos"), true);
  for (const path of ["/", "/empresas", "/usuarios", "/facturacion", "/operacion", "/dispositivos"]) {
    assert.equal(canAccessPath(operator, path), false, `${path} debe quedar fuera del Terminal`);
  }
  assert.equal(canAccessPath({ portal: "terminal", role: "viewer" }, "/pos"), false);
  assert.equal(canAccessPath({ portal: "terminal", role: "platform_admin" }, "/pos"), true);
});

// --- Acceso diferenciado por producto (Off Street / On Street) ---
// Ver companies.enabled_products (migración 20260822090000) y §5-§9/§27-§28
// de la auditoría "ACCESO DIFERENCIADO OFF-STREET / ON-STREET".

test("resolveEnabledProducts: platform_admin siempre tiene ambos productos, ignore lo que traiga la empresa", () => {
  assert.deepEqual(resolveEnabledProducts(ROLES.PLATFORM_ADMIN, null), ["OFF_STREET", "ON_STREET"]);
  assert.deepEqual(resolveEnabledProducts(ROLES.PLATFORM_ADMIN, { enabled_products: [] }), ["OFF_STREET", "ON_STREET"]);
});

test("resolveEnabledProducts: company_admin/operator quedan limitados a companies.enabled_products, saneado", () => {
  assert.deepEqual(resolveEnabledProducts(ROLES.COMPANY_ADMIN, { enabled_products: ["OFF_STREET"] }), ["OFF_STREET"]);
  assert.deepEqual(resolveEnabledProducts(ROLES.COMPANY_ADMIN, { enabled_products: ["ON_STREET"] }), ["ON_STREET"]);
  assert.deepEqual(resolveEnabledProducts(ROLES.OPERATOR, { enabled_products: ["OFF_STREET", "ON_STREET"] }), ["OFF_STREET", "ON_STREET"]);
  // Nunca se confía en valores arbitrarios que pudieran llegar en la columna.
  assert.deepEqual(resolveEnabledProducts(ROLES.COMPANY_ADMIN, { enabled_products: ["OFF_STREET", "OTRO_PRODUCTO"] }), ["OFF_STREET"]);
  // Sin empresa/columna -> ningún producto (fail closed, nunca ambos por defecto).
  assert.deepEqual(resolveEnabledProducts(ROLES.COMPANY_ADMIN, null), []);
  assert.deepEqual(resolveEnabledProducts(ROLES.COMPANY_ADMIN, { enabled_products: [] }), []);
});

test("hasEnabledProduct", () => {
  assert.equal(hasEnabledProduct(["OFF_STREET"], PRODUCTS.OFF_STREET), true);
  assert.equal(hasEnabledProduct(["OFF_STREET"], PRODUCTS.ON_STREET), false);
  assert.equal(hasEnabledProduct(undefined, PRODUCTS.OFF_STREET), false);
  assert.equal(hasEnabledProduct([], PRODUCTS.OFF_STREET), false);
});

test("Empresa solo Off Street: no puede acceder a On Street ni con la ruta exacta", () => {
  const offStreetOnly = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath(offStreetOnly, "/estacionamientos"), true);
  assert.equal(canAccessPath(offStreetOnly, "/estacionamientos?tipo=OFF_STREET".split("?")[0]), true);
  assert.equal(canAccessPath(offStreetOnly, "/on-street-qr"), false);
  assert.equal(canAccessPath(offStreetOnly, "/on-street-qr/reportes"), false);
  assert.equal(canAccessPath(offStreetOnly, "/on-street-qr/ubicaciones"), false);
});

test("Empresa solo On Street: no puede acceder a Off Street ni con la ruta exacta", () => {
  const onStreetOnly = { portal: "client", role: "company_admin", enabledProducts: ["ON_STREET"] };
  assert.equal(canAccessPath(onStreetOnly, "/on-street-qr"), true);
  assert.equal(canAccessPath(onStreetOnly, "/on-street-qr/reportes"), true);
  assert.equal(canAccessPath(onStreetOnly, "/estacionamientos"), false);
  assert.equal(canAccessPath(onStreetOnly, "/estacionamientos/parking-123"), false);
});

test("Empresa con ambos productos accede a los dos; empresa sin ninguno queda fuera de ambos", () => {
  const both = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET", "ON_STREET"] };
  assert.equal(canAccessPath(both, "/estacionamientos"), true);
  assert.equal(canAccessPath(both, "/on-street-qr"), true);

  const none = { portal: "client", role: "company_admin", enabledProducts: [] };
  assert.equal(canAccessPath(none, "/estacionamientos"), false);
  assert.equal(canAccessPath(none, "/on-street-qr"), false);
  // El resto de la plataforma (no ligado a un producto) sigue disponible.
  assert.equal(canAccessPath(none, "/usuarios"), true);
});

// Regresión: "Off Street" en navigation.js usa un href con query string
// ("/estacionamientos?tipo=OFF_STREET"). navigationVisibleForRole debe
// quitarla antes de evaluar canAccessPath -- de lo contrario el ítem queda
// visible para una empresa exclusivamente On Street, aunque /estacionamientos
// esté correctamente bloqueado a nivel de página/API (bug detectado en la
// validación QA de acceso por producto).
test("navigationVisibleForRole: quita la query string del href antes de evaluar el producto requerido", () => {
  const offStreetItem = { href: "/estacionamientos?tipo=OFF_STREET", label: "Off Street" };
  const onStreetOnly = { portal: "client", role: "company_admin", enabledProducts: ["ON_STREET"] };
  assert.equal(navigationVisibleForRole(offStreetItem, onStreetOnly), false);

  const offStreetOnly = { portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] };
  assert.equal(navigationVisibleForRole(offStreetItem, offStreetOnly), true);
});

test("Root nunca queda sujeto a la restricción por producto", () => {
  const root = { portal: "root", role: "platform_admin" };
  assert.equal(canAccessPath(root, "/estacionamientos"), true);
  assert.equal(canAccessPath(root, "/on-street-qr"), true);
});

// SOL-2026-10-19-001: «Cupones y descuentos» vive en el árbol Off Street; solo administrador
// de empresa con Off Street contratado (y Root).
test("cupones: solo administrador con Off Street contratado; Root siempre", () => {
  // Etapa C (SOL-2026-10-19-002): además, la empresa debe haber contratado el módulo.
  const admin = { portal: "client", role: ROLES.COMPANY_ADMIN, enabledProducts: [PRODUCTS.OFF_STREET], couponModuleStatus: "ACTIVE" };
  assert.equal(canAccessPath(admin, "/cupones"), true);
  assert.equal(canAccessPath({ ...admin, couponModuleStatus: "DISABLED" }, "/cupones"), true, "contratado e inactivo: solo lectura");
  assert.equal(canAccessPath({ ...admin, couponModuleStatus: "EXPIRED" }, "/cupones"), true);
  assert.equal(canAccessPath({ ...admin, couponModuleStatus: "NOT_CONTRACTED" }, "/cupones"), false);
  assert.equal(canAccessPath({ ...admin, couponModuleStatus: undefined }, "/cupones"), false, "sin dato = no contratado");
  assert.equal(canAccessPath({ ...admin, enabledProducts: [PRODUCTS.ON_STREET] }, "/cupones"), false);
  assert.equal(canAccessPath({ ...admin, enabledProducts: [] }, "/cupones"), false);
  assert.equal(canAccessPath({ portal: "client", role: ROLES.OPERATOR, enabledProducts: [PRODUCTS.OFF_STREET] }, "/cupones"), false);
  assert.equal(canAccessPath({ portal: "root", role: ROLES.PLATFORM_ADMIN }, "/cupones"), true);
  assert.equal(navigationVisibleForRole({ href: "/cupones" }, admin), true);
  assert.equal(navigationVisibleForRole({ href: "/cupones" }, { portal: "client", role: ROLES.OPERATOR, enabledProducts: [PRODUCTS.OFF_STREET] }), false);
  // SOL-2026-10-20-002: Crear y Eliminar con el mismo control que /cupones (también por URL directa).
  for (const path of ["/cupones/crear", "/cupones/eliminar"]) {
    assert.equal(canAccessPath(admin, path), true, path);
    assert.equal(canAccessPath({ ...admin, couponModuleStatus: "NOT_CONTRACTED" }, path), false, path);
    assert.equal(canAccessPath({ portal: "client", role: ROLES.OPERATOR, enabledProducts: [PRODUCTS.OFF_STREET] }, path), false, path);
    assert.equal(canAccessPath({ portal: "root", role: ROLES.PLATFORM_ADMIN }, path), true, path);
    assert.equal(navigationVisibleForRole({ href: path }, admin), true, path);
  }
});

test("cupones: el ítem del menú está en el árbol Off Street y ya no en Administración", async () => {
  const { readFileSync } = await import("node:fs");
  const nav = readFileSync(new URL("../../config/navigation.js", import.meta.url), "utf8");
  const offStreet = nav.slice(nav.indexOf('label: "Off Street"'), nav.indexOf('label: "On Street"') > nav.indexOf('label: "Off Street"') ? nav.indexOf('label: "On Street"') : nav.indexOf('label: "Administración"'));
  const admin = nav.slice(nav.indexOf('label: "Administración"'));
  // SOL-2026-10-20-002: carpeta con Consultar, Crear y Eliminar.
  assert.match(offStreet, /href: "\/cupones",\s*label: "Cupones y descuentos",\s*icon: TicketPercent,\s*activePrefix: "\/cupones",/);
  // SOL-2026-12-18-002: «Crear» salió del menú (era la misma pantalla); queda «Cupones».
  assert.match(offStreet, /\{ href: "\/cupones\/configurar", label: "Configurar cupones" \},[\s\S]*?\{ href: "\/cupones", label: "Cupones" \},\s*\{ href: "\/cupones\/eliminar", label: "Eliminar cupones" \},/);
  assert.doesNotMatch(nav, /Crear cupones|Consultar cupones|href: "\/cupones\/crear"/);
  assert.doesNotMatch(nav, /Editar cupones/);
  assert.match(offStreet, /"\/pago-liberado", "\/cupones"\]/);
  assert.doesNotMatch(admin, /href: "\/cupones"/);
  assert.doesNotMatch(admin, /"\/cupones"/);
});

test("SOL-2026-11-28-001: company_admin abre listados, fichas y creación de Áreas/Calles/Tramos de la pestaña Estructura", () => {
  const admin = { portal: "client", role: "company_admin", enabledProducts: ["ON_STREET"] };
  for (const path of ["/on-street-qr/areas", "/on-street-qr/calles", "/on-street-qr/tramos", "/on-street-qr/areas/abc", "/on-street-qr/calles/abc"]) {
    assert.equal(canAccessPath(admin, path), true, path);
  }
  // También crea (decisión del usuario, SOL-2026-11-28-001).
  for (const path of ["/on-street-qr/areas/nueva", "/on-street-qr/calles/nueva", "/on-street-qr/tramos/nuevo"]) {
    assert.equal(canAccessPath(admin, path), true, path);
  }
  // Operador y empresas sin On Street siguen sin acceso.
  assert.equal(canAccessPath({ portal: "client", role: "operator", enabledProducts: ["ON_STREET"] }, "/on-street-qr/areas"), false);
  assert.equal(canAccessPath({ portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] }, "/on-street-qr/areas"), false);
});
