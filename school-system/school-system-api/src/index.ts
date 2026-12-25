export interface Env {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_API_KEY: string;
  WHATSAPP_ACCESS_TOKEN: string;
  WHATSAPP_PHONE_NUMBER_ID: string;
  ALLOWED_ORIGINS?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_WABA_ID?: string;
  FIREBASE_SERVICE_ACCOUNT?: string;
}

type Doc = { name?: string; updateTime?: string; fields?: Record<string, any> };
const META_VERSION = "v21.0";
const PERMANENT_META_ERRORS = new Set([131026, 131051, 132000, 132001, 131031, 100]);
const STATUS_ORDER: Record<string, number> = {
  pending: 1,
  processing: 2,
  sent: 3,
  delivered: 4,
  read: 5,
  failed: 5,
};
let cachedSaToken = { token: "", exp: 0 };

function corsHeaders(origin: string | null, env: Env) {
  const allowed = (
    env.ALLOWED_ORIGINS || "https://school-system-web.pages.dev,https://studentsystem-8ef15.web.app"
  )
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  });
  const isPreview = origin && /^https:\/\/[a-z0-9-]+\.school-system-web\.pages\.dev$/i.test(origin);
  if (origin && (allowed.includes(origin) || isPreview))
    headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function decodeValue(v: any): any {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decodeValue);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields || {});
  return null;
}
function decodeFields(fields: Record<string, any> = {}) {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decodeValue(v)]));
}
function encodeValue(v: any): any {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number")
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function pemToBuf(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}
async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqualStr(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function signJwt(payload: Record<string, any>, privateKeyPem: string): Promise<string> {
  const data = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(payload))}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBuf(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data));
  return `${data}.${b64url(new Uint8Array(sig))}`;
}
function getServiceAccount(env: Env): { client_email: string; private_key: string } {
  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new Error("MISSING_SERVICE_ACCOUNT");
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  if (!sa.client_email || !sa.private_key) throw new Error("INVALID_SERVICE_ACCOUNT");
  return sa;
}
async function getGoogleAccessToken(env: Env): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedSaToken.token && cachedSaToken.exp - 120 > now) return cachedSaToken.token;
  const sa = getServiceAccount(env);
  const jwt = await signJwt(
    {
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    },
    sa.private_key,
  );
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("SA_TOKEN_ERROR");
  cachedSaToken = { token: j.access_token, exp: now + Number(j.expires_in || 3600) };
  return j.access_token;
}
async function mintFirebaseCustomToken(uid: string, env: Env): Promise<string> {
  const sa = getServiceAccount(env);
  const now = Math.floor(Date.now() / 1000);
  return signJwt(
    {
      iss: sa.client_email,
      sub: sa.client_email,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat: now,
      exp: now + 3600,
      uid,
    },
    sa.private_key,
  );
}

async function firebaseUid(idToken: string, env: Env): Promise<string | null> {
  const r = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!r.ok) return null;
  const j: any = await r.json().catch(() => ({}));
  return j.users?.[0]?.localId || null;
}

function firestoreBase(env: Env) {
  return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
}
async function getDoc(
  path: string,
  token: string,
  env: Env,
): Promise<{ doc: Doc | null; status: number }> {
  const r = await fetch(`${firestoreBase(env)}/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (r.status === 404) return { doc: null, status: 404 };
  if (!r.ok) return { doc: null, status: r.status };
  return { doc: (await r.json()) as Doc, status: r.status };
}
async function patchDoc(
  path: string,
  token: string,
  env: Env,
  fields: Record<string, any>,
  updateTime?: string,
): Promise<boolean> {
  const url = new URL(`${firestoreBase(env)}/${path}`);
  for (const key of Object.keys(fields)) url.searchParams.append("updateMask.fieldPaths", key);
  if (updateTime) url.searchParams.set("currentDocument.updateTime", updateTime);
  const encoded: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) encoded[k] = encodeValue(v);
  const r = await fetch(url.toString(), {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: encoded }),
  });
  return r.ok;
}
async function createDocIfAbsent(
  col: string,
  docId: string,
  token: string,
  env: Env,
  fields: Record<string, any>,
): Promise<boolean> {
  const encoded: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) encoded[k] = encodeValue(v);
  const r = await fetch(`${firestoreBase(env)}/${col}?documentId=${encodeURIComponent(docId)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: encoded }),
  });
  return r.ok;
}
async function findDeliveriesByWamid(wamid: string, token: string, env: Env): Promise<Doc[]> {
  const r = await fetch(`${firestoreBase(env)}:runQuery`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "notificationDeliveries" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "providerMessageId" },
            op: "EQUAL",
            value: { stringValue: wamid },
          },
        },
        limit: 5,
      },
    }),
  });
  if (!r.ok) return [];
  const arr: any[] = await r.json().catch(() => []);
  return arr.filter((x) => x && x.document).map((x) => x.document as Doc);
}

