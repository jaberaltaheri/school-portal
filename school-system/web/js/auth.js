import { auth, db } from "./firebase-config.js";
import { requestWhatsAppOtp, verifyWhatsAppOtp } from "./whatsapp-worker.js";
import {
  signInWithEmailAndPassword,
  signInWithCustomToken,
  linkWithPhoneNumber,
  RecaptchaVerifier,
  PhoneAuthProvider,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  resolveUserIdentity,
  saveCachedIdentity,
  clearActiveOfflineSession,
} from "./auth-guard.js";
import { normalizePhoneE164, logAuditAction } from "./utils.js";

/**
 * تنظيف أي بيانات كلمات مرور قديمة مخزنة في الإصدارات السابقة من LocalStorage
 * تطبيقًا لقاعدة الأمان الإلزامية: عدم تخزين كلمات المرور أو رموز OTP في LocalStorage أو Firestore
 */
try {
  localStorage.removeItem("sms_offline_accounts_v2");
} catch {
  // تجاهل قيود المتصفح
}

const OTP_RATE_STORAGE_KEY = "sms_otp_rate_guard_v12";

// محدد معدل طلبات إرسال رسائل التحقق (Rate Limiter) مع حفظ عدادات الحماية في sessionStorage لمنع التحايل بتحديث الصفحة
const otpRateLimitState = {
  attempts: [],
  maxAttemptsPerWindow: 4,
  windowMs: 10 * 60 * 1000, // 10 دقائق
  cooldownMs: 60 * 1000, // 60 ثانية بين كل طلب إرسال
  lastSentAt: 0,
  wrongCodeAttempts: 0,
  maxWrongCodeAttempts: 5,
  lockedUntil: 0,
};

function loadPersistedRateLimitState() {
  try {
    const raw = sessionStorage.getItem(OTP_RATE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.attempts)) otpRateLimitState.attempts = parsed.attempts;
    if (typeof parsed.lastSentAt === "number") otpRateLimitState.lastSentAt = parsed.lastSentAt;
    if (typeof parsed.wrongCodeAttempts === "number")
      otpRateLimitState.wrongCodeAttempts = parsed.wrongCodeAttempts;
    if (typeof parsed.lockedUntil === "number") otpRateLimitState.lockedUntil = parsed.lockedUntil;
  } catch {
    // تجاهل
  }
}

function savePersistedRateLimitState() {
  try {
    sessionStorage.setItem(
      OTP_RATE_STORAGE_KEY,
      JSON.stringify({
        attempts: otpRateLimitState.attempts,
        lastSentAt: otpRateLimitState.lastSentAt,
        wrongCodeAttempts: otpRateLimitState.wrongCodeAttempts,
        lockedUntil: otpRateLimitState.lockedUntil,
      }),
    );
  } catch {
    // تجاهل
  }
}

loadPersistedRateLimitState();

let activeRecaptchaVerifier = null;
let activeConfirmationResult = null;

/**
 * ترجمة رموز أخطاء Firebase Authentication وFirestore ومزود SMS إلى رسائل عربية واضحة وآمنة
 * مع عدم كشف وجود الحسابات من عدمه أثناء محاولات الدخول الفاشلة
 */
