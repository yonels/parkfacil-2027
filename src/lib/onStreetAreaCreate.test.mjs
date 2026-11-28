// SOL-2026-11-28-001: «Nueva área» se completa dentro de On Street. Antes
// redirigía a /estacionamientos/<código>/sectores/nuevo, que en el Portal
// Cliente exige el producto OFF_STREET (empresa solo On Street → «Acceso
// denegado»).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { canAccessPath } from "./auth/permissions.mjs";

const source = (relative) => readFile(new URL(relative, import.meta.url), "utf8");

test("/on-street-qr/areas/nueva renderiza OnStreetAreaCreate y lee ?parkingId", async () => {
  const src = await source("../app/on-street-qr/areas/nueva/page.js");
  assert.match(src, /import OnStreetAreaCreate from "@\/components\/on-street-admin\/OnStreetAreaCreate"/);
  assert.match(src, /<OnStreetAreaCreate initialParkingId=\{initialParkingId\} \/>/);
  assert.doesNotMatch(src, /OnStreetQuickCreate kind="area" \/>/, "ya no usa el picker que redirige a Off Street");
});

test("OnStreetAreaCreate: reutiliza el picker con onReady y StructureEntityForm kind=sector; nunca navega a /estacionamientos", async () => {
  const src = await source("../components/on-street-admin/OnStreetAreaCreate.js");
  assert.match(src, /<OnStreetQuickCreate kind="area" onReady=/);
  assert.match(src, /kind="sector"/);
  assert.match(src, /onSaved=\{\(data\) => router\.push\(`\/on-street-qr\/areas\/\$\{data\.id\}`\)\}/);
  assert.doesNotMatch(src, /router\.push\(`\/estacionamientos/);
  assert.doesNotMatch(src, /href="\/estacionamientos/);
  assert.doesNotMatch(src, /cancelHref = .*\/estacionamientos/);
});

test("OnStreetQuickCreate: kind=area con onReady notifica en vez de redirigir", async () => {
  const src = await source("../components/on-street-admin/OnStreetQuickCreate.js");
  assert.match(src, /if \(kind === "area"\) \{[\s\S]*?if \(onReady\) \{\s*onReady\(parkingId\);\s*return;/);
});

test("la pantalla de creación es On Street: empresa solo On Street entra; sin On Street no", () => {
  const soloOnStreet = { portal: "client", role: "company_admin", enabledProducts: ["ON_STREET"] };
  assert.equal(canAccessPath(soloOnStreet, "/on-street-qr/areas/nueva"), true);
  // La ruta Off Street a la que se redirigía antes sí le estaba negada.
  assert.equal(canAccessPath(soloOnStreet, "/estacionamientos/OS-001/sectores/nuevo"), false);
  assert.equal(canAccessPath({ portal: "client", role: "company_admin", enabledProducts: ["OFF_STREET"] }, "/on-street-qr/areas/nueva"), false);
  assert.equal(canAccessPath({ portal: "client", role: "operator", enabledProducts: ["ON_STREET"] }, "/on-street-qr/areas/nueva"), false);
});
