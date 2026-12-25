import { NextResponse } from "next/server";
import { authorizeOperationRequest, operationAuthorizationError, posParkingSelectionRequiredResponse, resolvePosOperationalParking } from "@/lib/auth/operationAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { POS_PARKING_RESOLUTION } from "@/lib/pos/posParkingResolution.mjs";
import { listAvailableStoreDiscounts, storeDiscountsEnabled } from "@/lib/storeDiscounts/storeDiscountCharge.mjs";

// Locatarios que el operador puede elegir en la salida (SOL-2026-11-12-001): solo los
// activos y no vencidos del estacionamiento de su turno. Solo lectura.
export const dynamic = "force-dynamic";

export async function GET(request) {
  let authorization;
  try {
    authorization = await authorizeOperationRequest(request, PERMISSIONS.OPERATIONS_USE);
    if (authorization.response) return authorization.response;
    const resolved = await resolvePosOperationalParking(authorization);
    if (resolved.status === POS_PARKING_RESOLUTION.SELECTION_REQUIRED) return NextResponse.json(posParkingSelectionRequiredResponse(), { status: 409 });
    if (!resolved.parking) return NextResponse.json({ error: "El usuario no tiene un estacionamiento autorizado." }, { status: 404 });
    const enabled = await storeDiscountsEnabled(authorization.db, resolved.parking.id);
    const stores = enabled ? await listAvailableStoreDiscounts(authorization.db, resolved.parking.id) : [];
    return NextResponse.json({ data: { enabled, stores } });
  } catch (error) {
    const denied = operationAuthorizationError(request, authorization?.context, error);
    if (denied) return denied;
    console.error("[pos:locatarios]", error?.code, error?.message);
    return NextResponse.json({ error: "No fue posible cargar los locatarios." }, { status: 503 });
  }
}