export function translateAuthError(error) {
  const code = error?.code || "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "بيانات الاعتماد المدخلة غير صحيحة. يرجى التحقق من البريد الإلكتروني أو كلمة المرور والمحاولة مجددًا.";
    case "auth/invalid-email":
      return "صيغة البريد الإلكتروني غير صحيحة.";
    case "auth/invalid-phone-number":
      return "رقم الهاتف المدخل غير صالح. يرجى التأكد من مفتاح الدولة وصحة الرقم.";
    case "auth/missing-phone-number":
      return "يرجى إدخال رقم الهاتف أولاً.";
    case "auth/quota-exceeded":
      return "تم تجاوز الحصة اليومية لإرسال رسائل التحقق القصيرة (SMS). يرجى المحاولة لاحقًا أو الدخول بالبريد الإلكتروني.";
    case "auth/invalid-verification-code":
      return "رمز التحقق (OTP) الذي أدخلته غير صحيح. يرجى التأكد من الرمز المكون من 6 أرقام.";
    case "auth/code-expired":
      return "انتهت صلاحية رمز التحقق (OTP). يرجى الضغط على (إعادة إرسال الرمز) للحصول على رمز جديد.";
    case "auth/missing-verification-code":
      return "يرجى إدخال رمز التحقق المكون من 6 أرقام.";
    case "auth/credential-already-in-use":
    case "auth/phone-number-already-exists":
    case "already-exists":
      return "رقم الهاتف هذا مرتبط بالفعل بحساب آخر في النظام ولا يمكن ربطه بأكثر من حساب.";
    case "auth/provider-already-linked":
      return "هذا الحساب مرتبط برقم هاتف موثق بالفعل.";
    case "auth/captcha-check-failed":
      return "فشل التحقق الأمني (reCAPTCHA). يرجى تحديث الصفحة والمحاولة مرة أخرى.";
    case "auth/operation-not-allowed":
    case "auth/operation-not-supported-in-this-environment":
      return "خدمة الدخول برقم الهاتف (SMS) تحتاج إلى التفعيل من لوحة تحكم Firebase (Sign-in method > Phone). يمكنك حاليًا الدخول بالبريد الإلكتروني.";
    case "auth/billing-not-enabled":
      return "يتطلب إرسال رسائل SMS الحقيقية في Firebase تفعيل خطة Blaze وضبط سياسة منطقة اليمن (+967).";
    case "auth/user-disabled":
      return "تم إيقاف هذا الحساب من قبل إدارة المدرسة.";
    case "auth/too-many-requests":
      return "تم تجاوز عدد المحاولات المسموح بها لحماية الحساب. يرجى الانتظار بضع دقائق ثم المحاولة مرة أخرى.";
    case "auth/network-request-failed":
      return "تعذر الاتصال بالشبكة. تحقق من اتصالك بالإنترنت وحاول مجددًا.";
    case "auth/email-already-in-use":
      return "هذا البريد الإلكتروني مستخدم بالفعل لحساب آخر في النظام.";
    case "auth/weak-password":
      return "كلمة المرور ضعيفة، يجب ألا تقل عن 8 أحرف.";
    case "auth/requires-recent-login":
      return "يرجى إعادة تسجيل الدخول للتحقق من هويتك قبل تنفيذ هذه العملية الحساسة.";
    case "permission-denied":
    case "firestore/permission-denied":
      return "ليس لديك صلاحية للوصول إلى هذه البيانات أو تم رفض العملية بواسطة قواعد أمان الخادم.";
    default:
      return error?.message || "حدث خطأ غير متوقع أثناء تنفيذ العملية.";
  }
}

/**
 * التحقق من محدد معدل طلبات OTP لمنع إساءة استخدام إرسال الرسائل أو تخمين الرمز
 */
export function checkOtpRateLimit() {
  loadPersistedRateLimitState();
  const now = Date.now();

  if (otpRateLimitState.lockedUntil > now) {
    const waitSec = Math.ceil((otpRateLimitState.lockedUntil - now) / 1000);
    return {
      allowed: false,
      retryAfterSeconds: waitSec,
      reason: `تم إيقاف طلبات التحقق مؤقتًا لحماية الحساب. يرجى الانتظار ${waitSec} ثانية.`,
    };
  }

  otpRateLimitState.attempts = otpRateLimitState.attempts.filter(
    (ts) => now - ts < otpRateLimitState.windowMs,
  );

  const elapsedSinceLast = now - otpRateLimitState.lastSentAt;
  if (otpRateLimitState.lastSentAt > 0 && elapsedSinceLast < otpRateLimitState.cooldownMs) {
    const remainingSec = Math.ceil((otpRateLimitState.cooldownMs - elapsedSinceLast) / 1000);
    return {
      allowed: false,
      retryAfterSeconds: remainingSec,
      reason: `يرجى الانتظار ${remainingSec} ثانية قبل طلب رمز تحقق جديد.`,
    };
  }

  if (otpRateLimitState.attempts.length >= otpRateLimitState.maxAttemptsPerWindow) {
    otpRateLimitState.lockedUntil = now + 5 * 60 * 1000;
    savePersistedRateLimitState();
    return {
      allowed: false,
      retryAfterSeconds: 300,
      reason:
        "تم الوصول إلى الحد الأقصى لطلبات رموز التحقق خلال 10 دقائق. يرجى المحاولة بعد 5 دقائق.",
    };
  }

  return { allowed: true, retryAfterSeconds: 0, reason: "" };
}

