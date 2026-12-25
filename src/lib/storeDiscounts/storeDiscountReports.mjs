// Datos del reporte «Descuentos por locatario» (SOL-2026-11-12-001, etapa 4). Recibe los
// estacionamientos ya autorizados por la ruta y nunca consulta fuera de ellos.
import { addDaysToIsoDate, filterRowsByExactOperationalDateRange } from "../pos/activityReportCore.mjs";
import { fetchAllMatchingRows, offStreetParkings, resolveQueryParkingIds } from "../offStreetRevenueService.js";
import { summarizeByOperator, summarizeByStore, toStoreDiscountRow } from "./storeDiscountReportsCore.mjs";

const fields = "id,code,license_plate,parking_id,exit_at,exit_operator_id,exit_operator_name,payment_method,payment_card_type,subtotal_amount,discount_amount,total_amount,store_discount_store_id,store_discount_name,store_discount_category,store_discount_percent";

export async function storeDiscountReport(db, scopedParkings, { view = "detail", dateFrom = null, dateTo = null, parkingId = null, companyId = null, operatorId = null } = {}) {
  const parkings = offStreetParkings(scopedParkings);
  const { queryParkingIds } = resolveQueryParkingIds(parkings, { parkingId, companyId });
  if (!queryParkingIds.length) return [];
  const places = new Map(parkings.map((parking) => [parking.id, { parkingName: parking.name, companyName: parking.companyName || "" }]));
  const widened = await fetchAllMatchingRows(() => {
    let query = db.from("parking_stays").select(fields).in("parking_id", queryParkingIds).eq("status", "PAID");
    if (view !== "operator") query = query.not("store_discount_store_id", "is", null);
    if (operatorId) query = query.eq("exit_operator_id", operatorId);
    if (dateFrom) query = query.gte("exit_at", `${addDaysToIsoDate(dateFrom, -1)}T00:00:00.000Z`);
    if (dateTo) query = query.lte("exit_at", `${addDaysToIsoDate(dateTo, 1)}T23:59:59.999Z`);
    return query.order("exit_at", { ascending: false }).order("id");
  });
  const stays = filterRowsByExactOperationalDateRange(widened, "exit_at", dateFrom, dateTo);
  if (view === "store") return summarizeByStore(stays, places);
  if (view === "operator") return summarizeByOperator(stays, places);
  return stays.map((stay) => toStoreDiscountRow(stay, places.get(stay.parking_id)));
}
