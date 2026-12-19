import { redirect } from "next/navigation";

// SOL-2026-12-18-002: «Crear cupones» salió del menú porque era la misma pantalla que
// «Cupones». La dirección se mantiene para enlaces guardados: abre «Cupones» con el
// formulario de generación listo.
export default function CrearCuponesPage() {
  redirect("/cupones?generar=1");
}
