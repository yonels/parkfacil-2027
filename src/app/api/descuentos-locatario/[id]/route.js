import { NextResponse } from "next/server";
import { storeFromDb, validateStoreInput } from "@/lib/storeDiscounts/storeDiscountCore.mjs";
import { authorizeStoreDiscounts, fail, rpcFailure, UUID } from "@/lib/storeDiscounts/storeDiscountServer";

// PATCH { active } activa o desactiva; PATCH { name, category, discountPercent,
// expiresOn, expectedUpdatedAt } modifica. No hay eliminación: se conserva el historial.
export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  const auth = await authorizeStoreDiscounts(request, "admin");
  if (auth.response) return auth.response;
  const { id } = await params;
  if (!UUID.test(String(id || ""))) return fail("No se encontró el locatario.", 404);
  const body = await request.json().catch(() => null);

  if (body && "active" in body) {
    if (typeof body.active !== "boolean") return fail("Indica si el locatario se activa o desactiva.", 400);
    const { data, error } = await auth.db.rpc("store_discount_set_status", { p_actor_id: auth.actorId, p_company_id: auth.companyId, p_store_id: id, p_active: body.active });
    if (error) return rpcFailure(error, "No fue posible cambiar el estado del locatario.");
    return NextResponse.json({ data: storeFromDb(data) });
  }

  // Permite corregir un descuento vencido sin renovarlo; la base compara con su fecha guardada.
  const input = validateStoreInput(body, { previousExpiresOn: body?.expiresOn });
  if (!input.ok) return fail("Revisa los datos del locatario.", 400, { code: "VALIDATION_ERROR", fields: input.errors });
  const expected = String(body.expectedUpdatedAt || "");
  if (!expected || Number.isNaN(Date.parse(expected))) return fail("Actualiza la lista antes de modificar el locatario.", 400);
  const { data, error } = await auth.db.rpc("store_discount_save", {
    p_actor_id: auth.actorId, p_company_id: auth.companyId, p_parking_id: null, p_store_id: id, p_expected_updated_at: expected,
    p_name: input.row.name, p_category: input.row.category, p_discount_percent: input.row.discountPercent, p_expires_on: input.row.expiresOn,
  });
  if (error) return rpcFailure(error, "No fue posible guardar el locatario.");
  return NextResponse.json({ data: storeFromDb(data) });
}
