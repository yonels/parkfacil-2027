import { NextResponse } from "next/server";
import { authorizeReleasedPlatesRead, fail, listOffStreetCompanies, rpcFailure } from "@/lib/releasedPlates/releasedPlateServer";

// Pago liberado gestionado por el cliente (SOL-2026-10-28-003): el
// administrador activa o desactiva el módulo en un estacionamiento de su
// empresa (la RPC verifica que el estacionamiento sea de la empresa del actor).
// Root también puede hacerlo en empresas cliente activas (SOL-2026-12-24-006):
// es su única escritura en este módulo.

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request) {
  const auth = await authorizeReleasedPlatesRead(request);
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  const parkingId = String(body.parkingId || "");
  if (!UUID.test(parkingId) || typeof body.enabled !== "boolean") return fail("Indica el estacionamiento y si se activa o desactiva.", 400);
  let lookup = auth.db.from("parkings").select("id,company_id").eq("id", parkingId).eq("type", "OFF_STREET");
  if (auth.viewer !== "ROOT") lookup = lookup.eq("company_id", auth.actor.companyId);
  const parking = await lookup.maybeSingle();
  if (parking.error) return fail("No fue posible validar el estacionamiento.", 500);
  if (!parking.data) return fail("Estacionamiento no encontrado.", 404);
  if (auth.viewer === "ROOT") {
    try {
      const companies = await listOffStreetCompanies(auth.db);
      if (!companies.some((company) => company.id === parking.data.company_id)) return fail("Empresa no encontrada.", 404);
    } catch (error) {
      console.error("[released-plates:activation]", error?.code, error?.message);
      return fail("No fue posible validar la empresa.", 500);
    }
  }
  const { data, error } = await auth.db.rpc("released_plate_set_parking", { p_actor_id: auth.actor.id, p_parking_id: parkingId, p_enabled: body.enabled });
  if (error) return rpcFailure(error, "No fue posible cambiar la activación.");
  return NextResponse.json({ data: { parkingId: data.parking_id, enabled: data.enabled, updatedAt: data.updated_at } });
}
