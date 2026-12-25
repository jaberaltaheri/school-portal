import { auth, db } from "./firebase-config.js";
import { dispatchWhatsAppDeliveries } from "./whatsapp-worker.js";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  query,
  doc,
  deleteDoc,
  orderBy,
  limit,
  writeBatch,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  escapeHtml,
  formatDate,
  normalizeArabicText,
  normalizePhoneE164,
  createSafeId,
  loadSchoolCatalog,
  showToast,
  confirmAction,
  logAuditAction,
} from "./utils.js";
import { translateAuthError } from "./auth.js";
import { StudentPicker } from "./student-picker.js";

/**
 * قوالب Meta الرسمية المعتمدة باللغة العربية (WhatsApp Business Platform Templates)
 * مصممة للتوافق التام مع متطلبات Meta لإرسال الإشعارات خارج نافذة الـ 24 ساعة
 */
export const WHATSAPP_TEMPLATES = {
  school_general_notice_ar: {
    name: "school_general_notice_ar",
    category: "UTILITY",
    language: "ar",
    label: "إشعار مدرسي عام",
    renderText: ({ recipientName, studentName, title, message, schoolName }) =>
      `مرحبًا ${recipientName || "ولي الأمر / الطالب"}،\nإشعار من ${schoolName || "إدارة المدرسة"}${studentName ? ` بخصوص الطالب (${studentName})` : ""}:\n*${title || "إشعار عام"}*\n${message || ""}`,
  },
  school_absence_alert_ar: {
    name: "school_absence_alert_ar",
    category: "UTILITY",
    language: "ar",
    label: "إشعار غياب طالب",
    renderText: ({ recipientName, studentName, title, message, schoolName }) =>
      `عناية المكرم ${recipientName || "ولي الأمر"}،\nنود إشعاركم بتسجيل *غياب* الطالب (${studentName || "الطالب"}) اليوم في ${schoolName || "المدرسة"}.\nالتفاصيل: ${message || title || "يرجى متابعة الحضور."}`,
  },
  school_late_alert_ar: {
    name: "school_late_alert_ar",
    category: "UTILITY",
    language: "ar",
    label: "إشعار تأخر طالب",
    renderText: ({ recipientName, studentName, title, message, schoolName }) =>
      `عناية المكرم ${recipientName || "ولي الأمر"}،\nنود إشعاركم بتسجيل *تأخر صباحي* للطالب (${studentName || "الطالب"}) في ${schoolName || "المدرسة"}.\nالملاحظة: ${message || title || "نأمل الحرص على الحضور المبكر."}`,
  },
  school_grade_published_ar: {
    name: "school_grade_published_ar",
    category: "UTILITY",
    language: "ar",
    label: "إشعار تسجيل أو نشر درجة",
    renderText: ({ recipientName, studentName, title, message, schoolName }) =>
      `مرحبًا ${recipientName || "ولي الأمر / الطالب"}،\nتم رصد/نشر درجات جديدة للطالب (${studentName || "الطالب"}) في ${schoolName || "المدرسة"}:\n*${title || "تحديث الدرجات"}*\n${message || "يمكنكم استعراض وطباعة كشف الدرجات عبر البوابة الإلكترونية."}`,
  },
  school_exam_schedule_ar: {
    name: "school_exam_schedule_ar",
    category: "UTILITY",
    language: "ar",
    label: "إشعار موعد اختبار",
    renderText: ({ recipientName, studentName, title, message, schoolName }) =>
      `تذكير أكاديمي من ${schoolName || "إدارة المدرسة"} إلى ${recipientName || "الطالب / ولي الأمر"}:\n*${title || "موعد اختبار"}*\n${message || ""}`,
  },
  school_announcement_ar: {
    name: "school_announcement_ar",
    category: "UTILITY",
    language: "ar",
    label: "إعلان مدرسي رسمي",
    renderText: ({ recipientName, title, message, schoolName }) =>
      `إعلان رسمي من ${schoolName || "إدارة المدرسة"}:\n*${title || "تعميم مدرسي"}*\n${message || ""}\nمع تحيات الإدارة المدرسية.`,
  },
};

