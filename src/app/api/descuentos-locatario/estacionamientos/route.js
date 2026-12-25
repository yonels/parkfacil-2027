import { NextResponse } from "next/server";
import { listOffStreetCompanies } from "@/lib/releasedPlates/releasedPlateServer";
import { authorizeStoreDiscounts, fail, rpcFailure, UUID } from "@/lib/storeDiscounts/storeDiscountServer";

// Activa o desactiva el módulo en un estacionamiento (sin costo; decisión del
// usuario, 2026-12-25). El administrador, en su empresa; Root, en empresas
// cliente activas: es su única escritura en este módulo.
export const dynamic = "force-dynamic";

export async function POST(request) {
  const auth = await authorizeStoreDiscounts(request, "read");
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => null);
  if (!UUID.test(String(body?.parkingId || "")) || typeof body.enabled !== "boolean") return fail("Indica el estacionamiento y si se activa o desactiva.", 400);
  let lookup = auth.db.from("parkings").select("id,company_id").eq("id", body.parkingId).eq("type", "OFF_STREET").eq("status", "ACTIVE");
  if (!auth.isRoot) lookup = lookup.eq("company_id", auth.companyId);
  const parking = await lookup.maybeSingle();
  if (parking.error) return fail("No fue posible validar el estacionamiento.", 500);
  if (!parking.data) return fail("Estacionamiento no encontrado.", 404);
  if (auth.isRoot) {
    try {
      const companies = await listOffStreetCompanies(auth.db);
      if (!companies.some((company) => company.id === parking.data.company_id)) return fail("Empresa no encontrada.", 404);
    } catch (error) {
      console.error("[store-discounts:activation]", error?.code, error?.message);
      return fail("No fue posible validar la empresa.", 500);
    }
  }
  const { data, error } = await auth.db.rpc("store_discount_set_parking", { p_actor_id: auth.actorId, p_parking_id: body.parkingId, p_enabled: body.enabled });
  if (error) return rpcFailure(error, "No fue posible cambiar la activación.");
  return NextResponse.json({ data: { parkingId: data.parking_id, enabled: data.enabled, updatedAt: data.updated_at, updatedByEmail: data.updated_by_email } });
}