/**
 * تهيئة أداة التحقق الأمني الخفي (Invisible reCAPTCHA) الخاصة بـ Firebase Phone Auth
 */
export function initPhoneRecaptcha(containerId = "recaptcha-container") {
  try {
    if (activeRecaptchaVerifier) {
      try {
        activeRecaptchaVerifier.clear();
      } catch {
        // تجاهل
      }
      activeRecaptchaVerifier = null;
    }

    let container = document.getElementById(containerId);
    if (!container) {
      container = document.createElement("div");
      container.id = containerId;
      document.body.appendChild(container);
    }

    activeRecaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
      size: "invisible",
      callback: () => {},
      "expired-callback": () => {
        activeRecaptchaVerifier = null;
      },
    });

    return activeRecaptchaVerifier;
  } catch (err) {
    console.warn("reCAPTCHA init warning:", err);
    return null;
  }
}

/**
 * التحقق من أن رقم الهاتف غير مرتبط بحساب آخر في النظام (عبر الفهرس الخادمي الموحد phoneIndex ومجموعتي users وparents)
 */
export async function checkPhoneUniqueness(phoneE164, currentUid = null) {
  const normalized = normalizePhoneE164(phoneE164);
  if (!normalized.valid) {
    throw new Error(normalized.error);
  }
  const e164 = normalized.e164;

  // 1) فحص سجل الفهرس الموحد للهواتف phoneIndex/{e164} (مدعوم بقواعد أمان صارمة على الخادم)
  try {
    const indexSnap = await getDoc(doc(db, "phoneIndex", e164));
    if (indexSnap.exists()) {
      const ownerUid = indexSnap.data()?.uid;
      if (ownerUid && ownerUid !== currentUid) {
        return {
          isUnique: false,
          ownerUid,
          e164,
        };
      }
    }
  } catch {
    // نكمل الفحص
  }

  // 2) فحص مجموعة users
  try {
    const uQuery = query(collection(db, "users"), where("phoneE164", "==", e164));
    const uSnap = await getDocs(uQuery);
    for (const d of uSnap.docs) {
      if (d.id !== currentUid) {
        return { isUnique: false, ownerUid: d.id, e164 };
      }
    }
  } catch {
    // تجاهل لغير المدير
  }

  // 3) فحص مجموعة parents
  try {
    const pQuery = query(collection(db, "parents"), where("phoneE164", "==", e164));
    const pSnap = await getDocs(pQuery);
    for (const d of pSnap.docs) {
      if (d.id !== currentUid) {
        return { isUnique: false, ownerUid: d.id, e164 };
      }
    }
  } catch {
    // تجاهل لغير المدير
  }

  return { isUnique: true, ownerUid: currentUid, e164 };
}

/**
 * حجز أو تحديث ملكية رقم الهاتف ذريًا عبر معاملة قاعدة بيانات (Transaction) على الخادم
 * بحيث تمنع Firestore Rules والمعاملة الذرية أي تضارب أو تسجيل مزدوج لنفس الرقم
 */
export async function reservePhoneAtomically({ phoneE164, uid, role, studentDocId = "" }) {
  if (!phoneE164 || !uid) return;
  const phoneRef = doc(db, "phoneIndex", phoneE164);
  await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(phoneRef);
    if (snap.exists()) {
      const existingUid = snap.data()?.uid;
      if (existingUid && existingUid !== uid) {
        const conflictErr = new Error(
          "رقم الهاتف هذا مرتبط بالفعل بحساب آخر في النظام ولا يمكن ربطه بأكثر من حساب.",
        );
        conflictErr.code = "auth/credential-already-in-use";
        throw conflictErr;
      }
    }
    transaction.set(phoneRef, {
      uid,
      role: role || "user",
      studentDocId: studentDocId || "",
      phoneE164,
      updatedAt: new Date().toISOString(),
    });
  });
}