function cleanParam(val: any, fallback: string, maxLen: number): string {
  const s = String(val ?? "")
    .replace(/[\r\n\t]+/g, " - ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}
function metaPayload(d: Record<string, any>) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: String(d.phone || "").replace(/^\+/, ""),
    type: "template",
    template: {
      name: d.templateName || "school_general_notice_ar",
      language: { code: "ar" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: cleanParam(d.recipientName, "ولي الأمر", 60) },
            { type: "text", text: cleanParam(d.studentName, "الطالب", 60) },
            { type: "text", text: cleanParam(d.notificationTitle, "إشعار مدرسي", 80) },
            {
              type: "text",
              text: cleanParam(d.renderedMessage, "يرجى مراجعة بوابة المدرسة.", 500),
            },
          ],
        },
      ],
    },
  };
}

async function isDryRun(d: Record<string, any>, token: string, env: Env): Promise<boolean> {
  if (d.dryRun === true) return true;
  for (const id of ["general", "whatsappConfig"]) {
    const result = await getDoc(`schoolSettings/${id}`, token, env);
    if (result.doc) {
      const settings = decodeFields(result.doc.fields);
      if (settings.whatsappDryRun === true || settings.dryRunOnly === true) return true;
    }
  }
  return false;
}

async function processOne(id: string, uid: string, token: string, env: Env) {
  const safeId = encodeURIComponent(id);
  const found = await getDoc(`notificationDeliveries/${safeId}`, token, env);
  if (!found.doc) return { id, status: "not_found" };
  const d = decodeFields(found.doc.fields);
  if (d.status !== "pending") return { id, status: "ignored", reason: "not_pending" };
  if (d.createdByUid !== uid) return { id, status: "forbidden" };

  const now = new Date().toISOString();
  const locked = await patchDoc(
    `notificationDeliveries/${safeId}`,
    token,
    env,
    {
      status: "processing",
      processingStartedAt: now,
      updatedAt: now,
    },
    found.doc.updateTime,
  );
  if (!locked) return { id, status: "ignored", reason: "already_claimed" };

  const notifId = String(d.notificationId || "");
  const notification = notifId
    ? await getDoc(`notifications/${encodeURIComponent(notifId)}`, token, env)
    : { doc: null, status: 404 };
  const notificationData = notification.doc ? decodeFields(notification.doc.fields) : null;
  const user = await getDoc(`users/${encodeURIComponent(uid)}`, token, env);
  const userData = user.doc ? decodeFields(user.doc.fields) : null;
  if (
    !userData ||
    String(userData.role || "").toLowerCase() !== "admin" ||
    !notificationData ||
    notificationData.createdByUid !== uid
  ) {
    await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
      status: "failed",
      errorCode: "UNAUTHORIZED_NOT_ADMIN",
      errorMessage: "تم رفض الإرسال: تعذر التحقق من صلاحية المدير أو ملكية الإشعار.",
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "failed", reason: "not_admin" };
  }
  if (await isDryRun(d, token, env)) {
    await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
      status: "sent",
      dryRun: true,
      providerMessageId: `wamid.DRYRUN_WORKER_${Date.now()}`,
      sentAt: new Date().toISOString(),
      errorMessage: "وضع الاختبار مفعل؛ لم يتم إرسال رسالة خارجية.",
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "dry_run" };
  }
  if (!/^\+[1-9]\d{7,14}$/.test(String(d.phone || ""))) {
    await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
      status: "skipped",
      errorCode: "INVALID_E164_PHONE",
      errorMessage: "رقم الهاتف غير صالح وفق تنسيق E.164",
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "skipped", reason: "invalid_phone" };
  }
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
      status: "failed",
      errorCode: "MISSING_META_SECRETS",
      errorMessage: "لم يتم إعداد أسرار Meta على Cloudflare Worker.",
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "failed", reason: "missing_meta_secrets" };
  }
  try {
    let r = await fetch(
      `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(metaPayload(d)),
      },
    );
    let body: any = await r.json().catch(() => ({}));
    if (!r.ok && Number(body.error?.code) === 132001) {
      const txt = String(
        d.renderedMessage || `${d.notificationTitle || "إشعار مدرسي"} - ${d.studentName || ""}`,
      ).trim();
      r = await fetch(
        `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: String(d.phone || "").replace(/^\+/, ""),
            type: "text",
            text: { preview_url: false, body: txt },
          }),
        },
      );
      body = await r.json().catch(() => ({}));
    }
    if (!r.ok) {
      const code = Number(body.error?.code || r.status);
      const permanent = PERMANENT_META_ERRORS.has(code);
      await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
        status: permanent ? "skipped" : "failed",
        errorCode: String(code),
        errorMessage: body.error?.message || `خطأ من Meta (${r.status})`,
        updatedAt: new Date().toISOString(),
      });
      return {
        id,
        status: permanent ? "skipped" : "failed",
        errorCode: code,
        errorMessage: body.error?.message || "",
      };
    }
    const wamid = body.messages?.[0]?.id || "";
    await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
      status: "sent",
      providerMessageId: wamid,
      errorCode: "",
      errorMessage: "",
      sentAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "sent", providerMessageId: wamid };
  } catch {
    await patchDoc(`notificationDeliveries/${safeId}`, token, env, {
      status: "failed",
      errorCode: "NETWORK_TIMEOUT",
      errorMessage: "تعذر الاتصال بخدمة Meta مؤقتًا.",
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "failed", reason: "network_error" };
  }
}

