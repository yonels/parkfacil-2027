import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { companiesForParking, parkingCompanyRejection } from "./estacionamientos.mjs";

const list = [
  { id: "a", estado: "active", tipoRelacion: "client" },
  { id: "b", estado: "active", tipoRelacion: "administrator" },
  { id: "c", estado: "inactive", tipoRelacion: "client" },
  { id: "d", estado: "active", tipoRelacion: "operator" },
];

test("al crear, solo se ofrecen empresas cliente activas", () => {
  assert.deepEqual(companiesForParking(list).map((item) => item.id), ["a"]);
});

test("al editar, se conserva la empresa actual del estacionamiento", () => {
  assert.deepEqual(companiesForParking(list, "d").map((item) => item.id), ["a", "d"]);
});

test("cada rechazo explica su motivo", () => {
  assert.equal(parkingCompanyRejection({ status: "active", relationship_type: "client" }), null);
  assert.equal(parkingCompanyRejection(null).code, "RESOURCE_NOT_FOUND");
  assert.equal(parkingCompanyRejection({ status: "active", relationship_type: "administrator" }).code, "COMPANY_NOT_CLIENT");
  assert.equal(parkingCompanyRejection({ status: "inactive", relationship_type: "client" }).code, "COMPANY_INACTIVE");
});

test("el formulario y la API usan la misma regla", async () => {
  assert.match(await readFile(new URL("../components/estacionamientos/EstacionamientoForm.js", import.meta.url), "utf8"), /companiesForParking\(companies, parking\?\.companyId\)/);
  assert.match(await readFile(new URL("../app/api/estacionamientos/route.js", import.meta.url), "utf8"), /parkingCompanyRejection\(company\.data\)/);
});