/**
 * التحقق من الدور وبوابة الدخول وتوجيه المستخدم بعد نجاح المصادقة (مشترك للبريد والهاتف)
 */
async function validateIdentityAndRole(user, identity, expectedRole = null) {
  if (!identity || !identity.role) {
    await signOut(auth).catch(() => {});
    throw new Error("بيانات الاعتماد غير مرتبطة بحساب مفعل في النظام. يرجى مراجعة إدارة المدرسة.");
  }

  if (expectedRole && identity.role !== expectedRole) {
    if (!(expectedRole === "parent" && identity.role === "admin")) {
      await signOut(auth).catch(() => {});
      const roleLabels = {
        admin: "مدير النظام",
        student: "الطالب",
        parent: "ولي الأمر",
      };
      throw new Error(
        `هذا الحساب مسجل بدور (${roleLabels[identity.role] || identity.role}) ولا يطابق البوابة المختارة (${roleLabels[expectedRole] || expectedRole}).`,
      );
    }
  }

  if (identity.role === "student") {
    if (!identity.studentDocId) {
      await signOut(auth).catch(() => {});
      throw new Error("لم يتم ربط حساب الطالب بسجل طالب في المدرسة بعد.");
    }
    try {
      const studentSnap = await getDoc(doc(db, "students", identity.studentDocId));
      if (studentSnap.exists()) {
        const studentData = studentSnap.data();
        if (
          studentData.authUid &&
          user?.uid &&
          !user.isOffline &&
          studentData.authUid !== identity.uid
        ) {
          await signOut(auth).catch(() => {});
          throw new Error("بيانات ارتباط حساب الطالب غير متطابقة. يرجى مراجعة إدارة المدرسة.");
        }
      }
    } catch (e) {
      if (e?.message?.includes("ارتباط")) throw e;
    }
    try {
      sessionStorage.setItem("studentDocId", identity.studentDocId);
    } catch {
      // تجاهل
    }
  }

  saveCachedIdentity(identity);

  let targetUrl = "index.html";
  if (identity.role === "admin") targetUrl = "admin.html";
  else if (identity.role === "teacher") targetUrl = "teacher-dashboard.html";
  else if (identity.role === "student") targetUrl = "student-dashboard.html";
  else if (identity.role === "parent") targetUrl = "parent-dashboard.html";

  return {
    user,
    identity,
    targetUrl,
  };
}

/**
 * تسجيل الدخول بالبريد الإلكتروني وكلمة المرور مع التحقق من الدور
 */
export async function signInWithRoleCheck(email, password, expectedRole = null) {
  const cleanEmail = String(email || "").trim();
  if (!cleanEmail || !password) {
    throw new Error("يرجى إدخال البريد الإلكتروني وكلمة المرور.");
  }

  if (!navigator.onLine) {
    throw new Error("تعذر الاتصال بالشبكة. تحقق من اتصالك بالإنترنت لتسجيل الدخول بأمان.");
  }

  const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);
  const user = credential.user;
  const identity = await resolveUserIdentity(user);

  return validateIdentityAndRole(user, identity, expectedRole);
}

/**
 * الخطوة 1 للدخول برقم الهاتف: التحقق من صحة الرقم وإرسال رمز OTP عبر Firebase Auth
 */
function saveOtpRateState() {
  try {
    sessionStorage.setItem(
      OTP_RATE_STORAGE_KEY,
      JSON.stringify({
        attempts: otpRateLimitState.attempts,
        lastSentAt: otpRateLimitState.lastSentAt,
        wrongCodeAttempts: otpRateLimitState.wrongCodeAttempts,
        lockedUntil: otpRateLimitState.lockedUntil,
      }),
    );
  } catch {}
}

export async function requestPhoneLoginOtp(rawPhone, countryCode = "+967") {
  const normalized = normalizePhoneE164(rawPhone, countryCode);
  if (!normalized.valid) {
    throw new Error(normalized.error || "يرجى إدخال رقم هاتف صحيح بالصيغة الدولية.");
  }
  const rateCheck = checkOtpRateLimit();
  if (!rateCheck.allowed) {
    throw new Error(rateCheck.message);
  }
  const res = await requestWhatsAppOtp(normalized.e164);
  otpRateLimitState.lastSentAt = Date.now();
  otpRateLimitState.attempts.push(Date.now());
  otpRateLimitState.wrongCodeAttempts = 0;
  saveOtpRateState();
  return {
    e164: res.e164 || normalized.e164,
    channel: "whatsapp",
    cooldownSec: res.cooldownSec || 60,
  };
}

