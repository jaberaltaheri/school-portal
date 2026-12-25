import { auth } from "./firebase-config.js";

export const WHATSAPP_WORKER_URL = "https://school-system-api.jaber778172.workers.dev";

export async function dispatchWhatsAppDeliveries(deliveryIds) {
  const ids = [...new Set((deliveryIds || []).map(String).filter(Boolean))];
  if (!ids.length) return { processed: 0, results: [] };
  if (!auth.currentUser) throw new Error("يجب تسجيل الدخول بحساب المدير أولاً.");
  const idToken = await auth.currentUser.getIdToken(true);
  const all = [];
  for (let i = 0; i < ids.length; i += 25) {
    const response = await fetch(`${WHATSAPP_WORKER_URL.replace(/\/$/, "")}/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ deliveryIds: ids.slice(i, i + 25) }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(data.error || `تعذر تشغيل خدمة WhatsApp (${response.status}).`);
    all.push(...(data.results || []));
  }
  return { processed: all.length, results: all };
}

export async function requestWhatsAppOtp(phoneE164) {
  const response = await fetch(`${WHATSAPP_WORKER_URL.replace(/\/$/, "")}/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneE164 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(data.error || `تعذر إرسال رمز التحقق عبر واتساب (${response.status}).`);
  return data;
}

export async function verifyWhatsAppOtp(phoneE164, code) {
  const response = await fetch(`${WHATSAPP_WORKER_URL.replace(/\/$/, "")}/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneE164, code }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(data.error || `تعذر التحقق من رمز واتساب (${response.status}).`);
  return data;
}
