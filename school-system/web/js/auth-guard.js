import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const ACTIVE_OFFLINE_SESSION_KEY = "sms_active_session_v2";
const IDENTITY_CACHE_PREFIX = "sms_identity_cache_";

export function saveCachedIdentity(identity) {
  if (!identity || !identity.role) return;
  try {
    // حفظ بيانات الدور والاسم فقط دون أي كلمات مرور أو رموز سرية
    const safeIdentity = {
      uid: identity.uid,
      email: identity.email || "",
      phone: identity.phone || identity.phoneE164 || "",
      role: identity.role,
      name: identity.name || "",
      studentDocId: identity.studentDocId || null,
      studentIds: Array.isArray(identity.studentIds) ? identity.studentIds : [],
    };
    if (safeIdentity.uid) {
      sessionStorage.setItem(
        IDENTITY_CACHE_PREFIX + safeIdentity.uid,
        JSON.stringify(safeIdentity),
      );
    }
    if (safeIdentity.email) {
      sessionStorage.setItem(
        IDENTITY_CACHE_PREFIX + String(safeIdentity.email).toLowerCase(),
        JSON.stringify(safeIdentity),
      );
    }
    if (safeIdentity.phone) {
      sessionStorage.setItem(
        IDENTITY_CACHE_PREFIX + String(safeIdentity.phone),
        JSON.stringify(safeIdentity),
      );
    }
    sessionStorage.setItem(
      ACTIVE_OFFLINE_SESSION_KEY,
      JSON.stringify({
        ...safeIdentity,
        savedAt: Date.now(),
      }),
    );
  } catch {
    // تجاهل قيود التخزين
  }
}