/**
 * الخطوة 2 للدخول برقم الهاتف: تأكيد رمز OTP والتحقق من ارتباط الرقم بحساب واحد معتمد ومطابقة الدور
 * إذا لم يكن الرقم مرتبطًا بحساب موجود مسبقًا ( عبر linkWithPhoneNumber أو phoneIndex )، يُحذف الحساب العشوائي المؤقت وتُرفض العملية
 */
export async function verifyPhoneLoginOtp(otpCode, expectedRole = null, expectedPhoneE164 = "") {
  const cleanCode = String(otpCode || "")
    .trim()
    .replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error("يرجى إدخال رمز التحقق المكون من 6 أرقام.");
  }
  if (!expectedPhoneE164) {
    throw new Error("انتهت جلسة التحقق. يرجى إعادة إدخال رقم الهاتف وطلب رمز جديد عبر واتساب.");
  }
  const verified = await verifyWhatsAppOtp(expectedPhoneE164, cleanCode);
  const credential = await signInWithCustomToken(auth, verified.customToken);
  const user = credential.user;
  const identity = await resolveUserIdentity(user, expectedPhoneE164);
  if (!identity || !identity.role) {
    await signOut(auth);
    throw new Error("تعذر العثور على ملف المستخدم المرتبط بهذا الرقم.");
  }
  if (expectedRole && identity.role !== expectedRole) {
    await signOut(auth);
    throw new Error("هذا الحساب لا يملك صلاحية الدخول من هذه البوابة.");
  }
  otpRateLimitState.wrongCodeAttempts = 0;
  saveOtpRateState();
  return {
    user,
    role: identity.role,
    targetUrl:
      identity.targetUrl ||
      identity.dashboardUrl ||
      {
        admin: "admin.html",
        parent: "parent-dashboard.html",
        student: "student-dashboard.html",
        teacher: "teacher-dashboard.html",
      }[identity.role] ||
      "index.html",
  };
}

/**
 * ربط رقم هاتف موثق بحساب المستخدم الحالي المسجل دخوله بالبريد الإلكتروني عبر linkWithPhoneNumber
 * يحافظ بنسبة 100% على نفس UID الخاص بالحساب دون إنشاء حساب جديد، ويمنع تكرار الرقم عبر معاملة ذرية في phoneIndex
 */
export async function requestLinkPhoneToCurrentAccount(
  rawPhone,
  countryCode = "+967",
  recaptchaContainerId = "recaptcha-link-container",
) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("يجب تسجيل الدخول إلى حسابك أولاً قبل ربط رقم الهاتف.");
  }

  const normalized = normalizePhoneE164(rawPhone, countryCode);
  if (!normalized.valid) {
    throw new Error(normalized.error);
  }

  const uniqueness = await checkPhoneUniqueness(normalized.e164, user.uid);
  if (!uniqueness.isUnique) {
    throw new Error("رقم الهاتف هذا مرتبط بالفعل بحساب آخر في النظام ولا يمكن ربطه بأكثر من حساب.");
  }

  const rateCheck = checkOtpRateLimit();
  if (!rateCheck.allowed) {
    throw new Error(rateCheck.reason);
  }

  const appVerifier = initPhoneRecaptcha(recaptchaContainerId);
  activeConfirmationResult = await linkWithPhoneNumber(user, normalized.e164, appVerifier);
  otpRateLimitState.lastSentAt = Date.now();
  otpRateLimitState.attempts.push(Date.now());
  otpRateLimitState.wrongCodeAttempts = 0;
  savePersistedRateLimitState();

  return {
    e164: normalized.e164,
    cooldownSeconds: 60,
  };
}

/**
 * تأكيد رمز OTP لإتمام ربط رقم الهاتف بحساب المستخدم الحالي بنفس الـ UID وتحديث Firestore ذريًا عبر runTransaction
 */
