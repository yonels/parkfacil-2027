"use client";
// Borrador del asistente «Nueva empresa» en este navegador (SOL-2026-10-29-014).
import { restoreWizardDraft } from "@/lib/companySetup/companySetupWizardCore.mjs";

const DRAFT_KEY = "pf-configurar-empresa-borrador-v1";

export function readDraft() {
  try { return restoreWizardDraft(JSON.parse(window.localStorage.getItem(DRAFT_KEY) || "null")); } catch { return null; }
}
export function writeDraft(draft) {
  try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* el borrador solo vive en memoria */ }
}
export function clearDraft() {
  try { window.localStorage.removeItem(DRAFT_KEY); } catch { /* sin almacenamiento disponible */ }
}
