import { auth, db } from "./firebase-config.js";
import {
  collection,
  addDoc,
  getDocs,
  doc,
  getDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { escapeHtml, formatDate, confirmAction, showToast, logAuditAction } from "./utils.js";

export const RATING_LABELS = {
  1: "غير راضٍ (1/5)",
  2: "يحتاج إلى تحسين (2/5)",
  3: "جيد (3/5)",
  4: "جيد جدًا (4/5)",
  5: "ممتاز (5/5)",
};

export const FEEDBACK_TYPES = {
  suggestion: "اقتراح تطوير",
  bug: "مشكلة أو خطأ تقني",
  positive: "إشادة وإعجاب",
  general: "ملاحظة عامة",
};

/**
 * حفظ ملاحظة وتقييم الموقع في Firestore وتجهيز رسالة mailto اختيارية للمستخدم
 */
export async function submitSiteFeedback({
  rating,
  type,
  message,
  name = "",
  email = "",
  phone = "",
}) {
  const numRating = Number(rating);
  const cleanType = String(type || "").trim();
  const cleanMessage = String(message || "").trim();
  const cleanName = String(name || "")
    .trim()
    .slice(0, 120);
  const cleanEmail = String(email || "")
    .trim()
    .slice(0, 150);
  const cleanPhone = String(phone || "")
    .trim()
    .slice(0, 40);

  if (!numRating || numRating < 1 || numRating > 5) {
    throw new Error("يرجى اختيار تقييم من 1 إلى 5 نجوم.");
  }
  if (!["suggestion", "bug", "positive", "general"].includes(cleanType)) {
    throw new Error("يرجى اختيار نوع الملاحظة.");
  }
  if (cleanMessage.length < 2) {
    throw new Error("يرجى كتابة نص الملاحظة بوضوح.");
  }
  if (cleanMessage.length > 2000) {
    throw new Error("نص الملاحظة طويل جدًا (الحد الأقصى 2000 حرف).");
  }
  if (!cleanEmail && !cleanPhone) {
    throw new Error("يرجى إدخال البريد الإلكتروني أو رقم الهاتف على الأقل للتواصل.");
  }

  let userRole = "guest";
  let userUid = null;

  if (auth.currentUser) {
    userUid = auth.currentUser.uid;
    try {
      const userSnap = await getDoc(doc(db, "users", userUid));
      if (userSnap.exists() && userSnap.data().role) {
        userRole = userSnap.data().role;
      } else {
        const parentSnap = await getDoc(doc(db, "parents", userUid));
        if (parentSnap.exists()) {
          userRole = "parent";
        }
      }
    } catch {
      // الاحتفاظ بـ guest عند عدم توفر صلاحية قراءة
    }
  }

  const nowIso = new Date().toISOString();

  await addDoc(collection(db, "feedback"), {
    name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    rating: numRating,
    type: cleanType,
    feedbackType: cleanType,
    message: cleanMessage,
    userRole,
    role: userRole,
    userUid,
    status: "new",
    page: window.location.href,
    createdAt: serverTimestamp(),
    createdAtIso: nowIso,
  });

  const emailSubject = "ملاحظة جديدة عن نظام إدارة المدرسة";
  const emailBody = `مرحباً جابر،

وصلت ملاحظة جديدة من موقع نظام إدارة المدرسة.

التقييم: ${numRating} / 5
نوع الملاحظة: ${cleanType}
الاسم: ${cleanName || "لم يذكر"}
البريد: ${cleanEmail || "لم يذكر"}
الهاتف: ${cleanPhone || "لم يذكر"}
نوع المستخدم: ${userRole}

الملاحظة:
${cleanMessage}

--------------------------------
رابط الموقع:
${window.location.href}
`;

  const mailtoLink =
    "mailto:jaber778172@gmail.com" +
    "?subject=" +
    encodeURIComponent(emailSubject) +
    "&body=" +
    encodeURIComponent(emailBody);

  return { mailtoLink };
}

/**
 * تحميل وعرض سجل الملاحظات والتقييمات في لوحة المدير
 */
export async function renderAdminFeedbackTable(containerBodyId, summaryStats = {}) {
  const tbody = document.getElementById(containerBodyId);
  if (!tbody) return;

  tbody.innerHTML = `<tr><td colspan="7" class="loading"><div class="spinner"></div>جارٍ تحميل تقييمات وملاحظات الزوار...</td></tr>`;

  try {
    const snap = await getDocs(collection(db, "feedback"));
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    items.sort((a, b) => {
      const tA = a.createdAtIso || (a.createdAt?.toDate ? a.createdAt.toDate().toISOString() : "");
      const tB = b.createdAtIso || (b.createdAt?.toDate ? b.createdAt.toDate().toISOString() : "");
      return String(tB).localeCompare(String(tA));
    });

    if (summaryStats.totalEl) summaryStats.totalEl.textContent = items.length;
    if (summaryStats.avgEl) {
      const avg =
        items.length > 0
          ? (items.reduce((acc, x) => acc + Number(x.rating || 0), 0) / items.length).toFixed(1)
          : "0.0";
      summaryStats.avgEl.textContent = `${avg} / 5`;
    }

    if (items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty">لا توجد ملاحظات أو تقييمات مسجلة حتى الآن.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    items.forEach((item) => {
      const tr = document.createElement("tr");
      const typeKey = item.type || item.feedbackType || "general";
      const typeLabel = FEEDBACK_TYPES[typeKey] || typeKey;
      const stars = "★".repeat(Math.min(5, Math.max(1, Number(item.rating || 5))));
      const dateStr = formatDate(item.createdAtIso || item.createdAt);
      const isReviewed = item.status === "reviewed";

      tr.innerHTML = `
        <td>
          <strong>${escapeHtml(item.name || "زائر")}</strong>
          <div class="form-hint">${escapeHtml(item.userRole || item.role || "guest")}</div>
        </td>
        <td>
          <span style="color:#F59E0B;font-weight:700;">${stars}</span>
          <span class="form-hint">(${Number(item.rating || 0)}/5)</span>
        </td>
        <td><span class="badge badge-info">${escapeHtml(typeLabel)}</span></td>
        <td style="max-width:340px;white-space:pre-wrap;line-height:1.6;">${escapeHtml(item.message || "")}</td>
        <td>
          <div>${escapeHtml(item.email || "-")}</div>
          <div class="form-hint" dir="ltr" style="text-align:right;">${escapeHtml(item.phone || "")}</div>
        </td>
        <td>
          <div>${escapeHtml(dateStr)}</div>
          <span class="badge ${isReviewed ? "badge-success" : "badge-warning"}">${isReviewed ? "تمت المراجعة" : "جديدة"}</span>
        </td>
        <td>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${!isReviewed ? `<button type="button" class="btn btn-sm btn-outline mark-reviewed-btn" data-id="${item.id}">تحديد كمقروء</button>` : ""}
            <button type="button" class="btn btn-sm btn-soft-danger delete-feedback-btn" data-id="${item.id}">حذف</button>
          </div>
        </td>
      `;

      const reviewBtn = tr.querySelector(".mark-reviewed-btn");
      if (reviewBtn) {
        reviewBtn.addEventListener("click", async () => {
          try {
            await updateDoc(doc(db, "feedback", item.id), {
              status: "reviewed",
              reviewedAt: new Date().toISOString(),
            });
            showToast("تم تحديث حالة الملاحظة إلى مقروءة.", "success");
            await renderAdminFeedbackTable(containerBodyId, summaryStats);
          } catch (err) {
            showToast("تعذر تحديث حالة الملاحظة.", "error");
          }
        });
      }

      const delBtn = tr.querySelector(".delete-feedback-btn");
      if (delBtn) {
        delBtn.addEventListener("click", async () => {
          const ok = await confirmAction({
            title: "حذف الملاحظة",
            message: "هل أنت متأكد من حذف هذه الملاحظة نهائيًا من السجل؟",
            confirmText: "حذف الملاحظة",
          });
          if (!ok) return;
          try {
            await deleteDoc(doc(db, "feedback", item.id));
            await logAuditAction({
              actionType: "حذف ملاحظة زائر",
              targetType: "feedback",
              targetId: item.id,
              description: `حذف ملاحظة من: ${item.name || "زائر"}`,
            });
            showToast("تم حذف الملاحظة بنجاح.", "success");
            await renderAdminFeedbackTable(containerBodyId, summaryStats);
          } catch (err) {
            showToast("حدث خطأ أثناء حذف الملاحظة.", "error");
          }
        });
      }

      tbody.appendChild(tr);
    });
  } catch (error) {
    console.error("Load Feedback Error:", error);
    tbody.innerHTML = `<tr><td colspan="7" class="empty">تعذر تحميل سجل الملاحظات. تأكد من صلاحيات Firestore.</td></tr>`;
  }
}