export function getActiveOfflineSession() {
  try {
    const raw = sessionStorage.getItem(ACTIVE_OFFLINE_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function clearActiveOfflineSession() {
  try {
    sessionStorage.removeItem(ACTIVE_OFFLINE_SESSION_KEY);
  } catch {
    // تجاهل
  }
}

/**
 * استرجاع الدور الحقيقي وبيانات المستخدم من Firestore عبر UID أو رقم الهاتف الموثق (E.164)
 * مع منع تضارب الحسابات إذا تكرر الرقم في أكثر من حساب
 */
export async function resolveUserIdentity(user, phoneOverride = "") {
  if (!user) {
    return null;
  }
  const uid = user.uid;
  const userPhone = String(phoneOverride || user.phoneNumber || "").trim();

  try {
    // 1) فحص وثيقة المستخدم في مجموعة users/{uid}
    const userRef = doc(db, "users", uid);
    const userSnapshot = await getDoc(userRef);

    if (userSnapshot.exists()) {
      const userData = userSnapshot.data();
      const role = String(userData.role || "")
        .trim()
        .toLowerCase();

      if (role === "teacher") {
        if (userData.active === false) return null;
        return { uid, email: user.email || "", name: userData.name || "", role };
      }
      if (role === "student") {
        let studentDocId =
          userData.studentId ||
          userData.studentDocId ||
          sessionStorage.getItem("studentDocId") ||
          null;

        if (!studentDocId) {
          try {
            const q = query(collection(db, "students"), where("authUid", "==", uid));
            const snap = await getDocs(q);
            if (!snap.empty) {
              studentDocId = snap.docs[0].id;
            }
          } catch {
            // تجاهل
          }
        }

        if (studentDocId) {
          try {
            sessionStorage.setItem("studentDocId", studentDocId);
          } catch {
            // تجاهل
          }
        }

        const resolved = {
          uid,
          email: user.email || userData.email || "",
          phone: userPhone || userData.phoneE164 || userData.phone || "",
          role: "student",
          name: userData.name || "الطالب",
          studentDocId,
          userData,
        };
        saveCachedIdentity(resolved);
        return resolved;
      }

      if (role === "admin") {
        const resolved = {
          uid,
          email: user.email || userData.email || "",
          phone: userPhone || userData.phoneE164 || userData.phone || "",
          role: "admin",
          name: userData.name || "مدير النظام",
          userData,
        };
        saveCachedIdentity(resolved);
        return resolved;
      }

      if (role === "parent") {
        let parentData = userData;
        try {
          const parentRef = doc(db, "parents", uid);
          const parentSnap = await getDoc(parentRef);
          if (parentSnap.exists()) parentData = parentSnap.data();
        } catch {
          // تجاهل في وضع عدم الاتصال
        }
        const resolved = {
          uid,
          email: user.email || parentData.email || "",
          phone: userPhone || parentData.phoneE164 || parentData.phone || "",
          role: "parent",
          name: parentData.name || userData.name || "ولي الأمر",
          studentIds: Array.isArray(parentData.studentIds) ? parentData.studentIds : [],
          userData: parentData,
        };
        saveCachedIdentity(resolved);
        return resolved;
      }
    }

    // 2) فحص مجموعة parents/{uid} مباشرة
    const parentRef = doc(db, "parents", uid);
    const parentSnapshot = await getDoc(parentRef);

    if (parentSnapshot.exists()) {
      const parentData = parentSnapshot.data();
      const resolved = {
        uid,
        email: user.email || parentData.email || "",
        phone: userPhone || parentData.phoneE164 || parentData.phone || "",
        role: "parent",
        name: parentData.name || "ولي الأمر",
        studentIds: Array.isArray(parentData.studentIds) ? parentData.studentIds : [],
        userData: parentData,
      };
      saveCachedIdentity(resolved);
      return resolved;
    }

    // 3) فحص احتياطي لمجموعة students عبر authUid
    const stuQuery = query(collection(db, "students"), where("authUid", "==", uid));
    const stuSnap = await getDocs(stuQuery);
    if (!stuSnap.empty) {
      const stuDoc = stuSnap.docs[0];
      const stuData = stuDoc.data();
      try {
        sessionStorage.setItem("studentDocId", stuDoc.id);
      } catch {
        // تجاهل
      }
      const resolved = {
        uid,
        email: user.email || stuData.email || "",
        phone: userPhone || stuData.phoneE164 || stuData.phone || "",
        role: "student",
        name: stuData.name || "الطالب",
        studentDocId: stuDoc.id,
        userData: stuData,
      };
      saveCachedIdentity(resolved);
      return resolved;
    }

    // 4) في حال تسجيل الدخول برقم هاتف موثق، نتحقق من الفهرس الموحد phoneIndex/{phoneE164}
    if (userPhone) {
      try {
        const phoneIdxSnap = await getDoc(doc(db, "phoneIndex", userPhone));
        if (phoneIdxSnap.exists()) {
          const idxData = phoneIdxSnap.data();
          const linkedUid = idxData.uid;
          if (linkedUid && linkedUid !== uid) {
            // الرقم مرتبط بحساب موجود مسبقًا (يجب استخدام نفس الحساب أو استرجاع دوره المعتمد)
            const targetUserSnap = await getDoc(doc(db, "users", linkedUid));
            if (targetUserSnap.exists()) {
              const uData = targetUserSnap.data();
              const resolved = {
                uid: linkedUid,
                authPhoneUid: uid,
                email: uData.email || "",
                phone: userPhone,
                role: uData.role,
                name: uData.name || "مستخدم",
                studentDocId: uData.studentId || uData.studentDocId || null,
                userData: uData,
              };
              saveCachedIdentity(resolved);
              return resolved;
            }
          }
        }
      } catch {
        // تجاهل
      }
    }
  } catch (err) {
    console.warn("Offline identity fallback triggered:", err);
  }

  // استرجاع الهوية المحفوظة محليًا فقط إذا كان المستخدم مصادقًا فعليًا من Firebase وانقطع الإنترنت مؤقتًا
  if (!navigator.onLine) {
    try {
      const byUid = sessionStorage.getItem(IDENTITY_CACHE_PREFIX + uid);
      if (byUid) return JSON.parse(byUid);
      if (user.email) {
        const byEmail = sessionStorage.getItem(
          IDENTITY_CACHE_PREFIX + String(user.email).toLowerCase(),
        );
        if (byEmail) return JSON.parse(byEmail);
      }
      if (userPhone) {
        const byPhone = sessionStorage.getItem(IDENTITY_CACHE_PREFIX + userPhone);
        if (byPhone) return JSON.parse(byPhone);
      }
    } catch {
      // تجاهل
    }
  }

  return null;
}

/**
 * حماية الصفحة وفق الدور المطلوب مع التحقق الصارم من الجلسة
 */
export function protectPage(requiredRole, onAuthorizedCallback = null) {
  const allowedRoles = Array.isArray(requiredRole) ? requiredRole : [requiredRole];

  if (document.body) {
    document.body.style.visibility = "hidden";
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      document.body.style.visibility = "hidden";
    });
  }

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      redirectToLogin(allowedRoles[0]);
      return;
    }

    try {
      const identity = await resolveUserIdentity(user);

      if (!identity || !identity.role) {
        redirectToLogin(allowedRoles[0]);
        return;
      }

      if (allowedRoles.includes(identity.role)) {
        document.body.style.visibility = "visible";
        document.body.classList.remove("auth-pending");
        if (typeof onAuthorizedCallback === "function") {
          onAuthorizedCallback(identity, user);
        }
        return;
      }

      redirectByActualRole(identity.role);
    } catch (error) {
      console.error("Auth Guard Error:", error);
      redirectToLogin(allowedRoles[0]);
    }
  });
}

function redirectByActualRole(role) {
  if (role === "teacher") {
    window.location.href = "teacher-dashboard.html";
    return;
  }
  if (role === "admin") {
    window.location.href = "admin.html";
  } else if (role === "student") {
    window.location.href = "student-dashboard.html";
  } else if (role === "parent") {
    window.location.href = "parent-dashboard.html";
  } else {
    window.location.href = "index.html";
  }
}

function redirectToLogin(roleHint) {
  if (document.body) {
    document.body.style.visibility = "hidden";
  }
  if (roleHint && ["admin", "student", "parent", "teacher"].includes(roleHint)) {
    window.location.href = `login.html?role=${encodeURIComponent(roleHint)}#${encodeURIComponent(roleHint)}`;
  } else {
    window.location.href = "index.html";
  }
}