async function handleWebhookStatus(st: any, saToken: string, env: Env) {
  const wamid = String(st?.id || "");
  const newStatus = String(st?.status || "");
  const ts = String(st?.timestamp || Date.now());
  if (!wamid || !["sent", "delivered", "read", "failed"].includes(newStatus)) return;
  const eventId = await sha256Hex(`${wamid}|${newStatus}|${ts}`);
  const err0 = Array.isArray(st?.errors) && st.errors[0] ? st.errors[0] : null;
  const inserted = await createDocIfAbsent("webhookEvents", eventId, saToken, env, {
    wamid,
    status: newStatus,
    timestamp: ts,
    receivedAt: new Date().toISOString(),
    errorCode: err0 ? String(err0.code || "") : "",
    errorMessage: err0 ? String(err0.title || err0.message || err0.error_data?.details || "") : "",
  });
  if (!inserted) return;
  const docs = await findDeliveriesByWamid(wamid, saToken, env);
  for (const doc of docs) {
    const docId =
      String(doc.name || "")
        .split("/")
        .pop() || "";
    if (!docId) continue;
    const cur = decodeFields(doc.fields);
    const curRank = STATUS_ORDER[String(cur.status || "pending")] || 0;
    const nextRank = STATUS_ORDER[newStatus] || 0;
    if (nextRank <= curRank && !(newStatus === "failed" && curRank < 4)) continue;
    const nowIso = new Date().toISOString();
    const upd: Record<string, any> = { status: newStatus, updatedAt: nowIso };
    if (newStatus === "delivered") upd.deliveredAt = nowIso;
    if (newStatus === "read") upd.readAt = nowIso;
    if (newStatus === "failed" && Array.isArray(st.errors) && st.errors[0]) {
      upd.errorCode = String(st.errors[0].code || "WEBHOOK_FAILED");
      upd.errorMessage = st.errors[0].title || st.errors[0].message || "فشل تسليم الرسالة";
    }
    await patchDoc(`notificationDeliveries/${encodeURIComponent(docId)}`, saToken, env, upd);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json(
        {
          ok: true,
          service: "school-system-whatsapp-worker",
          hasServiceAccount: Boolean(env.FIREBASE_SERVICE_ACCOUNT),
        },
        { headers: cors },
      );
    }

    if (url.pathname === "/webhook" && request.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const vtok = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge") || "";
      if (
        mode === "subscribe" &&
        env.WHATSAPP_VERIFY_TOKEN &&
        vtok === env.WHATSAPP_VERIFY_TOKEN.trim()
      ) {
        return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
      }
      return new Response("Forbidden", { status: 403 });
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      const raw = await request.text();
      if (env.WHATSAPP_APP_SECRET) {
        const sig = request.headers.get("X-Hub-Signature-256") || "";
        if (!sig.startsWith("sha256=")) return new Response("Invalid signature", { status: 401 });
        const key = await crypto.subtle.importKey(
          "raw",
          new TextEncoder().encode(env.WHATSAPP_APP_SECRET),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
        const expected =
          "sha256=" + [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
        if (!timingSafeEqualStr(sig, expected))
          return new Response("Invalid signature", { status: 401 });
      }
      try {
        const payload: any = JSON.parse(raw);
        const saToken = env.FIREBASE_SERVICE_ACCOUNT ? await getGoogleAccessToken(env) : "";
        for (const entry of payload.entry || []) {
          for (const ch of entry.changes || []) {
            for (const st of ch.value?.statuses || []) {
              console.log(
                "WA_STATUS",
                JSON.stringify({
                  id: st.id,
                  status: st.status,
                  to: st.recipient_id,
                  errors: st.errors || [],
                }),
              );
              if (saToken) await handleWebhookStatus(st, saToken, env);
            }
          }
        }
      } catch (e) {
        console.error("WEBHOOK_ERR", String(e));
      }
      return Response.json({ received: true }, { status: 200 });
    }

    if (url.pathname.startsWith("/meta-")) {
      const k = (request.headers.get("X-Diag-Token") || "").trim();
      const exp = (env.WHATSAPP_VERIFY_TOKEN || "").trim();
      if (!exp || !timingSafeEqualStr(k, exp))
        return Response.json({ error: "Unauthorized" }, { status: 401, headers: cors });
      const h = {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      };
      const g = async (p: string) => {
        const r = await fetch(`https://graph.facebook.com/${META_VERSION}/${p}`, { headers: h });
        return { status: r.status, data: await r.json().catch(() => ({})) };
      };

      if (url.pathname === "/meta-diagnose" && request.method === "GET") {
        const phone = await g(
          `${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status,platform_type,status`,
        );
        const wabaIds = env.WHATSAPP_WABA_ID ? [env.WHATSAPP_WABA_ID.trim()] : [];
        const wabas: any[] = [];
        for (const wid of wabaIds) {
          const tpls = await g(
            `${wid}/message_templates?fields=name,status,language,category,rejected_reason&limit=50`,
          );
          const subs = await g(`${wid}/subscribed_apps`);
          wabas.push({ wabaId: wid, templates: tpls, subscribedApps: subs });
        }
        return Response.json(
          {
            ok: true,
            hasServiceAccount: Boolean(env.FIREBASE_SERVICE_ACCOUNT),
            phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
            phone,
            wabas,
          },
          { headers: cors },
        );
      }

      if (url.pathname === "/meta-create-templates" && request.method === "POST") {
        if (!env.WHATSAPP_WABA_ID)
          return Response.json(
            { error: "Missing WHATSAPP_WABA_ID" },
            { status: 400, headers: cors },
          );
        const defs = [
          {
            name: "school_login_otp_ar",
            language: "ar",
            category: "AUTHENTICATION",
            components: [
              { type: "BODY", add_security_recommendation: true },
              { type: "FOOTER", code_expiration_minutes: 5 },
              { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE" }] },
            ],
          },
          {
            name: "school_absence_alert_ar",
            language: "ar",
            category: "UTILITY",
            components: [
              {
                type: "BODY",
                text: "مرحبًا {{1}}، نود إشعاركم بتسجيل غياب الطالب ({{2}}) بخصوص: {{3}}. التفاصيل: {{4}} — إدارة المدرسة.",
                example: {
                  body_text: [
                    [
                      "ولي الأمر أحمد",
                      "محمد أحمد",
                      "إشعار غياب",
                      "تم تسجيل غياب الطالب اليوم يرجى المتابعة.",
                    ],
                  ],
                },
              },
            ],
          },
          {
            name: "school_late_alert_ar",
            language: "ar",
            category: "UTILITY",
            components: [
              {
                type: "BODY",
                text: "مرحبًا {{1}}، نود إشعاركم بتسجيل تأخر صباحي للطالب ({{2}}) بخصوص: {{3}}. التفاصيل: {{4}} — إدارة المدرسة.",
                example: {
                  body_text: [
                    ["ولي الأمر أحمد", "محمد أحمد", "إشعار تأخر", "يرجى الحرص على الحضور المبكر."],
                  ],
                },
              },
            ],
          },
          {
            name: "school_grade_published_ar",
            language: "ar",
            category: "UTILITY",
            components: [
              {
                type: "BODY",
                text: "مرحبًا {{1}}، تم نشر درجات جديدة للطالب ({{2}}) بعنوان: {{3}}. التفاصيل: {{4}} — بوابة المدرسة.",
                example: {
                  body_text: [
                    [
                      "ولي الأمر أحمد",
                      "محمد أحمد",
                      "تحديث الدرجات",
                      "يمكنكم استعراض كشف الدرجات عبر البوابة الإلكترونية.",
                    ],
                  ],
                },
              },
            ],
          },
          {
            name: "school_exam_schedule_ar",
            language: "ar",
            category: "UTILITY",
            components: [
              {
                type: "BODY",
                text: "تذكير أكاديمي إلى {{1}} بخصوص الطالب ({{2}}) بعنوان: {{3}}. التفاصيل: {{4}} — إدارة المدرسة.",
                example: {
                  body_text: [
                    [
                      "ولي الأمر أحمد",
                      "محمد أحمد",
                      "موعد اختبار",
                      "اختبار الرياضيات يوم الأحد الساعة الثامنة صباحًا.",
                    ],
                  ],
                },
              },
            ],
          },
          {
            name: "school_otp_code_ar",
            language: "ar",
            category: "UTILITY",
            components: [
              {
                type: "BODY",
                text: "رمز التحقق لتسجيل الدخول إلى بوابة المدرسة هو: {{1}} (صالح لمدة 5 دقائق). لا تشارك هذا الرمز مع أي شخص.",
                example: { body_text: [["482915"]] },
              },
            ],
          },
          {
            name: "school_announcement_ar",
            language: "ar",
            category: "UTILITY",
            components: [
              {
                type: "BODY",
                text: "إعلان رسمي إلى {{1}} (الطالب: {{2}}) بعنوان: {{3}}. التفاصيل: {{4}} — إدارة المدرسة.",
                example: {
                  body_text: [
                    [
                      "ولي الأمر أحمد",
                      "محمد أحمد",
                      "تعميم مدرسي",
                      "اجتماع أولياء الأمور يوم الخميس القادم.",
                    ],
                  ],
                },
              },
            ],
          },
        ];
        const created: any[] = [];
        for (const tpl of defs) {
          const r = await fetch(
            `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_WABA_ID)}/message_templates`,
            {
              method: "POST",
              headers: h,
              body: JSON.stringify(tpl),
            },
          );
          created.push({
            name: tpl.name,
            status: r.status,
            data: await r.json().catch(() => ({})),
          });
        }
        return Response.json({ ok: true, created }, { headers: cors });
      }

      if (url.pathname === "/meta-subscribe" && request.method === "POST") {
        if (!env.WHATSAPP_WABA_ID)
          return Response.json({ error: "Missing WABA" }, { status: 400, headers: cors });
        const subR = await fetch(
          `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_WABA_ID)}/subscribed_apps`,
          { method: "POST", headers: h },
        );
        const subData = await subR.json().catch(() => ({}));
        const b: any = await request.json().catch(() => ({}));
        let phoneIndex: any = null;
        if (b.phoneE164 && env.FIREBASE_SERVICE_ACCOUNT) {
          const saTok = await getGoogleAccessToken(env);
          const idx = await getDoc(
            `phoneIndex/${encodeURIComponent(String(b.phoneE164))}`,
            saTok,
            env,
          );
          phoneIndex = idx.doc
            ? decodeFields(idx.doc.fields)
            : { found: false, status: idx.status };
        }
        return Response.json(
          { subscribeStatus: subR.status, subscribeData: subData, phoneIndex },
          { headers: cors },
        );
      }
      if (url.pathname === "/meta-events" && request.method === "GET") {
        if (!env.FIREBASE_SERVICE_ACCOUNT)
          return Response.json({ error: "No SA" }, { status: 400, headers: cors });
        const saTok = await getGoogleAccessToken(env);
        const r = await fetch(`${firestoreBase(env)}/webhookEvents?pageSize=20`, {
          headers: { Authorization: `Bearer ${saTok}` },
        });
        const j: any = await r.json().catch(() => ({}));
        const events = (j.documents || [])
          .map((doc: any) => decodeFields(doc.fields))
          .sort((a: any, b: any) =>
            String(b.receivedAt || "").localeCompare(String(a.receivedAt || "")),
          );
        return Response.json(
          { ok: true, count: events.length, events: events.slice(0, 10) },
          { headers: cors },
        );
      }
      if (url.pathname === "/meta-test" && request.method === "POST") {
        const b: any = await request.json().catch(() => ({}));
        const to = String(b.to || "").replace(/[^\d]/g, "");
        const tplName = String(b.template || "school_general_notice_ar");
        const lang = tplName === "hello_world" ? "en_US" : "ar";
        const templateObj: any =
          tplName === "hello_world"
            ? { name: "hello_world", language: { code: lang } }
            : {
                name: tplName,
                language: { code: lang },
                components: [
                  {
                    type: "body",
                    parameters: [
                      { type: "text", text: "ولي الأمر" },
                      { type: "text", text: "تجربة النظام" },
                      { type: "text", text: "اختبار إشعار فعلي" },
                      { type: "text", text: "تم ربط نظام إدارة المدرسة بخدمة واتساب بنجاح." },
                    ],
                  },
                ],
              };
        const r = await fetch(
          `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
          {
            method: "POST",
            headers: h,
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to,
              type: "template",
              template: templateObj,
            }),
          },
        );
        return Response.json(
          { status: r.status, data: await r.json().catch(() => ({})) },
          { headers: cors },
        );
      }
    }

    if (origin && !cors.has("Access-Control-Allow-Origin")) {
      return Response.json({ error: "Origin not allowed" }, { status: 403, headers: cors });
    }

    if (url.pathname === "/otp/request" && request.method === "POST") {
      try {
        const body: any = await request.json().catch(() => ({}));
        const phoneE164 = String(body.phoneE164 || "").trim();
        if (!/^\+[1-9]\d{7,14}$/.test(phoneE164)) {
          return Response.json(
            { error: "رقم الهاتف غير صالح. استخدم الصيغة الدولية الصحيحة." },
            { status: 400, headers: cors },
          );
        }
        const saToken = await getGoogleAccessToken(env);
        const idx = await getDoc(`phoneIndex/${encodeURIComponent(phoneE164)}`, saToken, env);
        const idxData = idx.doc ? decodeFields(idx.doc.fields) : null;
        if (!idxData || !idxData.uid) {
          return Response.json(
            {
              error:
                "هذا الرقم غير مرتبط بأي حساب مفعل في النظام. سجل الدخول بالبريد الإلكتروني أولاً واربط رقم هاتفك.",
            },
            { status: 404, headers: cors },
          );
        }
        const phoneHash = await sha256Hex(phoneE164);
        const sess = await getDoc(`otpSessions/${phoneHash}`, saToken, env);
        const s = sess.doc ? decodeFields(sess.doc.fields) : null;
        const now = Date.now();
        if (s && Number(s.lockedUntil || 0) > now) {
          const wait = Math.ceil((Number(s.lockedUntil) - now) / 1000);
          return Response.json(
            { error: `تم تعليق المحاولات مؤقتًا لحماية الحساب. حاول بعد ${wait} ثانية.` },
            { status: 429, headers: cors },
          );
        }
        if (s && now - Number(s.lastSentAt || 0) < 60000) {
          const wait = Math.ceil((60000 - (now - Number(s.lastSentAt))) / 1000);
          return Response.json(
            { error: `يرجى الانتظار ${wait} ثانية قبل طلب رمز جديد.` },
            { status: 429, headers: cors },
          );
        }
        const windowStart =
          s && now - Number(s.windowStart || 0) < 15 * 60000 ? Number(s.windowStart) : now;
        const sendCount =
          s && now - Number(s.windowStart || 0) < 15 * 60000 ? Number(s.sendCount || 0) : 0;
        if (sendCount >= 5) {
          await patchDoc(`otpSessions/${phoneHash}`, saToken, env, {
            lockedUntil: now + 5 * 60000,
          });
          return Response.json(
            { error: "تجاوزت الحد المسموح لطلب الرموز. حاول بعد 5 دقائق." },
            { status: 429, headers: cors },
          );
        }

        const rand = new Uint32Array(2);
        crypto.getRandomValues(rand);
        const code = String(100000 + (rand[0] % 900000));
        const salt = rand[1].toString(16) + now.toString(16);
        const codeHash = await sha256Hex(`${salt}:${code}`);

        const sendOtpTpl = async (tpl: any) => {
          const res = await fetch(
            `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: phoneE164.replace(/^\+/, ""),
                type: "template",
                template: tpl,
              }),
            },
          );
          return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
        };
        let otpTry = await sendOtpTpl({
          name: "school_login_otp_ar",
          language: { code: "ar" },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            {
              type: "button",
              sub_type: "url",
              index: "0",
              parameters: [{ type: "text", text: code }],
            },
          ],
        });
        if (!otpTry.ok) {
          const txtRes = await fetch(
            `https://graph.facebook.com/${META_VERSION}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: phoneE164.replace(/^\+/, ""),
                type: "text",
                text: {
                  preview_url: false,
                  body: `رمز التحقق لتسجيل الدخول إلى بوابة المدرسة: ${code}\nصالح لمدة 5 دقائق. لا تشاركه مع أي شخص.`,
                },
              }),
            },
          );
          otpTry = {
            ok: txtRes.ok,
            status: txtRes.status,
            data: await txtRes.json().catch(() => ({})),
          };
        }
        const r = { ok: otpTry.ok, status: otpTry.status };
        const metaRes: any = otpTry.data;
        if (!r.ok) {
          return Response.json(
            {
              error: `تعذر إرسال رمز التحقق عبر واتساب (رمز Meta: ${metaRes.error?.code || r.status}). تأكد من اعتماد قالب المصادقة.`,
            },
            { status: 502, headers: cors },
          );
        }
        await patchDoc(`otpSessions/${phoneHash}`, saToken, env, {
          uid: String(idxData.uid),
          phoneE164,
          salt,
          codeHash,
          expiresAt: now + 5 * 60000,
          wrongAttempts: 0,
          lastSentAt: now,
          windowStart,
          sendCount: sendCount + 1,
          lockedUntil: 0,
          updatedAt: new Date(now).toISOString(),
        });
        return Response.json(
          { ok: true, e164: phoneE164, expiresInSec: 300, cooldownSec: 60 },
          { headers: cors },
        );
      } catch (e) {
        return Response.json(
          { error: "تعذر معالجة طلب رمز التحقق حاليًا." },
          { status: 500, headers: cors },
        );
      }
    }

    if (url.pathname === "/otp/verify" && request.method === "POST") {
      try {
        const body: any = await request.json().catch(() => ({}));
        const phoneE164 = String(body.phoneE164 || "").trim();
        const code = String(body.code || "")
          .replace(/\s+/g, "")
          .trim();
        if (!/^\+[1-9]\d{7,14}$/.test(phoneE164) || !/^\d{6}$/.test(code)) {
          return Response.json(
            { error: "أدخل رقم هاتف صالح ورمز تحقق مكون من 6 أرقام." },
            { status: 400, headers: cors },
          );
        }
        const saToken = await getGoogleAccessToken(env);
        const phoneHash = await sha256Hex(phoneE164);
        const sess = await getDoc(`otpSessions/${phoneHash}`, saToken, env);
        const s = sess.doc ? decodeFields(sess.doc.fields) : null;
        const now = Date.now();
        if (!s || !s.codeHash || !s.uid) {
          return Response.json(
            { error: "لا يوجد رمز تحقق نشط. اطلب رمزًا جديدًا عبر واتساب." },
            { status: 400, headers: cors },
          );
        }
        if (Number(s.lockedUntil || 0) > now) {
          const wait = Math.ceil((Number(s.lockedUntil) - now) / 1000);
          return Response.json(
            { error: `تم قفل التحقق مؤقتًا. حاول بعد ${wait} ثانية.` },
            { status: 429, headers: cors },
          );
        }
        if (now > Number(s.expiresAt || 0)) {
          await patchDoc(`otpSessions/${phoneHash}`, saToken, env, { codeHash: "", expiresAt: 0 });
          return Response.json(
            { error: "انتهت صلاحية رمز التحقق. اطلب رمزًا جديدًا." },
            { status: 400, headers: cors },
          );
        }
        const expectedHash = await sha256Hex(`${s.salt}:${code}`);
        if (!timingSafeEqualStr(expectedHash, String(s.codeHash))) {
          const wrong = Number(s.wrongAttempts || 0) + 1;
          const lock = wrong >= 5 ? now + 5 * 60000 : 0;
          await patchDoc(`otpSessions/${phoneHash}`, saToken, env, {
            wrongAttempts: wrong,
            lockedUntil: lock,
            ...(lock ? { codeHash: "", expiresAt: 0 } : {}),
          });
          return Response.json(
            {
              error: lock
                ? "تم تجاوز المحاولات الخاطئة. تم قفل التحقق 5 دقائق."
                : `رمز التحقق غير صحيح. المحاولات المتبقية: ${5 - wrong}`,
            },
            { status: 401, headers: cors },
          );
        }
        await patchDoc(`otpSessions/${phoneHash}`, saToken, env, {
          codeHash: "",
          salt: "",
          expiresAt: 0,
          wrongAttempts: 0,
          verifiedAt: new Date(now).toISOString(),
        });
        const customToken = await mintFirebaseCustomToken(String(s.uid), env);
        return Response.json({ ok: true, customToken, phoneE164 }, { headers: cors });
      } catch {
        return Response.json(
          { error: "تعذر التحقق من الرمز حاليًا." },
          { status: 500, headers: cors },
        );
      }
    }

    if (url.pathname !== "/send" || request.method !== "POST") {
      return Response.json({ error: "Not found" }, { status: 404, headers: cors });
    }
    const authHeader = request.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token)
      return Response.json({ error: "يلزم تسجيل الدخول أولاً." }, { status: 401, headers: cors });
    const uid = await firebaseUid(token, env);
    if (!uid)
      return Response.json(
        { error: "انتهت جلسة الدخول أو أن رمز Firebase غير صالح." },
        { status: 401, headers: cors },
      );
    let body: any;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "طلب غير صالح." }, { status: 400, headers: cors });
    }
    const ids: string[] = Array.isArray(body.deliveryIds)
      ? [
          ...new Set<string>(
            body.deliveryIds
              .map((x: any) => String(x))
              .filter((x: string) => /^[A-Za-z0-9_-]{1,180}$/.test(x)),
          ),
        ]
      : [];
    if (!ids.length || ids.length > 25)
      return Response.json(
        { error: "أرسل من 1 إلى 25 معرّف إرسال في الطلب الواحد." },
        { status: 400, headers: cors },
      );
    const user = await getDoc(`users/${encodeURIComponent(uid)}`, token, env);
    if (!user.doc || String(decodeFields(user.doc.fields).role || "").toLowerCase() !== "admin") {
      return Response.json(
        { error: "هذه العملية متاحة لمدير النظام فقط." },
        { status: 403, headers: cors },
      );
    }
    const results = [];
    for (const id of ids) results.push(await processOne(id, uid, token, env));
    return Response.json({ ok: true, processed: results.length, results }, { headers: cors });
  },
};
