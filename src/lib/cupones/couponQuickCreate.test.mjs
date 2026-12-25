import test from "node:test";
import assert from "node:assert/strict";
import { clampQuantity, defaultCampaignName, findMerchantByName, inferValidityPreset, lastBatchForMerchant, nextMerchantCode, quickBenefitError, quickBenefitText, validityRange } from "./couponQuickCreate.mjs";

test("validityRange: inicio inmediato y término a las 23:59 local", () => {
  const now = new Date(2026, 11, 18, 10, 30);
  const today = validityRange("today", now);
  assert.equal(today.validFrom, now.toISOString());
  assert.equal(today.expiresAt, new Date(2026, 11, 18, 23, 59).toISOString());
  assert.equal(validityRange("d7", now).expiresAt, new Date(2026, 11, 25, 23, 59).toISOString());
  assert.equal(validityRange("d30", now).expiresAt, new Date(2027, 0, 17, 23, 59).toISOString());
  assert.equal(validityRange("eom", now).expiresAt, new Date(2026, 11, 31, 23, 59).toISOString());
  assert.equal(validityRange("eom", new Date(2027, 1, 3)).expiresAt, new Date(2027, 1, 28, 23, 59).toISOString());
});

test("inferValidityPreset reconoce los botones usados en un lote anterior", () => {
  const now = new Date(2026, 11, 18, 10, 30);
  for (const preset of ["today", "d7", "d30"]) {
    const range = validityRange(preset, now);
    assert.equal(inferValidityPreset(range.validFrom, range.expiresAt), preset);
  }
  const eom = validityRange("eom", new Date(2026, 11, 3));
  assert.equal(inferValidityPreset(eom.validFrom, eom.expiresAt), "eom");
  assert.equal(inferValidityPreset("x", "y"), "d7");
});

test("tienda: búsqueda por nombre sin distinguir mayúsculas ni espacios", () => {
  const merchants = [{ id: "a", name: "Bombones Uno", companyId: "emp-1" }, { id: "b", name: "Palitos 1", companyId: "emp-2" }];
  assert.equal(findMerchantByName(merchants, "  bombones   uno ")?.id, "a");
  assert.equal(findMerchantByName(merchants, "Bombones"), null);
  assert.equal(findMerchantByName(merchants, "Palitos 1", "emp-1"), null);
  assert.equal(findMerchantByName(merchants, ""), null);
});

test("código interno automático TDA-NNN", () => {
  assert.equal(nextMerchantCode([]), "TDA-001");
  assert.equal(nextMerchantCode(["TDA-001", "tda-009", "BOMB-1"]), "TDA-010");
  assert.equal(nextMerchantCode(["TDA-999"]), "TDA-1000");
});

test("descuento solo en pesos o % del total", () => {
  assert.equal(quickBenefitError("FIXED_AMOUNT", 1000), null);
  assert.equal(quickBenefitError("PERCENTAGE", 100), null);
  assert.equal(quickBenefitError("PERCENTAGE", 12.5), null);
  assert.match(quickBenefitError("FREE_MINUTES", 30), /pesos o en %/);
  assert.match(quickBenefitError("PERCENTAGE", 101), /entre 1 y 100/);
  assert.match(quickBenefitError("PERCENTAGE", 0.5), /entre 1 y 100/);
  assert.match(quickBenefitError("FIXED_AMOUNT", 0), /mayor que 0/);
  assert.match(quickBenefitError("FIXED_AMOUNT", 10.5), /entero/);
  assert.equal(quickBenefitText("PERCENTAGE", 10), "10 % del total");
  assert.match(quickBenefitText("FIXED_AMOUNT", 1000), /^\$1\.000 de descuento$/);
});

test("último lote de la tienda: misma campaña y vigencia, el más reciente", () => {
  const a = validityRange("d7", new Date(2026, 11, 18, 9));
  const b = validityRange("d30", new Date(2026, 11, 10, 9));
  const coupons = [
    ...Array.from({ length: 3 }, () => ({ redeemingMerchantId: "m1", name: "Navidad", benefitType: "FIXED_AMOUNT", value: 1000, ...a })),
    { redeemingMerchantId: "m2", name: "Otra", benefitType: "PERCENTAGE", value: 10, ...a },
    ...Array.from({ length: 5 }, () => ({ redeemingMerchantId: "m1", name: "Antes", benefitType: "PERCENTAGE", value: 20, ...b })),
  ];
  assert.deepEqual(lastBatchForMerchant(coupons, "m1"), { benefitType: "FIXED_AMOUNT", value: 1000, quantity: 3, validity: "d7" });
  assert.equal(lastBatchForMerchant(coupons, "zz"), null);
  assert.equal(lastBatchForMerchant([{ redeemingMerchantId: "m3", benefitType: "FREE_MINUTES", value: 30, ...a }], "m3"), null);
});

test("cantidad entre 1 y 100 y campaña por defecto", () => {
  assert.equal(clampQuantity("250"), 100);
  assert.equal(clampQuantity(""), 1);
  assert.equal(clampQuantity(20), 20);
  assert.equal(defaultCampaignName(" Bombones  Uno ", new Date(2026, 11, 18)), "Bombones Uno · 18-12-2026");
});
