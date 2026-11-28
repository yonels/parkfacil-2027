import OnStreetAreaCreate from "@/components/on-street-admin/OnStreetAreaCreate";

// Nueva área 100% On Street (SOL-2026-11-28-001): Root y administrador de
// empresa con On Street. Antes redirigía a /estacionamientos/.../sectores/
// nuevo (Off Street), que en el Portal Cliente exige el producto OFF_STREET.
// ?parkingId=... (desde la pestaña Estructura de un Proyecto o el listado de
// Áreas filtrado) preselecciona el estacionamiento.
export const metadata = { title: "Nueva área On Street | ParkFacil" };

export default async function Page({ searchParams }) {
  const params = await searchParams;
  const initialParkingId = typeof params?.parkingId === "string" ? params.parkingId : "";
  return <OnStreetAreaCreate initialParkingId={initialParkingId} />;
}
