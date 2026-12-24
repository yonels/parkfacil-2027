import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Root puede activar o desactivar Pago liberado, y nada más (SOL-2026-12-24-006).
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const migration = await read("../../../supabase/migrations/20261224215300_released_plate_root_activation.sql");

test("la base verifica a Root en auth.users y, si no lo es, exige company_admin", () => {
  assert.match(migration, /raw_app_meta_data->>'role' = 'platform_admin'/);
  assert.match(migration, /if v_email is null then\s+v_email := public\.released_plate_admin_actor\(p_actor_id, v_company\);/);
  assert.equal((migration.match(/create or replace function/g) || []).length, 1, "solo cambia la activación");
  assert.match(migration, /revoke all on function[^;]+from public, anon, authenticated;/);
});

test("la activación acepta a Root solo en empresas cliente activas; el administrador, solo en la suya", async () => {
  const route = await read("../../app/api/pago-liberado/patentes/estacionamientos/route.js");
  assert.match(route, /viewer !== "ROOT"\) lookup = lookup\.eq\("company_id", auth\.actor\.companyId\)/);
  assert.match(route, /listOffStreetCompanies/);
});

test("crear, editar, importar y regularizar siguen siendo solo del administrador", async () => {
  for (const path of ["route.js", "[id]/route.js", "importar/route.js", "estadias/[stayId]/regularizacion/route.js"]) {
    assert.match(await read(`../../app/api/pago-liberado/patentes/${path}`), /await authorizeReleasedPlates\(request\)/, path);
  }
});