export function initNotificationsPage() {
  const $ = (id) => document.getElementById(id);

  let students = [];
  let parents = [];
  let parentsMap = {};
  let deliveries = [];
  let schoolCatalog = {};
  const selectedParentIds = new Set();
  let isSendingInProgress = false;

  const titleEl = $("title");
  const typeEl = $("type");
  const channelEl = $("channelSelect");
  const templateEl = $("templateSelect");
  const audienceEl = $("audience");
  const targetRoleEl = $("targetRole");
  const linkEl = $("internalLink");
  const whatsappModeEl = $("whatsappModeSelect");
  const classEl = $("classSelect");
  const sectionEl = $("sectionSelect");
  const messageEl = $("message");
  const alertEl = $("alert");
  const parentSearchInput = $("parentSearchInput");
  const parentsChecklistContainer = $("parentsChecklistContainer");

  // تهيئة المكون الموحد لاختيار الطلاب في صفحة الإشعارات
  const notifStudentPicker = new StudentPicker({
    container: "notifStudentPickerContainer",
    multiple: true,
    pageSize: 10,
    placeholder: "ابحث عن الطالب بالاسم أو الرقم المدرسي أو الصف...",
    showParentWarning: false,
    showPhoneInfo: true,
    onChange: () => {
      updatePreview();
    },
  });

  function showAlert(message, type = "success") {
    if (!alertEl) return;
    alertEl.textContent = message;
    alertEl.className = `alert show ${type}`;
    alertEl.style.display = "block";
    clearTimeout(window.alertTimer);
    window.alertTimer = setTimeout(() => {
      alertEl.style.display = "none";
    }, 5500);
  }

  function uniqueSorted(values) {
    return [
      ...new Set(values.filter((v) => String(v ?? "").trim() !== "").map((v) => String(v).trim())),
    ].sort((a, b) => a.localeCompare(b, "ar"));
  }

  // ربط تلقائي ذكي بين تصنيف الإشعار وقالب Meta المناسب
  typeEl?.addEventListener("change", () => {
    const t = typeEl.value;
    if (templateEl) {
      if (t === "غياب") templateEl.value = "school_absence_alert_ar";
      else if (t === "تأخر") templateEl.value = "school_late_alert_ar";
      else if (t === "درجات") templateEl.value = "school_grade_published_ar";
      else if (t === "اختبارات") templateEl.value = "school_exam_schedule_ar";
      else if (t === "إعلان") templateEl.value = "school_announcement_ar";
      else templateEl.value = "school_general_notice_ar";
    }
    updatePreview();
  });

  /**
   * بناء قائمة المستلمين الفعليين (طلاب و/أو أولياء أمور) مع التحقق من صحة أرقام الهواتف وموافقة واتساب
   */
  function resolveTargetRecipients() {
    const mode = audienceEl?.value || "all_both";
    const subRole = targetRoleEl?.value || "both";
    const cls = classEl?.value || "";
    const sec = sectionEl?.value || "";
    const pickedStudentIds = notifStudentPicker.getSelectedIds();

    let targetStudents = [];
    let includeStudents = false;
    let includeParents = false;

    if (mode === "all_students") {
      targetStudents = [...students];
      includeStudents = true;
    } else if (mode === "all_parents") {
      targetStudents = [...students];
      includeParents = true;
    } else if (mode === "all_both" || mode === "all") {
      targetStudents = [...students];
      includeStudents = true;
      includeParents = true;
    } else if (mode === "class") {
      targetStudents = cls ? students.filter((s) => String(s.class || "").trim() === cls) : [];
      includeStudents = subRole === "student" || subRole === "both";
      includeParents = subRole === "parent" || subRole === "both";
    } else if (mode === "section") {
      targetStudents =
        cls && sec
          ? students.filter(
              (s) => String(s.class || "").trim() === cls && String(s.section || "").trim() === sec,
            )
          : [];
      includeStudents = subRole === "student" || subRole === "both";
      includeParents = subRole === "parent" || subRole === "both";
    } else if (mode === "student") {
      targetStudents = students.filter((s) => pickedStudentIds.includes(s.id));
      includeStudents = true;
    } else if (mode === "student_and_parent") {
      targetStudents = students.filter((s) => pickedStudentIds.includes(s.id));
      includeStudents = true;
      includeParents = true;
    }

    const recipientsMap = new Map();

    // 1. إضافة الطلاب المستهدفين
    if (includeStudents) {
      targetStudents.forEach((st) => {
        const rawPhone = st.whatsappPhone || st.phoneE164 || st.phone || "";
        const norm = rawPhone ? normalizePhoneE164(rawPhone, "+967") : { valid: false, e164: "" };
        const hasConsent = st.whatsappOptIn !== false;
        const key = `student_${st.id}`;
        recipientsMap.set(key, {
          recipientKey: key,
          recipientUid: st.authUid || st.id,
          recipientRole: "student",
          recipientName: st.name || "الطالب",
          studentDocId: st.id,
          studentName: st.name || "",
          phone: norm.valid ? norm.e164 : rawPhone,
          validPhone: norm.valid && hasConsent,
          skipReason: !rawPhone
            ? "رقم هاتف الطالب غير مسجل"
            : !norm.valid
              ? norm.error
              : !hasConsent
                ? "الطالب أوقف استلام رسائل واتساب"
                : "",
        });
      });
    }

    // A general notice is sent once per parent. A targeted notice keeps the child in its key.
    function addParent(p, student) {
      const firstId = Array.isArray(p.studentIds) ? p.studentIds[0] || "" : "";
      const childId = student ? student.id : firstId;
      const child = student || (childId ? students.find((s) => s.id === childId) : null);
      const key = student ? "parent_" + p.id + "_stu_" + childId : "parent_" + p.id;
      const rawPhone = p.whatsappPhone || p.phoneE164 || p.phone || "";
      const norm = rawPhone ? normalizePhoneE164(rawPhone, "+967") : { valid: false, e164: "" };
      const hasConsent = p.whatsappOptIn !== false;
      recipientsMap.set(key, {
        recipientKey: key,
        recipientUid: p.id,
        recipientRole: "parent",
        recipientName: p.name || "ولي الأمر",
        studentDocId: childId,
        studentName: child?.name || "",
        phone: norm.valid ? norm.e164 : rawPhone,
        validPhone: norm.valid && hasConsent,
        skipReason: !rawPhone
          ? "رقم هاتف ولي الأمر غير مسجل"
          : !norm.valid
            ? norm.error
            : !hasConsent
              ? "ولي الأمر لم يمنح موافقة استلام واتساب"
              : "",
      });
    }
    const selectedParents =
      mode === "parent" ? parents.filter((p) => selectedParentIds.has(p.id)) : [];
    if (mode === "parent") {
      selectedParents.forEach((p) => addParent(p));
    } else if (includeParents && ["all_parents", "all_both", "all"].includes(mode)) {
      parents.forEach((p) => addParent(p));
    } else if (includeParents) {
      for (const student of targetStudents) {
        const parent = student.parentId
          ? parentsMap[student.parentId]
          : parents.find((p) => Array.isArray(p.studentIds) && p.studentIds.includes(student.id));
        if (parent) addParent(parent, student);
      }
    }

    const recipientsList = [...recipientsMap.values()];
    const validPhones = recipientsList.filter((r) => r.validPhone);
    const invalidPhones = recipientsList.filter((r) => !r.validPhone);

    // معرّفات الطلاب للبوابة الداخلية (لضمان التوافق مع student.js و parent.js)
    const studentRecipientIds = new Set(targetStudents.map((s) => s.id));
    if (mode === "parent") {
      selectedParents.forEach((p) => {
        (p.studentIds || []).forEach((id) => studentRecipientIds.add(id));
      });
    }

    return {
      recipientsList,
      validPhones,
      invalidPhones,
      studentRecipientIds: [...studentRecipientIds],
      targetParentIds: [...selectedParentIds],
    };
  }

  function getAudienceText() {
    const mode = audienceEl?.value || "all_both";
    const subRole = targetRoleEl?.value || "both";
    const roleLabel =
      subRole === "student"
        ? "الطلاب فقط"
        : subRole === "parent"
          ? "أولياء الأمور فقط"
          : "الطلاب وأولياء الأمور";

    if (mode === "all_both" || mode === "all") return "جميع الطلاب وأولياء الأمور";
    if (mode === "all_students") return "جميع الطلاب فقط";
    if (mode === "all_parents") return "جميع أولياء الأمور فقط";
    if (mode === "class") return classEl?.value ? `صف ${classEl.value} (${roleLabel})` : "صف محدد";
    if (mode === "section") {
      if (!classEl?.value || !sectionEl?.value) return "صف وشعبة محددة";
      return `صف ${classEl.value} - شعبة ${sectionEl.value} (${roleLabel})`;
    }
    if (mode === "student") {
      const picked = notifStudentPicker.getSelectedStudents();
      return picked.length > 0
        ? `طلاب محددون (${picked.map((s) => s.name).join(" ، ")})`
        : "طالب محدد";
    }
    if (mode === "student_and_parent") {
      const picked = notifStudentPicker.getSelectedStudents();
      return picked.length > 0
        ? `الطالب وولي أمره (${picked.map((s) => s.name).join(" ، ")})`
        : "طالب وولي أمره";
    }
    if (mode === "parent") {
      const pickedP = parents.filter((p) => selectedParentIds.has(p.id));
      return pickedP.length > 0
        ? `أولياء أمور محددون (${pickedP.map((p) => p.name).join(" ، ")})`
        : "ولي أمر محدد";
    }
    return "غير محدد";
  }

  function updatePreview() {
    const channel = channelEl?.value || "both";
    const tplKey = templateEl?.value || "school_general_notice_ar";
    const tplObj = WHATSAPP_TEMPLATES[tplKey] || WHATSAPP_TEMPLATES.school_general_notice_ar;

    if ($("previewType") && typeEl) $("previewType").textContent = typeEl.value;
    if ($("previewChannelBadge")) {
      $("previewChannelBadge").textContent =
        channel === "both"
          ? "داخلي + WhatsApp"
          : channel === "whatsapp"
            ? "WhatsApp فقط"
            : "إشعار داخلي فقط";
    }
    if ($("previewTitle") && titleEl) {
      $("previewTitle").textContent = titleEl.value.trim() || "عنوان الإشعار";
    }
    if ($("previewMessage") && messageEl) {
      $("previewMessage").textContent = messageEl.value.trim() || "سيظهر نص الإشعار هنا...";
    }
    if ($("previewAudience")) {
      $("previewAudience").textContent = getAudienceText();
    }

    const { recipientsList, validPhones, invalidPhones } = resolveTargetRecipients();
    if ($("targetCount")) $("targetCount").textContent = recipientsList.length;
    if ($("validPhoneCount")) $("validPhoneCount").textContent = validPhones.length;
    if ($("invalidPhoneCount")) $("invalidPhoneCount").textContent = invalidPhones.length;

    const sampleRecipient = recipientsList[0] || {
      recipientName: "أحمد محمد",
      studentName: "عمر أحمد",
    };
    const bubbleEl = $("whatsappPreviewBubble");
    if (bubbleEl) {
      bubbleEl.textContent = tplObj.renderText({
        recipientName: sampleRecipient.recipientName,
        studentName: sampleRecipient.studentName,
        title: titleEl?.value.trim() || "عنوان الإشعار",
        message: messageEl?.value.trim() || "نص الرسالة التوضيحي...",
        schoolName: schoolCatalog.schoolName || "المدرسة",
      });
    }
  }

  function refreshVisibility() {
    const mode = audienceEl?.value || "all_both";
    const channel = channelEl?.value || "both";

    const needsClass = mode === "class" || mode === "section";
    const needsSection = mode === "section";
    const needsStudentPicker = mode === "student" || mode === "student_and_parent";
    const needsParentPicker = mode === "parent";

    $("classSectionRow")?.classList.toggle("hidden", !needsClass);
    $("sectionBox")?.classList.toggle("hidden", !needsSection);
    $("targetRoleBox")?.classList.toggle("hidden", !needsClass);
    $("studentPickerBox")?.classList.toggle("hidden", !needsStudentPicker);
    $("parentPickerBox")?.classList.toggle("hidden", !needsParentPicker);

    const usesWhatsapp = channel === "both" || channel === "whatsapp";
    $("whatsappTemplateGroup")?.classList.toggle("hidden", !usesWhatsapp);
    $("whatsappExecutionModeGroup")?.classList.toggle("hidden", !usesWhatsapp);
    $("whatsappPreviewSection")?.classList.toggle("hidden", !usesWhatsapp);

    updatePreview();
  }

  function populateClasses() {
    if (!classEl) return;
    const classes = uniqueSorted(students.map((s) => s.class));
    classEl.innerHTML = '<option value="">اختر الصف</option>';
    classes.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      classEl.appendChild(opt);
    });
  }

  function populateSections() {
    if (!sectionEl) return;
    const sections = uniqueSorted(
      students
        .filter((s) => String(s.class ?? "") === String(classEl?.value))
        .map((s) => s.section),
    );
    sectionEl.innerHTML = '<option value="">اختر الشعبة</option>';
    sections.forEach((sec) => {
      const opt = document.createElement("option");
      opt.value = sec;
      opt.textContent = sec;
      sectionEl.appendChild(opt);
    });
  }

  function renderParentsChecklist() {
    if (!parentsChecklistContainer) return;
    const qNorm = normalizeArabicText(parentSearchInput?.value || "");
    const filtered = parents.filter((p) => {
      if (!qNorm) return true;
      return (
        normalizeArabicText(p.name || "").includes(qNorm) ||
        normalizeArabicText(p.phoneE164 || p.phone || "").includes(qNorm) ||
        normalizeArabicText(p.email || "").includes(qNorm)
      );
    });

    if (filtered.length === 0) {
      parentsChecklistContainer.innerHTML = `<div class="empty" style="padding:14px;">لا يوجد أولياء أمور مطابقون للبحث.</div>`;
      return;
    }

    parentsChecklistContainer.innerHTML = "";
    filtered.slice(0, 25).forEach((p) => {
      const isChecked = selectedParentIds.has(p.id);
      const phoneStr = p.phoneE164 || p.phone || "بدون هاتف";
      const label = document.createElement("label");
      label.className = `student-option sp-option-item ${isChecked ? "selected" : ""}`;
      label.innerHTML = `
        <input type="checkbox" value="${escapeHtml(p.id)}" ${isChecked ? "checked" : ""}>
        <div class="student-option-info">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(p.name || "ولي أمر")}</strong>
            <span class="badge badge-neutral" dir="ltr">${escapeHtml(phoneStr)}</span>
          </div>
          <small style="color:var(--text-secondary);">عدد الأبناء: ${(p.studentIds || []).length}</small>
        </div>
      `;
      const cb = label.querySelector("input");
      cb.addEventListener("change", () => {
        if (cb.checked) selectedParentIds.add(p.id);
        else selectedParentIds.delete(p.id);
        renderParentsChecklist();
        updatePreview();
      });
      parentsChecklistContainer.appendChild(label);
    });
  }

  parentSearchInput?.addEventListener("input", renderParentsChecklist);

  async function loadInitialCatalogAndRecipients() {
    const [stuSnap, parSnap, catalog] = await Promise.all([
      getDocs(collection(db, "students")),
      getDocs(collection(db, "parents")),
      loadSchoolCatalog(),
    ]);

    schoolCatalog = catalog;
    students = stuSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    parents = parSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    parentsMap = {};
    parents.forEach((p) => {
      parentsMap[p.id] = p;
    });

    populateClasses();
    notifStudentPicker.setData(students, parents, null);
    renderParentsChecklist();
    updatePreview();
  }

  function clearForm() {
    if (titleEl) titleEl.value = "";
    if (typeEl) typeEl.value = "عام";
    if (channelEl) channelEl.value = "both";
    if (templateEl) templateEl.value = "school_general_notice_ar";
    if (audienceEl) audienceEl.value = "all_both";
    if (targetRoleEl) targetRoleEl.value = "both";
    if (linkEl) linkEl.value = "";
    if (classEl) classEl.value = "";
    if (sectionEl) sectionEl.innerHTML = '<option value="">اختر الشعبة</option>';
    if (messageEl) messageEl.value = "";
    notifStudentPicker.setSelectedIds([]);
    selectedParentIds.clear();
    renderParentsChecklist();
    refreshVisibility();
  }

  /**
   * تنفيذ الإرسال الآمن على دفعات (Batched Idempotent Execution)
   * يحفظ الإشعار الداخلي أولاً، ثم ينشئ سجلات التتبع في notificationDeliveries
   */
  async function sendNotification() {
    if (isSendingInProgress) return;

    const title = titleEl?.value.trim() || "";
    const message = messageEl?.value.trim() || "";
    const mode = audienceEl?.value || "all_both";
    const channel = channelEl?.value || "both";
    const targetRole = targetRoleEl?.value || "both";
    const templateName = templateEl?.value || "school_general_notice_ar";
    const whatsappMode = whatsappModeEl?.value || "dry_run";
    const link = linkEl?.value.trim() || "";

    if (!title) return showAlert("يرجى كتابة عنوان الإشعار أولاً.", "error");
    if (!message) return showAlert("يرجى كتابة نص الإشعار أولاً.", "error");
    if ((mode === "class" || mode === "section") && !classEl?.value) {
      return showAlert("يرجى اختيار الصف المستهدف.", "error");
    }
    if (mode === "section" && !sectionEl?.value) {
      return showAlert("يرجى اختيار الشعبة المستهدفة.", "error");
    }
    if (
      (mode === "student" || mode === "student_and_parent") &&
      notifStudentPicker.getSelectedIds().length === 0
    ) {
      return showAlert("يرجى اختيار طالب واحد على الأقل من أداة البحث.", "error");
    }
    if (mode === "parent" && selectedParentIds.size === 0) {
      return showAlert("يرجى اختيار ولي أمر واحد على الأقل.", "error");
    }

    const { recipientsList, validPhones, invalidPhones, studentRecipientIds, targetParentIds } =
      resolveTargetRecipients();
    if (recipientsList.length === 0) {
      return showAlert("لا يوجد مستلمون مطابقون للاستهداف المحدد.", "error");
    }

    const usesWhatsapp = channel === "both" || channel === "whatsapp";
    if (channel === "whatsapp" && validPhones.length === 0) {
      return showAlert(
        "لا يوجد أي رقم هاتف صالح وموافق عليه لإرسال WhatsApp ضمن المستلمين المحددين.",
        "error",
      );
    }

    // نافذة تأكيد الإرسال قبل التنفيذ الفعلي
    const channelLabel =
      channel === "both"
        ? "الإشعار الداخلي + خدمة WhatsApp"
        : channel === "whatsapp"
          ? "خدمة WhatsApp فقط"
          : "الإشعار الداخلي فقط";

    const confirmSummary = [
      `• العنوان: ${title}`,
      `• المستهدفون: ${getAudienceText()}`,
      `• القناة المختارة: ${channelLabel}`,
      `• إجمالي المستلمين: ${recipientsList.length} مستلم`,
      usesWhatsapp
        ? `• أرقام WhatsApp الصالحة للإرسال: ${validPhones.length} رقم (و ${invalidPhones.length} غير مسجل/متخطى)\n• وضع WhatsApp: ${whatsappMode === "dry_run" ? "وضع تجريبي آمن (Dry-Run)" : "إرسال فعلي عبر الخادم (Live)"}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const confirmed = await confirmAction({
      title: "تأكيد إرسال الإشعار",
      message: `${confirmSummary}\n\nهل تريد اعتماد وإرسال هذا الإشعار الآن؟`,
      confirmText: "نعم، اعتمد وأرسل",
      danger: false,
    });
    if (!confirmed) return;

    isSendingInProgress = true;
    const btn = $("sendBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "⏳ جارٍ حفظ الإشعار وجدولة الإرسال...";
    }

    try {
      const nowIso = new Date().toISOString();
      const pickedStudents = notifStudentPicker.getSelectedStudents();
      const firstStudent = pickedStudents[0] || null;

      // 1) حفظ الإشعار في مجموعة notifications (يستمر حتى لو فشل WhatsApp)
      const notifData = {
        title,
        message,
        type: typeEl?.value || "عام",
        channel,
        templateName: usesWhatsapp ? templateName : "",
        whatsappMode: usesWhatsapp ? whatsappMode : "none",
        audienceType: mode,
        targetRole,
        link,
        targetClass: mode === "class" || mode === "section" ? classEl.value : "",
        targetSection: mode === "section" ? sectionEl.value : "",
        targetStudentId: firstStudent ? firstStudent.id : "",
        targetStudentName: pickedStudents.map((s) => s.name).join(" ، "),
        targetParentIds,
        recipientIds: studentRecipientIds,
        readBy: [],
        targetCount: recipientsList.length,
        validWhatsappCount: usesWhatsapp ? validPhones.length : 0,
        skippedWhatsappCount: usesWhatsapp ? invalidPhones.length : 0,
        createdAt: serverTimestamp(),
        createdAtIso: nowIso,
        createdBy: auth.currentUser?.email || auth.currentUser?.phoneNumber || "",
        createdByUid: auth.currentUser?.uid || "",
      };

      const notifDocRef = await addDoc(collection(db, "notifications"), notifData);

      // 2) إذا كانت قناة الإرسال تشمل WhatsApp، ننشئ سجلات التتبع في notificationDeliveries على دفعات مع مفتاح Idempotency
      let queuedCount = 0;
      let skippedCount = 0;
      const liveDeliveryIds = [];

      if (usesWhatsapp) {
        const tplObj =
          WHATSAPP_TEMPLATES[templateName] || WHATSAPP_TEMPLATES.school_general_notice_ar;
        const CHUNK_SIZE = 400;

        for (let i = 0; i < recipientsList.length; i += CHUNK_SIZE) {
          const slice = recipientsList.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);

          slice.forEach((rec) => {
            // معرّف عملية إرسال قياسي (Idempotency Key) يمنع إرسال نفس الإشعار لنفس المستلم مرتين
            const deliveryId = `${notifDocRef.id}_${createSafeId(rec.recipientKey)}`;
            const renderedBody = tplObj.renderText({
              recipientName: rec.recipientName,
              studentName: rec.studentName,
              title,
              message,
              schoolName: schoolCatalog.schoolName || "إدارة المدرسة",
            });

            if (rec.validPhone) {
              queuedCount++;
              const isDryRun = whatsappMode === "dry_run";
              if (whatsappMode === "live") liveDeliveryIds.push(deliveryId);
              batch.set(doc(db, "notificationDeliveries", deliveryId), {
                idempotencyKey: deliveryId,
                notificationId: notifDocRef.id,
                notificationTitle: title,
                createdByUid: auth.currentUser?.uid || "",
                recipientUid: rec.recipientUid,
                recipientName: rec.recipientName,
                recipientRole: rec.recipientRole,
                studentDocId: rec.studentDocId || "",
                studentName: rec.studentName || "",
                phone: rec.phone,
                channel: "whatsapp",
                templateName,
                renderedMessage: renderedBody,
                dryRun: isDryRun,
                // في الوضع التجريبي المحاكي نسجل الحالة sent تجريبيًا دون إرسال خارجي؛ وفي الوضع الفعلي تبدأ بـ pending لتعالجها Cloud Functions
                status: isDryRun ? "sent" : "pending",
                providerMessageId: isDryRun ? `wamid.DRYRUN_${Date.now()}_${queuedCount}` : "",
                errorCode: "",
                errorMessage: isDryRun ? "وضع تجريبي محلي (لم يتم إرسال رسالة خارجية)" : "",
                retryCount: 0,
                createdAt: serverTimestamp(),
                createdAtIso: nowIso,
                sentAt: isDryRun ? nowIso : "",
                deliveredAt: "",
              });
            } else {
              skippedCount++;
              batch.set(doc(db, "notificationDeliveries", deliveryId), {
                idempotencyKey: deliveryId,
                notificationId: notifDocRef.id,
                notificationTitle: title,
                createdByUid: auth.currentUser?.uid || "",
                recipientUid: rec.recipientUid,
                recipientName: rec.recipientName,
                recipientRole: rec.recipientRole,
                studentDocId: rec.studentDocId || "",
                studentName: rec.studentName || "",
                phone: rec.phone || "",
                channel: "whatsapp",
                templateName,
                renderedMessage: "",
                dryRun: whatsappMode === "dry_run",
                status: "skipped",
                providerMessageId: "",
                errorCode: "INVALID_OR_MISSING_PHONE",
                errorMessage: rec.skipReason || "رقم الهاتف غير صالح أو غير مسجل",
                retryCount: 0,
                createdAt: serverTimestamp(),
                createdAtIso: nowIso,
                sentAt: "",
                deliveredAt: "",
              });
            }
          });

          await batch.commit();
        }

        if (whatsappMode === "live" && liveDeliveryIds.length) {
          if (btn) btn.textContent = "⏳ جارٍ إرسال رسائل WhatsApp عبر Cloudflare...";
          const dispatchResult = await dispatchWhatsAppDeliveries(liveDeliveryIds);
          console.info("Cloudflare WhatsApp dispatch:", dispatchResult);
        }
      }

      await logAuditAction({
        actionType: "إرسال إشعار",
        targetType: "notification",
        targetId: notifDocRef.id,
        description: `إرسال إشعار "${title}" عبر (${channel}) إلى ${getAudienceText()} (إجمالي: ${recipientsList.length}، واتساب مؤهل: ${queuedCount}، متخطى: ${skippedCount})`,
      });

      const successText = usesWhatsapp
        ? `تم حفظ الإشعار الداخلي بنجاح، وجدولة ${queuedCount} رسالة WhatsApp (${skippedCount} تم تخطيها لعدم صلاحية الرقم).`
        : "تم إرسال وحفظ الإشعار الداخلي بنجاح.";

      showAlert(successText, "success");
      showToast("تم تنفيذ عملية الإشعار بنجاح.", "success");
      clearForm();
      await Promise.all([loadNotifications(), loadDeliveries()]);
    } catch (error) {
      console.error("Send Notification Error:", error);
      showAlert("حدث خطأ أثناء تنفيذ الإشعار: " + translateAuthError(error), "error");
    } finally {
      isSendingInProgress = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "تأكيد وإرسال الإشعار";
      }
    }
  }

  function notificationAudience(n) {
    if (n.audienceType === "all" || n.audienceType === "all_both")
      return "جميع الطلاب وأولياء الأمور";
    if (n.audienceType === "all_students") return "جميع الطلاب فقط";
    if (n.audienceType === "all_parents") return "جميع أولياء الأمور فقط";
    if (n.audienceType === "class") return `صف ${n.targetClass || ""}`;
    if (n.audienceType === "section")
      return `صف ${n.targetClass || ""} - شعبة ${n.targetSection || ""}`;
    if (n.audienceType === "student") return n.targetStudentName || "طالب محدد";
    if (n.audienceType === "student_and_parent")
      return `الطالب وولي أمره (${n.targetStudentName || ""})`;
    if (n.audienceType === "parent") return "ولي أمر محدد";
    return "غير محدد";
  }

  async function loadNotifications() {
    const body = $("notificationsBody");
    if (!body) return;
    body.innerHTML =
      '<tr><td colspan="7" class="loading"><div class="spinner"></div>جارٍ تحميل سجل الإشعارات...</td></tr>';

    try {
      const q = query(collection(db, "notifications"), orderBy("createdAtIso", "desc"), limit(50));
      const snap = await getDocs(q);

      if (snap.empty) {
        body.innerHTML =
          '<tr><td colspan="7" class="empty">لا توجد إشعارات مسجلة حتى الآن.</td></tr>';
        return;
      }

      body.innerHTML = "";
      snap.forEach((docSnap) => {
        const n = docSnap.data();
        const readCount = Array.isArray(n.readBy) ? n.readBy.length : 0;
        const ch = n.channel || "internal";
        const chBadge =
          ch === "both"
            ? `<span class="badge badge-teal">داخلي + واتساب</span>`
            : ch === "whatsapp"
              ? `<span class="badge badge-success">واتساب فقط</span>`
              : `<span class="badge badge-neutral">داخلي</span>`;

        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>
            <strong>${escapeHtml(n.title || "بدون عنوان")}</strong>
            ${n.link ? `<div class="form-hint">الرابط: ${escapeHtml(n.link)}</div>` : ""}
          </td>
          <td>
            <span class="badge badge-info">${escapeHtml(n.type || "عام")}</span>
            <div style="margin-top:4px;">${chBadge}</div>
          </td>
          <td>
            <div>${escapeHtml(notificationAudience(n))}</div>
            <div class="form-hint">المستهدفون: ${Number(n.targetCount || (n.recipientIds || []).length)}</div>
          </td>
          <td><span class="badge badge-teal">${readCount} قراءة</span></td>
          <td>${escapeHtml(formatDate(n.createdAtIso || n.createdAt))}</td>
          <td class="message-cell" style="max-width:280px;white-space:pre-wrap;line-height:1.6;">${escapeHtml(n.message || "")}</td>
          <td class="no-print">
            <button type="button" class="btn btn-sm btn-soft-danger delete-notification-btn" data-id="${docSnap.id}">حذف</button>
          </td>
        `;
        body.appendChild(tr);

        tr.querySelector(".delete-notification-btn").addEventListener("click", async () => {
          const confirmed = await confirmAction({
            title: "حذف الإشعار",
            message: `هل أنت متأكد من حذف الإشعار: "${n.title || "بدون عنوان"}"؟`,
            confirmText: "حذف الإشعار",
          });
          if (!confirmed) return;

          try {
            await deleteDoc(doc(db, "notifications", docSnap.id));
            await logAuditAction({
              actionType: "حذف إشعار",
              targetType: "notification",
              targetId: docSnap.id,
              description: `حذف الإشعار: ${n.title || ""}`,
            });
            showAlert("تم حذف الإشعار بنجاح.", "success");
            await loadNotifications();
          } catch (error) {
            console.error("Delete Notification Error:", error);
            showAlert("حدث خطأ أثناء حذف الإشعار.", "error");
          }
        });
      });
    } catch (error) {
      console.error("Load Notifications Error:", error);
      body.innerHTML = '<tr><td colspan="7" class="empty">تعذر تحميل الإشعارات.</td></tr>';
    }
  }

  /**
   * تحميل وعرض سجل عمليات إرسال WhatsApp (notificationDeliveries)
   */
  async function loadDeliveries() {
    const tbody = $("deliveriesTableBody");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="8" class="loading"><div class="spinner"></div>جارٍ تحميل سجل عمليات إرسال WhatsApp...</td></tr>`;

    try {
      const snap = await getDocs(collection(db, "notificationDeliveries"));
      deliveries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      deliveries.sort((a, b) =>
        String(b.createdAtIso || "").localeCompare(String(a.createdAtIso || "")),
      );

      if ($("deliveriesTabCount")) $("deliveriesTabCount").textContent = deliveries.length;

      const sentCount = deliveries.filter((d) => d.status === "sent").length;
      const deliveredCount = deliveries.filter(
        (d) => d.status === "delivered" || d.status === "read",
      ).length;
      const pendingCount = deliveries.filter(
        (d) => d.status === "pending" || d.status === "processing",
      ).length;
      const failedCount = deliveries.filter(
        (d) => d.status === "failed" || d.status === "skipped",
      ).length;

      if ($("delivTotalStat")) $("delivTotalStat").textContent = deliveries.length;
      if ($("delivSentStat")) $("delivSentStat").textContent = sentCount;
      if ($("delivDeliveredStat")) $("delivDeliveredStat").textContent = deliveredCount;
      if ($("delivPendingStat")) $("delivPendingStat").textContent = pendingCount;
      if ($("delivFailedStat")) $("delivFailedStat").textContent = failedCount;

      renderFilteredDeliveries();
    } catch (err) {
      console.error("Load Deliveries Error:", err);
      tbody.innerHTML = `<tr><td colspan="8" class="empty">تعذر تحميل سجل إرسال WhatsApp.</td></tr>`;
    }
  }

  function renderFilteredDeliveries() {
    const tbody = $("deliveriesTableBody");
    if (!tbody) return;

    const stFilter = $("deliveryStatusFilter")?.value || "";
    const filtered = deliveries.filter((d) => !stFilter || d.status === stFilter);

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty">لا توجد سجلات إرسال مطابقة للفلتر المحدد.</td></tr>`;
      return;
    }

    const statusBadgeMap = {
      pending: { text: "قيد الانتظار (pending)", cls: "badge-warning" },
      processing: { text: "جارٍ الإرسال (processing)", cls: "badge-info" },
      sent: { text: "مقبولة من Meta (sent)", cls: "badge-info" },
      delivered: { text: "تم التسليم للهاتف (delivered)", cls: "badge-success" },
      read: { text: "تمت القراءة (read)", cls: "badge-success" },
      failed: { text: "فشل الإرسال (failed)", cls: "badge-error" },
      skipped: { text: "تم التخطي (skipped)", cls: "badge-neutral" },
    };

    tbody.innerHTML = "";
    filtered.slice(0, 150).forEach((d) => {
      const stMeta = statusBadgeMap[d.status] || { text: d.status || "-", cls: "badge-neutral" };
      const roleLabel = d.recipientRole === "parent" ? "ولي أمر" : "طالب";
      const isPermanentInvalid =
        d.errorCode === "INVALID_OR_MISSING_PHONE" || d.errorCode === "131026";
      const canRetry =
        d.status === "failed" && !isPermanentInvalid && Number(d.retryCount || 0) < 3;

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <strong>${escapeHtml(d.recipientName || "-")}</strong>
          <div class="form-hint">${escapeHtml(roleLabel)} — ${escapeHtml(d.notificationTitle || "")}</div>
        </td>
        <td>${escapeHtml(d.studentName || "—")}</td>
        <td dir="ltr" style="text-align:right;font-weight:700;">${escapeHtml(d.phone || "غير مسجل")}</td>
        <td>
          <div><code>${escapeHtml(d.templateName || "-")}</code></div>
          <span class="badge ${d.dryRun ? "badge-neutral" : "badge-teal"}" style="font-size:0.7rem;">
            ${d.dryRun ? "وضع تجريبي (Dry-Run)" : "إرسال فعلي (Live)"}
          </span>
        </td>
        <td><span class="badge ${stMeta.cls}">${stMeta.text}</span></td>
        <td style="max-width:220px;font-size:0.8rem;">
          ${d.providerMessageId ? `<div dir="ltr"><code>${escapeHtml(d.providerMessageId)}</code></div>` : ""}
          ${d.errorMessage ? `<div style="color:var(--status-error);">${escapeHtml(d.errorMessage)}</div>` : "—"}
        </td>
        <td>
          <div>محاولات: <strong>${Number(d.retryCount || 0)}</strong></div>
          <small style="color:var(--text-secondary);">${escapeHtml(formatDate(d.sentAt || d.createdAtIso))}</small>
        </td>
        <td class="no-print">
          ${canRetry ? `<button type="button" class="btn btn-sm btn-warning retry-single-btn" data-id="${escapeHtml(d.id)}">إعادة محاولة</button>` : `<span class="form-hint">—</span>`}
        </td>
      `;

      tr.querySelector(".retry-single-btn")?.addEventListener("click", async () => {
        try {
          await updateDoc(doc(db, "notificationDeliveries", d.id), {
            status: "pending",
            retryCount: Number(d.retryCount || 0) + 1,
            errorMessage: "تمت جدولة إعادة المحاولة بواسطة المدير",
            updatedAt: new Date().toISOString(),
          });
          await dispatchWhatsAppDeliveries([d.id]);
          showToast("تم إرسال طلب إعادة المحاولة إلى خدمة WhatsApp.", "success");
          await loadDeliveries();
        } catch (err) {
          showToast("تعذر إعادة المحاولة: " + translateAuthError(err), "error");
        }
      });

      tbody.appendChild(tr);
    });
  }

  $("deliveryStatusFilter")?.addEventListener("change", renderFilteredDeliveries);
  $("refreshDeliveriesBtn")?.addEventListener("click", loadDeliveries);

  // إعادة محاولة جميع الرسائل الفاشلة المؤهلة (الأخطاء المؤقتة فقط، دون إعادة إرسال الأرقام غير الصالحة)
  $("retryEligibleBtn")?.addEventListener("click", async () => {
    const eligible = deliveries.filter(
      (d) =>
        d.status === "failed" &&
        d.errorCode !== "INVALID_OR_MISSING_PHONE" &&
        d.errorCode !== "131026" &&
        Number(d.retryCount || 0) < 3,
    );

    if (eligible.length === 0) {
      showToast("لا توجد رسائل فاشلة مؤهلة لإعادة المحاولة حاليًا.", "info");
      return;
    }

    const ok = await confirmAction({
      title: "إعادة محاولة الرسائل المؤهلة",
      message: `تم العثور على ${eligible.length} رسالة تعثرت بسبب خطأ مؤقت وقابلة لإعادة المحاولة.\nهل تريد إعادة جدولتها للإرسال؟`,
      confirmText: "نعم، إعادة المحاولة",
      danger: false,
    });
    if (!ok) return;

    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      eligible.forEach((item) => {
        batch.update(doc(db, "notificationDeliveries", item.id), {
          status: "pending",
          retryCount: Number(item.retryCount || 0) + 1,
          updatedAt: nowIso,
        });
      });
      await batch.commit();
      await dispatchWhatsAppDeliveries(eligible.map((item) => item.id));
      showToast(`تم إرسال ${eligible.length} طلب إعادة محاولة إلى خدمة WhatsApp.`, "success");
      await loadDeliveries();
    } catch (err) {
      showToast("تعذر إعادة جدولة الرسائل: " + translateAuthError(err), "error");
    }
  });

  audienceEl?.addEventListener("change", refreshVisibility);
  channelEl?.addEventListener("change", refreshVisibility);
  templateEl?.addEventListener("change", updatePreview);
  targetRoleEl?.addEventListener("change", updatePreview);
  whatsappModeEl?.addEventListener("change", updatePreview);
  classEl?.addEventListener("change", () => {
    populateSections();
    updatePreview();
  });
  sectionEl?.addEventListener("change", updatePreview);
  titleEl?.addEventListener("input", updatePreview);
  messageEl?.addEventListener("input", updatePreview);
  $("sendBtn")?.addEventListener("click", sendNotification);
  $("clearBtn")?.addEventListener("click", clearForm);

  (async () => {
    try {
      await loadInitialCatalogAndRecipients();
      await Promise.all([loadNotifications(), loadDeliveries()]);
      refreshVisibility();
    } catch (error) {
      console.error("Init Notifications Error:", error);
      showAlert("تعذر تحميل بيانات النظام: " + translateAuthError(error), "error");
    }
  })();
}