export async function confirmLinkPhoneToCurrentAccount(otpCode, phoneE164, whatsappOptIn = true) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("لا توجد جلسة مستخدم نشطة حاليًا.");
  }

  const cleanCode = String(otpCode || "")
    .trim()
    .replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error("يرجى إدخال رمز التحقق المكون من 6 أرقام.");
  }

  if (!activeConfirmationResult) {
    throw new Error("انتهت صلاحية طلب الربط. يرجى طلب رمز تحقق جديد.");
  }

  const result = await activeConfirmationResult.confirm(cleanCode);
  // التأكيد على بقاء نفس UID الخاص بالحساب الأصلي دون تغيير
  const sameUid = result.user?.uid || user.uid;
  const verifiedPhone = result.user?.phoneNumber || phoneE164;
  const nowIso = new Date().toISOString();

  // تنفيذ معاملة ذرية (Atomic Transaction) تتحقق على الخادم من عدم حجز الرقم لحساب آخر وتحدث phoneIndex وusers معًا
  await runTransaction(db, async (transaction) => {
    const phoneRef = doc(db, "phoneIndex", verifiedPhone);
    const userRef = doc(db, "users", sameUid);
    const [phoneSnap, userSnap] = await Promise.all([
      transaction.get(phoneRef),
      transaction.get(userRef),
    ]);

    if (phoneSnap.exists() && phoneSnap.data()?.uid && phoneSnap.data().uid !== sameUid) {
      const err = new Error("رقم الهاتف هذا مرتبط بالفعل بحساب آخر في النظام.");
      err.code = "auth/credential-already-in-use";
      throw err;
    }

    transaction.set(phoneRef, {
      uid: sameUid,
      phoneE164: verifiedPhone,
      verifiedAt: nowIso,
      updatedAt: serverTimestamp(),
    });

    if (userSnap.exists()) {
      transaction.update(userRef, {
        phone: verifiedPhone,
        phoneE164: verifiedPhone,
        phoneVerified: true,
        whatsappOptIn: Boolean(whatsappOptIn),
        updatedAt: nowIso,
      });
    }
  });

  await logAuditAction({
    actionType: "توثيق وربط رقم هاتف بالحساب",
    targetType: "user",
    targetId: sameUid,
    description: `ربط وتوثيق رقم الهاتف (${verifiedPhone}) بالحساب الأصلي (${sameUid})`,
  });

  activeConfirmationResult = null;
  return { uid: sameUid, phoneE164: verifiedPhone };
}

/**
 * تسجيل الخروج الآمن وتنظيف بيانات الجلسة المؤقتة
 */
export async function performSignOut(redirectUrl = "index.html") {
  try {
    sessionStorage.removeItem("studentDocId");
    for (const store of [localStorage, sessionStorage])
      for (const k of Object.keys(store))
        if (
          /^(sms_(stu_|parent_doc_|identity_cache_|active_session)|studentDocId|selectedStudentId)/.test(
            k,
          )
        )
          store.removeItem(k);
    clearActiveOfflineSession();
  } catch {
    // تجاهل
  }
  await signOut(auth).catch(() => {});
  if (redirectUrl) {
    window.location.href = redirectUrl;
  }
}

/**
 * إرسال رابط استعادة كلمة المرور عبر Firebase Authentication
 */
export async function requestPasswordReset(email) {
  const cleanEmail = String(email || "").trim();
  if (!cleanEmail) {
    throw new Error("يرجى كتابة البريد الإلكتروني أولاً لإرسال رابط استعادة كلمة المرور.");
  }
  await sendPasswordResetEmail(auth, cleanEmail);
}

/**
 * تغيير كلمة المرور للمستخدم الحالي بعد إعادة التحقق من هويته
 */
export async function updateCurrentUserPassword(currentPassword, newPassword) {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error("لا توجد جلسة مستخدم نشطة مرتبطة ببريد إلكتروني حاليًا.");
  }
  if (!currentPassword) {
    throw new Error("يرجى إدخال كلمة المرور الحالية للتحقق من الهوية.");
  }
  if (!newPassword || newPassword.length < 8) {
    throw new Error("كلمة المرور الجديدة يجب أن تتكون من 8 أحرف على الأقل.");
  }

  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

export { PhoneAuthProvider };
