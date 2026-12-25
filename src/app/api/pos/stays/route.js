import { NextResponse } from "next/server";
import { posCardPaymentsEnabled } from "@/lib/pos/cardPaymentsAvailability.mjs";
import { couponsActiveForParking } from "@/lib/cupones/couponModuleServer";
import { storeDiscountsEnabled } from "@/lib/storeDiscounts/storeDiscountCharge.mjs";
import { authorizeOperationRequest, operationAuthorizationError, posOperationActor, posParkingSelectionRequiredResponse, resolvePosOperationalParking } from "@/lib/auth/operationAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { POS_PARKING_RESOLUTION } from "@/lib/pos/posParkingResolution.mjs";
import { listOpenPosStays } from "@/lib/posStaysService";
import { getPlatePhotoSettings } from "@/lib/offStreet/offStreetPlatePhotoSettingsRepository";
import { resolvePlatePhotoStatus } from "@/lib/offStreet/offStreetPlatePhoto.mjs";
import { configuredParkingCapacity } from "@/lib/pos/homeVehicles.mjs";
import { loadStreetLocationData, streetLocationPosView } from "@/lib/offStreet/streetLocationServer";
import { isParkingActive, PARKING_NOT_ACTIVE } from "@/lib/parkingActiveGuard.mjs";

const PLATE_PHOTO_DISABLED = { plateMode: "DISABLED", printOnTicket: false, gpsMode: "DISABLED" };

function fail(message, status = 400, details) {
  return NextResponse.json({ error: message, details }, { status });
}

export async function GET(request) {
  let authorization;
  try {
    authorization = await authorizeOperationRequest(request, PERMISSIONS.OPERATIONS_USE);
    if (authorization.response) return authorization.response;

    const resolved = await resolvePosOperationalParking(authorization);
    if (resolved.status === POS_PARKING_RESOLUTION.SELECTION_REQUIRED) {
      return NextResponse.json(posParkingSelectionRequiredResponse(), { status: 409 });
    }
    const parking = resolved.parking;
    if (!parking) {
      return fail("El usuario no tiene un estacionamiento autorizado.", 404);
    }
    // Sin esto la lista quedaba vacía en silencio (SOL-2026-10-29-016).
    if (!isParkingActive(parking)) {
      return NextResponse.json({ error: PARKING_NOT_ACTIVE.message, code: PARKING_NOT_ACTIVE.code }, { status: 409 });
    }

    // platePhotoSettings: el POS carga su estado desde esta ruta; sin este
    // campo el modo de foto que configura el administrador nunca llegaba y
    // el ingreso lo trataba siempre como DISABLED. Mismo criterio que
    // /api/data-entry: sin fila (o ante error) -> DISABLED.
    const [summary, platePhotoSettings, capacity, streetData] = await Promise.all([
      listOpenPosStays(authorization.db, parking.id, { now: new Date() }),
      // Ante un error de lectura el modo sigue siendo DISABLED (regla sin
      // cambios), pero ya no en silencio: se registra y el POS lo informa.
      getPlatePhotoSettings(authorization.db, parking.id).catch((error) => {
        console.error("[pos:stays] plate photo settings", { parkingId: parking.id, code: error?.code || null, message: error?.message || String(error) });
        return { ...PLATE_PHOTO_DISABLED, readFailed: true };
      }),
      // Same active zones used by the Off Street configurator. Query only
      // the operational parking already resolved by authorization above.
      (async () => {
        try {
          const { data, error } = await authorization.db.from("parking_zones").select("capacity").eq("parking_id", parking.id).eq("status", "ACTIVE");
          return error ? null : configuredParkingCapacity(data);
        } catch { return null; }
      })(),
      // Zonas de calle y tramos (SOL-2026-10-23-001): ante un error, el POS sigue
      // operando como recinto (sin selector de tramo).
      loadStreetLocationData(authorization.db, parking.id).catch((error) => {
        console.error("[pos:stays] street location", { parkingId: parking.id, code: error?.code || null, message: error?.message || String(error) });
        return null;
      }),
    ]);

    return NextResponse.json({
      data: {
        parking: { ...(summary.parking || parking), configuredCapacity: capacity },
        serverNow: summary.serverNow,
        stays: summary.stays,
        actor: { ...posOperationActor(authorization.context), parkingId: parking.id },
        platePhotoSettings: {
          mode: platePhotoSettings.plateMode,
          printOnTicket: platePhotoSettings.printOnTicket,
          gpsMode: platePhotoSettings.gpsMode,
          // Por qué la opción de foto está o no disponible en ESTE estacionamiento.
          status: resolvePlatePhotoStatus({ mode: platePhotoSettings.plateMode, configured: platePhotoSettings.configured === true, readFailed: platePhotoSettings.readFailed === true }),
        },
        // D2 (SOL-2026-10-18-001): tarjeta apagada en producción hasta validarla.
        cardPaymentsEnabled: posCardPaymentsEnabled(),
        // Cupones (SOL-2026-10-19-002): APLICAR CUPÓN solo donde están habilitados.
        // + módulo activo de la empresa (SOL-2026-10-19-002, etapa C).
        couponsEnabled: await couponsActiveForParking(authorization.db, parking.id),
        // Descuentos por locatario (SOL-2026-11-12-001): ante un error (o sin la migración) no se ofrecen y el cobro normal sigue.
        storeDiscountsEnabled: await storeDiscountsEnabled(authorization.db, parking.id).catch((error) => {
          console.error("[pos:stays] store discounts", { parkingId: parking.id, code: error?.code || null });
          return false;
        }),
        streetLocation: streetData ? streetLocationPosView(streetData, authorization.context.userId) : { enabled: false, segments: [], defaultSegmentId: null },
      },
    });
  } catch (error) {
    const denied = operationAuthorizationError(request, authorization?.context, error);
    if (denied) return denied;
    return fail("No fue posible cargar los vehículos estacionados.", 503);
  }
}
