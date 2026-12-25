import { NextResponse } from "next/server";
import { listOffStreetCompanies } from "@/lib/releasedPlates/releasedPlateServer";
import { storeFromDb, validateStoreInput } from "@/lib/storeDiscounts/storeDiscountCore.mjs";
import { authorizeStoreDiscounts, fail, listStoreDiscountParkings, listStores, rpcFailure, storageMissing, UUID } from "@/lib/storeDiscounts/storeDiscountServer";

// Descuentos por locatario (SOL-2026-11-12-001).
// GET: estacionamientos con su activación y locatarios (Root: ?companyId=).
// POST: nuevo locatario. Solo el administrador de la empresa.
export const dynamic = "force-dynamic";

export async function GET(request) {
  const auth = await authorizeStoreDiscounts(request, "read");
  if (auth.response) return auth.response;
  try {
    const companies = auth.isRoot ? await listOffStreetCompanies(auth.db) : null;
    if (auth.isRoot && auth.companyId && !companies.some((company) => company.id === auth.companyId)) return fail("Empresa no encontrada.", 404);
    const companyId = auth.companyId || companies?.[0]?.id || null;
    const [parkings, stores] = companyId
      ? await Promise.all([listStoreDiscountParkings(auth.db, companyId), listStores(auth.db, companyId)])
      : [[], []];
    return NextResponse.json({ data: { readOnly: auth.isRoot, companies, companyId, parkings, stores } });
  } catch (error) {
    if (storageMissing(error)) return rpcFailure(error);
    console.error("[store-discounts:GET]", error?.code, error?.message);
    return fail("No fue posible cargar los descuentos por locatario.", 500);
  }
}

export async function POST(request) {
  const auth = await authorizeStoreDiscounts(request, "admin");
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => null);
  if (!UUID.test(String(body?.parkingId || ""))) return fail("Elige el estacionamiento.", 400);
  const input = validateStoreInput(body);
  if (!input.ok) return fail("Revisa los datos del locatario.", 400, { code: "VALIDATION_ERROR", fields: input.errors });
  const { data, error } = await auth.db.rpc("store_discount_save", {
    p_actor_id: auth.actorId, p_company_id: auth.companyId, p_parking_id: body.parkingId, p_store_id: null, p_expected_updated_at: null,
    p_name: input.row.name, p_category: input.row.category, p_discount_percent: input.row.discountPercent, p_expires_on: input.row.expiresOn,
  });
  if (error) return rpcFailure(error, "No fue posible guardar el locatario.");
  return NextResponse.json({ data: storeFromDb(data) }, { status: 201 });
}
