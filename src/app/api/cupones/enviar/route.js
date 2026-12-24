import { NextResponse } from "next/server";
import { isMicrosoftGraphConfigurationError, MicrosoftGraphSendError, sendMicrosoftGraphMail } from "@/lib/microsoftGraphMail";
import { getSupabaseAdminClient } from "@/lib/supabaseServer";
import QRCode from "qrcode";
import { authorizeRemainingRequest, remainingActor } from "@/lib/auth/remainingAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { COUPONS_DISABLED_ERROR, couponsEnabled } from "@/lib/cupones/couponsAvailability.mjs";
import { couponsActiveForCompany } from "@/lib/cupones/couponModuleServer";
import { COUPON_MODULE_INACTIVE_ERROR } from "@/lib/cupones/couponModuleCore.mjs";

export const dynamic = "force-dynamic";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export async function POST(request) {
  if (!couponsEnabled()) return NextResponse.json(COUPONS_DISABLED_ERROR, { status: 403 });
  const authorization = await authorizeRemainingRequest(request, PERMISSIONS.COUPONS_MANAGE);
  if (authorization.response) return authorization.response;
  const actor = remainingActor(authorization.context);
  if (!actor) return NextResponse.json({ ok: false, message: "Debes iniciar sesión." }, { status: 401 });
  try {
    const input = await request.json();
    // Lote completo en un solo correo (SOL-2026-12-18-002): couponIds (hasta 100) o
    // couponId (uno). Sin destinatario se usa el correo de la tienda que recibe el descuento.
    const ids = [...new Set((Array.isArray(input.couponIds) ? input.couponIds : [input.couponId]).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 100);
    if (!ids.length) return NextResponse.json({ ok: false, message: "No hay cupones para enviar." }, { status: 400 });
    let couponQuery = getSupabaseAdminClient().from("coupons").select("*,company:companies!coupons_company_id_fkey(business_name,trade_name),recipient:coupon_merchants!coupons_redeeming_merchant_id_fkey(name,contact_email)").in("id", ids).order("code");
    if (!actor.isPlatformAdmin) {
      if (!actor.companyId) return NextResponse.json({ ok: false, message: "No tienes acceso al cupón." }, { status: 403 });
      couponQuery = couponQuery.eq("company_id", actor.companyId);
    }
    const { data: coupons, error } = await couponQuery;
    if (error || !coupons?.length || coupons.length !== ids.length) return NextResponse.json({ ok: false, message: ids.length > 1 ? "Algunos cupones no existen." : "El cupón no existe." }, { status: 404 });
    const coupon = coupons[0];
    if (coupons.some((item) => item.company_id !== coupon.company_id)) return NextResponse.json({ ok: false, message: "Los cupones deben ser de una misma empresa." }, { status: 400 });
    const destinatario = String(input.destinatario || coupon.recipient?.contact_email || "").trim().toLowerCase();
    if (!validEmail(destinatario)) return NextResponse.json({ ok: false, message: "Ingresa un correo destinatario válido." }, { status: 400 });
    if (!(await couponsActiveForCompany(getSupabaseAdminClient(), coupon.company_id))) return NextResponse.json({ ok: false, message: COUPON_MODULE_INACTIVE_ERROR.error, code: COUPON_MODULE_INACTIVE_ERROR.code }, { status: 403 });
    const companyName = coupon.company?.trade_name || coupon.company?.business_name || "Empresa no identificada";
    const attachments = [];
    const cards = [];
    for (const [index, item] of coupons.entries()) {
      const contentId = coupons.length === 1 ? "coupon-qr" : `coupon-qr-${index + 1}`;
      const qrBase64 = (await QRCode.toBuffer(`PFC-COUPON:${item.qr_token}`, { type: "png", width: 300, margin: 2, errorCorrectionLevel: "M" })).toString("base64");
      attachments.push({ name: `cupon-${item.code}.png`, contentType: "image/png", contentBytes: qrBase64, isInline: true, contentId });
      const benefit = item.benefit_type === "FREE_MINUTES" ? `${Number(item.benefit_value)} minutos gratis` : item.benefit_type === "FIXED_AMOUNT" ? `$${Number(item.benefit_value).toLocaleString("es-CL")} de descuento` : `${Number(item.benefit_value)}% de descuento`;
      const recipientName = item.recipient?.name || "Tienda no identificada";
      cards.push(`<div style="padding:24px;border:1px solid #dbe3f0;border-top:0;text-align:center"><h2 style="margin:0 0 6px">${escapeHtml(item.name)}</h2><p style="margin:4px 0"><b>Generado por:</b> ${escapeHtml(companyName)}</p><p style="margin:4px 0 14px"><b>Para:</b> ${escapeHtml(recipientName)}</p><img src="cid:${contentId}" width="220" height="220" alt="Código QR"><div style="margin:14px 0;font-size:26px;font-weight:bold;letter-spacing:3px">${escapeHtml(item.code)}</div><p style="font-size:20px;font-weight:bold;color:#3150d8;margin:6px 0">${escapeHtml(benefit)}</p><p style="margin:6px 0"><b>Expira:</b> ${escapeHtml(new Date(item.expires_at).toLocaleString("es-CL", { timeZone: "America/Santiago" }))}</p></div>`);
    }
    const intro = coupons.length === 1 ? "Cupón de estacionamiento de un solo uso" : `${coupons.length} cupones de estacionamiento de un solo uso`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#041e42"><div style="background:#3150d8;color:white;padding:24px;border-radius:24px 24px 0 0"><h1 style="margin:0;font-size:28px">ParkFacil</h1><p style="margin:6px 0 0;font-size:15px">${escapeHtml(intro)}</p></div>${cards.join("")}<p style="margin:18px 0;color:#64748b;font-size:13px;text-align:center">Cada QR quedará invalidado inmediatamente después de utilizarse en el POS.</p></div>`;
    const asunto = coupons.length === 1 ? `Cupón ParkFacil: ${coupon.code}` : `Cupones ParkFacil: ${coupons.length} cupones · ${coupon.name}`;
    const result = await sendMicrosoftGraphMail({ para: destinatario, asunto, html, attachments });
    await getSupabaseAdminClient().from("coupons").update({ delivered_at: new Date().toISOString(), delivery_method: "EMAIL" }).in("id", coupons.map((item) => item.id));
    return NextResponse.json({ ok: true, message: coupons.length === 1 ? `Cupón enviado correctamente a ${destinatario}.` : `${coupons.length} cupones enviados correctamente en un solo correo a ${destinatario}.`, sender: result.remitente, ids: coupons.map((item) => item.id) });
  } catch (error) {
    if (isMicrosoftGraphConfigurationError(error)) return NextResponse.json({ ok: false, message: "Office 365 no está configurado." }, { status: 503 });
    if (error instanceof MicrosoftGraphSendError) return NextResponse.json({ ok: false, message: "Microsoft 365 rechazó el envío." }, { status: 502 });
    console.error("[coupons:email]", error?.message || error);
    return NextResponse.json({ ok: false, message: "No fue posible enviar el cupón." }, { status: 500 });
  }
}
