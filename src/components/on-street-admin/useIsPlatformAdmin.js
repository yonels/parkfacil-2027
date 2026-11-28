"use client";
// Solo visibilidad de UI (SOL-2026-11-28-001): los accesos de creación de
// Área/Calle/Tramo On Street son exclusivos de Root (ROOT_ONLY_PREFIXES en
// permissions.mjs). Mientras la sesión no se resuelve se asume «no Root»,
// para no ofrecer un enlace que la ruta rechazaría. La autorización real
// vive en proxy.js/canAccessPath y en las APIs, no aquí.
import { useEffect, useState } from "react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";

export default function useIsPlatformAdmin() {
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  useEffect(() => {
    let active = true;
    authenticatedFetch("/api/auth/session", { cache: "no-store" })
      .then((r) => r.json())
      .then((body) => { if (active) setIsPlatformAdmin(body?.data?.role === "platform_admin"); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return isPlatformAdmin;
}
