import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Pedido del usuario 2026-12-19 (SOL-2026-11-05-005): desde una pantalla abierta por una etapa del ciclo,
// «Volver» y «Volver a Facturación» regresan al ciclo (misma empresa y período), no al menú de Facturación.
test("Volver regresa al ciclo cuando la pantalla se abrió desde una etapa", () => {
  const page = readFileSync(new URL("../../app/facturacion/page.js", import.meta.url), "utf8");
  const close = page.slice(page.indexOf("const closeModule"), page.indexOf("const closeModule") + 400);
  assert.match(close, /if \(cycleReturn\) \{ openModule\("ciclo"\); return; \}/);
  assert.ok(page.indexOf("const cycleReturn") < page.indexOf("const closeModule"));
  assert.match(page, /onClick=\{closeModule\}[^]*\{cycleReturn \? "Volver al ciclo" : "Volver a Facturación"\}/);
  assert.match(page, /onBack=\{activeModule \? closeModule : undefined\}/);
  const cycle = readFileSync(new URL("../../components/billing/BillingCycleWorkspace.js", import.meta.url), "utf8");
  assert.match(cycle, /useState\(\(\) => initialReturn\?\.companyId \|\| null\)/);
});
