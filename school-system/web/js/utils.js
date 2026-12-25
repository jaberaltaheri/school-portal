import "../../portal-backend/metrics.js";
import { auth, db } from "./firebase-config.js";
import {
  collection,
  addDoc,
  doc,
  getDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

export const M = globalThis.SchoolMetrics;

export const DEFAULT_SUBJECTS = [
  "القرآن الكريم والدراسات الإسلامية",
  "اللغة العربية",
  "الرياضيات",
  "العلوم",
  "اللغة الإنجليزية",
  "الدراسات الاجتماعية",
  "الحاسوب وتقنية المعلومات",
  "الفيزياء",
  "الكيمياء",
  "الأحياء",
];

export const DEFAULT_GRADING_POLICY = {
  excellentMin: 90,
  veryGoodMin: 80,
  goodMin: 70,
  passMin: 60,
  attendanceLateWeight: 1.0,
  excusedIncludedInRecordedDays: true,
};

/**
 * قائمة مفاتيح الدول المعتمدة مع قواعد التحقق من الأرقام (اليمن افتراضيًا +967)
 */
export const COUNTRY_CALLING_CODES = [
  {
    code: "+967",
    iso: "YE",
    name: "اليمن (+967)",
    minLen: 9,
    maxLen: 9,
    mobilePrefixes: ["70", "71", "73", "77", "78"],
    example: "777123456",
  },
  {
    code: "+966",
    iso: "SA",
    name: "السعودية (+966)",
    minLen: 9,
    maxLen: 9,
    mobilePrefixes: ["5"],
    example: "501234567",
  },
  {
    code: "+971",
    iso: "AE",
    name: "الإمارات (+971)",
    minLen: 9,
    maxLen: 9,
    mobilePrefixes: ["5"],
    example: "501234567",
  },
  {
    code: "+968",
    iso: "OM",
    name: "عُمان (+968)",
    minLen: 8,
    maxLen: 8,
    mobilePrefixes: ["7", "9"],
    example: "91234567",
  },
  {
    code: "+974",
    iso: "QA",
    name: "قطر (+974)",
    minLen: 8,
    maxLen: 8,
    mobilePrefixes: ["3", "5", "6", "7"],
    example: "55123456",
  },
  {
    code: "+965",
    iso: "KW",
    name: "الكويت (+965)",
    minLen: 8,
    maxLen: 8,
    mobilePrefixes: ["5", "6", "9"],
    example: "50123456",
  },
  {
    code: "+973",
    iso: "BH",
    name: "البحرين (+973)",
    minLen: 8,
    maxLen: 8,
    mobilePrefixes: ["3", "6"],
    example: "33123456",
  },
  {
    code: "+20",
    iso: "EG",
    name: "مصر (+20)",
    minLen: 10,
    maxLen: 10,
    mobilePrefixes: ["10", "11", "12", "15"],
    example: "1012345678",
  },
  {
    code: "+962",
    iso: "JO",
    name: "الأردن (+962)",
    minLen: 9,
    maxLen: 9,
    mobilePrefixes: ["77", "78", "79"],
    example: "791234567",
  },
  {
    code: "+1",
    iso: "US",
    name: "الولايات المتحدة / كندا (+1)",
    minLen: 10,
    maxLen: 10,
    mobilePrefixes: [],
    example: "6505553434",
  },
  {
    code: "+44",
    iso: "GB",
    name: "المملكة المتحدة (+44)",
    minLen: 10,
    maxLen: 10,
    mobilePrefixes: ["7"],
    example: "7444555666",
  },
];

/**
 * تحويل الأرقام العربية/الهندية إلى أرقام لاتينية قياسية
 */
export function toAsciiDigits(str) {
  return String(str ?? "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * تطبيع النص العربي للبحث الذكي الفوري (توحيد الهمزات والتاء المربوطة والياء وإزالة التشكيل)
 */
export function normalizeArabicText(text) {
  return toAsciiDigits(String(text ?? ""))
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىئ]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * تطبيع والتحقق من رقم الهاتف وفق معيار E.164 العالمي مع دعم خاص ودقيق لأرقام اليمن (+967)
 */
export function normalizePhoneE164(rawInput, defaultCountryCode = "+967") {
  const cleanedRaw = toAsciiDigits(String(rawInput ?? "")).trim();
  if (!cleanedRaw) {
    return {
      valid: false,
      e164: "",
      countryCode: defaultCountryCode,
      nationalNumber: "",
      error: "يرجى إدخال رقم الهاتف.",
    };
  }

  // إزالة المسافات والشرطات والأقواس
  let stripped = cleanedRaw.replace(/[\s\-().]/g, "");

  // التحقق من عدم وجود أحرف غير رقمية (باستثناء + في البداية)
  if (!/^\+?\d+$/.test(stripped)) {
    return {
      valid: false,
      e164: "",
      countryCode: defaultCountryCode,
      nationalNumber: "",
      error: "رقم الهاتف يجب أن يحتوي على أرقام فقط.",
    };
  }

  // تحويل 00 في البداية إلى +
  if (stripped.startsWith("00")) {
    stripped = "+" + stripped.slice(2);
  }

  let matchedCountry = null;
  let nationalNumber = "";
  let dialCode = String(defaultCountryCode || "+967").trim();
  if (!dialCode.startsWith("+")) dialCode = "+" + dialCode;

  if (stripped.startsWith("+")) {
    // مطابقة أطول مفتاح دولة أولاً
    const sortedCountries = [...COUNTRY_CALLING_CODES].sort(
      (a, b) => b.code.length - a.code.length,
    );
    matchedCountry = sortedCountries.find((c) => stripped.startsWith(c.code)) || null;
    if (matchedCountry) {
      dialCode = matchedCountry.code;
      nationalNumber = stripped.slice(matchedCountry.code.length);
    } else {
      // رقم دولي عام بصيغة E.164
      const genericMatch = stripped.match(/^(\+\d{1,3})(\d{6,12})$/);
      if (!genericMatch || stripped.length < 9 || stripped.length > 16) {
        return {
          valid: false,
          e164: "",
          countryCode: dialCode,
          nationalNumber: "",
          error: "صيغة الرقم الدولي غير صحيحة. تأكد من مفتاح الدولة وطول الرقم.",
        };
      }
      return {
        valid: true,
        e164: stripped,
        countryCode: genericMatch[1],
        nationalNumber: genericMatch[2],
        countryName: "دولي",
        error: "",
      };
    }
  } else {
    matchedCountry =
      COUNTRY_CALLING_CODES.find((c) => c.code === dialCode) || COUNTRY_CALLING_CODES[0];
    const codeDigits = matchedCountry.code.slice(1);
    // إذا كتب المستخدم مفتاح الدولة بدون + (مثل 967777123456)
    if (
      stripped.startsWith(codeDigits) &&
      stripped.length >= codeDigits.length + matchedCountry.minLen
    ) {
      nationalNumber = stripped.slice(codeDigits.length);
    } else {
      nationalNumber = stripped;
    }
  }

  // إزالة الصفر المحلي البادئ (مثل 0777123456 -> 777123456 أو +9670777123456 -> +967777123456)
  if (nationalNumber.startsWith("0")) {
    nationalNumber = nationalNumber.replace(/^0+/, "");
  }

  if (matchedCountry) {
    if (
      nationalNumber.length < matchedCountry.minLen ||
      nationalNumber.length > matchedCountry.maxLen
    ) {
      return {
        valid: false,
        e164: "",
        countryCode: matchedCountry.code,
        nationalNumber,
        error: `رقم الهاتف في (${matchedCountry.name}) يجب أن يتكون من ${matchedCountry.minLen} أرقام بعد مفتاح الدولة (مثال: ${matchedCountry.example}).`,
      };
    }

    if (matchedCountry.mobilePrefixes && matchedCountry.mobilePrefixes.length > 0) {
      const hasValidPrefix = matchedCountry.mobilePrefixes.some((prefix) =>
        nationalNumber.startsWith(prefix),
      );
      if (!hasValidPrefix) {
        if (matchedCountry.code === "+967") {
          return {
            valid: false,
            e164: "",
            countryCode: "+967",
            nationalNumber,
            error:
              "رقم الجوال اليمني يجب أن يتكون من 9 أرقام ويبدأ بـ 77 أو 78 أو 73 أو 71 أو 70 (مثال: 777123456).",
          };
        }
        return {
          valid: false,
          e164: "",
          countryCode: matchedCountry.code,
          nationalNumber,
          error: `بداية رقم الجوال غير صحيحة لـ ${matchedCountry.name} (مثال صحيح: ${matchedCountry.example}).`,
        };
      }
    }

    return {
      valid: true,
      e164: `${matchedCountry.code}${nationalNumber}`,
      countryCode: matchedCountry.code,
      nationalNumber,
      countryName: matchedCountry.name,
      error: "",
    };
  }

  const finalE164 = `${dialCode}${nationalNumber}`;
  if (!/^\+[1-9]\d{7,14}$/.test(finalE164)) {
    return {
      valid: false,
      e164: "",
      countryCode: dialCode,
      nationalNumber,
      error: "صيغة رقم الهاتف غير صالحة وفق معيار E.164.",
    };
  }

  return {
    valid: true,
    e164: finalE164,
    countryCode: dialCode,
    nationalNumber,
    countryName: "دولي",
    error: "",
  };
}

/**
 * اكتشاف نوع حقل الهوية تلقائيًا (بريد إلكتروني أو رقم هاتف)
 */
export function detectIdentityInputType(rawValue) {
  const val = toAsciiDigits(String(rawValue ?? "")).trim();
  if (!val) return "unknown";
  if (val.includes("@")) return "email";
  const cleaned = val.replace(/[\s\-().]/g, "");
  if (/^\+?\d{6,15}$/.test(cleaned)) return "phone";
  return "email";
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function formatNumber(value, decimals = 2) {
  if (value === undefined || value === null || value === "") return "-";
  const num = Number(value);
  if (Number.isNaN(num)) return "-";
  return num % 1 === 0 ? String(num) : num.toFixed(decimals);
}

export function formatDate(input, includeTime = true) {
  if (!input) return "غير محدد";
  try {
    let dateObj;
    if (typeof input === "object" && typeof input.toDate === "function") {
      dateObj = input.toDate();
    } else {
      dateObj = new Date(input);
    }
    if (Number.isNaN(dateObj.getTime())) return String(input);
    const options = {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    };
    if (includeTime) {
      options.hour = "2-digit";
      options.minute = "2-digit";
    }
    return dateObj.toLocaleString("ar-SA", options);
  } catch {
    return String(input);
  }
}

export function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function normalizeSubject(subject) {
  return String(subject || "")
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ـ/g, "")
    .replace(/\s+/g, " ")
    .replace(/^ال/g, "")
    .toLowerCase();
}

export function createSafeId(text) {
  return String(text || "")
    .trim()
    .replace(/[\/\\?#\[\]]/g, "_")
    .replace(/\s+/g, "-");
}

export function getGradeEvaluation(percentage, policy = DEFAULT_GRADING_POLICY) {
  const p = Number(percentage);
  if (Number.isNaN(p)) {
    return { text: "-", badgeClass: "badge-neutral", className: "" };
  }
  const ex = Number(policy?.excellentMin ?? 90);
  const vg = Number(policy?.veryGoodMin ?? 80);
  const gd = Number(policy?.goodMin ?? 70);
  const ps = Number(policy?.passMin ?? 60);

  if (p >= ex) return { text: "ممتاز", badgeClass: "badge-success", className: "grade-good" };
  if (p >= vg) return { text: "جيد جدًا", badgeClass: "badge-success", className: "grade-good" };
  if (p >= gd) return { text: "جيد", badgeClass: "badge-info", className: "grade-medium" };
  if (p >= ps) return { text: "مقبول", badgeClass: "badge-warning", className: "grade-medium" };
  return { text: "ضعيف", badgeClass: "badge-error", className: "grade-low" };
}

export const calculateAttendanceSummary = M.attendance;

export function showToast(message, type = "info", duration = 4000) {
  let container = document.getElementById("globalToastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "globalToastContainer";
    container.className = "toast-container";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button type="button" style="background:none;border:none;color:#fff;cursor:pointer;font-size:1.1rem;line-height:1;" aria-label="إغلاق">×</button>
  `;

  toast.querySelector("button").addEventListener("click", () => toast.remove());
  container.appendChild(toast);

  setTimeout(() => {
    if (toast.parentNode) toast.remove();
  }, duration);
}

export function confirmAction({
  title = "تأكيد العملية",
  message = "هل أنت متأكد من المتابعة؟",
  confirmText = "تأكيد",
  cancelText = "إلغاء",
  danger = true,
} = {}) {
  return new Promise((resolve) => {
    let modal = document.getElementById("globalConfirmModal");
    if (modal) modal.remove();

    modal = document.createElement("div");
    modal.id = "globalConfirmModal";
    modal.className = "modal show";
    modal.innerHTML = `
      <div class="modal-content" style="max-width:440px;">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="modal-close" data-action="cancel">×</button>
        </div>
        <p style="color:var(--text-secondary);font-size:0.95rem;line-height:1.75;white-space:pre-line;">${escapeHtml(message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" data-action="cancel">${escapeHtml(cancelText)}</button>
          <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-action="confirm">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;

    const cleanup = (result) => {
      modal.remove();
      resolve(result);
    };

    modal.querySelectorAll('[data-action="cancel"]').forEach((btn) => {
      btn.addEventListener("click", () => cleanup(false));
    });
    modal.querySelector('[data-action="confirm"]').addEventListener("click", () => cleanup(true));
    modal.addEventListener("click", (e) => {
      if (e.target === modal) cleanup(false);
    });

    document.body.appendChild(modal);
  });
}

export function exportToCsv(filename, headers, rows) {
  const escapeCsvCell = (cell) => {
    const str = String(cell ?? "").replace(/"/g, '""');
    return `"${str}"`;
  };

  const csvLines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];

  const csvContent = "\uFEFF" + csvLines.join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function logAuditAction({
  actionType,
  targetType,
  targetId = "",
  description = "",
  status = "success",
}) {
  try {
    const user = auth.currentUser;
    if (!user) return;
    await addDoc(collection(db, "auditLogs"), {
      actionType: String(actionType || "عملية إدارية"),
      targetType: String(targetType || "عام"),
      targetId: String(targetId || ""),
      description: String(description || ""),
      status: String(status || "success"),
      performedByUid: user.uid,
      performedByEmail: user.email || user.phoneNumber || "",
      createdAt: serverTimestamp(),
      createdAtIso: new Date().toISOString(),
    });
  } catch (err) {
    console.warn("تعذر تسجيل العملية في سجل التدقيق:", err);
  }
}

export async function loadSchoolCatalog() {
  try {
    const [generalSnap, catalogSnap] = await Promise.all([
      getDoc(doc(db, "schoolSettings", "general")),
      getDoc(doc(db, "schoolSettings", "catalog")),
    ]);

    const general = generalSnap.exists() ? generalSnap.data() : {};
    const catalog = catalogSnap.exists() ? catalogSnap.data() : {};

    return {
      schoolName: general.schoolName || "نظام إدارة شؤون الطلاب المدرسي",
      schoolAddress: general.schoolAddress || "الجمهورية اليمنية — الإدارة المدرسية العامة",
      schoolPhone: general.schoolPhone || "",
      schoolLogoUrl: general.schoolLogoUrl || "images/icon.svg",
      principalName: general.principalName || "مدير المدرسة",
      reportCardNotes:
        general.reportCardNotes || "يُعتمد هذا الكشف رسميًا بعد توقيع مدير المدرسة وختم شؤون الطلاب.",
      allowStudentReportCardPrint: general.allowStudentReportCardPrint !== false,
      whatsappDryRun: general.whatsappDryRun !== false,
      academicYear: general.academicYear || "2026 / 2027",
      currentTerm: general.currentTerm || "الفصل الدراسي الأول",
      gradingPolicy: {
        ...DEFAULT_GRADING_POLICY,
        ...(general.gradingPolicy || {}),
      },
      subjects:
        Array.isArray(catalog.subjects) && catalog.subjects.length > 0
          ? catalog.subjects
          : DEFAULT_SUBJECTS,
      classes: Array.isArray(catalog.classes) ? catalog.classes : [],
      sections: Array.isArray(catalog.sections) ? catalog.sections : ["أ", "ب", "ج"],
    };
  } catch {
    return {
      schoolName: "نظام إدارة شؤون الطلاب المدرسي",
      schoolAddress: "الجمهورية اليمنية — الإدارة المدرسية العامة",
      schoolPhone: "",
      schoolLogoUrl: "images/icon.svg",
      principalName: "مدير المدرسة",
      reportCardNotes: "يُعتمد هذا الكشف رسميًا بعد توقيع مدير المدرسة وختم شؤون الطلاب.",
      allowStudentReportCardPrint: true,
      whatsappDryRun: true,
      academicYear: "2026 / 2027",
      currentTerm: "الفصل الدراسي الأول",
      gradingPolicy: DEFAULT_GRADING_POLICY,
      subjects: DEFAULT_SUBJECTS,
      classes: [],
      sections: ["أ", "ب", "ج"],
    };
  }
}

/**
 * تهيئة القائمة الجانبية المتجاوبة على الهواتف والأجهزة اللوحية
 * مع الإغلاق التلقائي عند الضغط على أي رابط داخلي
 */
export function initResponsiveSidebar() {
  const sidebar = document.getElementById("appSidebar");
  const overlay = document.getElementById("sidebarOverlay");
  const toggleBtn = document.getElementById("menuToggleBtn");

  if (!sidebar || !toggleBtn) return;

  const closeSidebar = () => {
    sidebar.classList.remove("open");
    if (overlay) overlay.classList.remove("show");
  };

  toggleBtn.addEventListener("click", () => {
    const isOpen = sidebar.classList.toggle("open");
    if (overlay) overlay.classList.toggle("show", isOpen);
  });

  if (overlay) {
    overlay.addEventListener("click", closeSidebar);
  }

  sidebar.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", () => {
      if (window.innerWidth <= 1024) {
        closeSidebar();
      }
    });
  });
}

/**
 * مراقب حالة اتصال الشبكة الفوري (يعرض تنبيهًا عربيًا واضحًا عند انقطاع أو عودة الإنترنت)
 */
export function initNetworkStatusMonitor() {
  if (typeof window === "undefined" || window.__smsNetworkMonitorInitialized) return;
  window.__smsNetworkMonitorInitialized = true;

  const updateBanner = () => {
    let banner = document.getElementById("globalNetworkStatusBanner");
    if (navigator.onLine) {
      if (banner) {
        banner.remove();
        showToast("تمت استعادة الاتصال بالإنترنت بنجاح.", "success", 3000);
      }
      return;
    }

    if (!banner && document.body) {
      banner = document.createElement("div");
      banner.id = "globalNetworkStatusBanner";
      banner.className = "no-print";
      banner.style.cssText =
        "background:#991B1B;color:#FFFFFF;text-align:center;padding:8px 14px;font-size:0.84rem;font-weight:700;position:sticky;top:0;z-index:3000;box-shadow:0 2px 8px rgba(0,0,0,0.15);";
      banner.textContent =
        "⚠️ لا يوجد اتصال بالإنترنت حاليًا — قد تتأخر بعض العمليات السحابية حتى يعود الاتصال.";
      document.body.prepend(banner);
    }
  };

  window.addEventListener("online", updateBanner);
  window.addEventListener("offline", updateBanner);
}

try {
  initNetworkStatusMonitor();
} catch {
  // تجاهل في بيئة الاختبار غير الرسومية
}
