import { db, getSecondaryAuth } from "./firebase-config.js";
import { createUserWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  collection,
  getDocs,
  doc,
  getDoc,
  deleteField,
  writeBatch,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  escapeHtml,
  normalizeArabicText,
  COUNTRY_CALLING_CODES,
  normalizePhoneE164,
  showToast,
  confirmAction,
  exportToCsv,
  logAuditAction,
} from "./utils.js";
import { translateAuthError, checkPhoneUniqueness } from "./auth.js";
import { StudentPicker } from "./student-picker.js";

export function initParentsPage() {
  const secondaryAuth = getSecondaryAuth("ParentCreationApp");

  const parentsContainer = document.getElementById("parentsContainer");
  const parentModal = document.getElementById("parentModal");
  const parentForm = document.getElementById("parentForm");
  const modalTitle = document.getElementById("modalTitle");
  const saveBtn = document.getElementById("saveBtn");
  const searchInput = document.getElementById("searchInput");
  const message = document.getElementById("message");
  const modalMessage = document.getElementById("modalMessage");

  const parentCountryCode = document.getElementById("parentCountryCode");
  const parentWhatsappOptIn = document.getElementById("parentWhatsappOptIn");

  const totalParentsStat = document.getElementById("totalParentsStat");
  const totalLinkedStudentsStat = document.getElementById("totalLinkedStudentsStat");
  const unlinkedStudentsStat = document.getElementById("unlinkedStudentsStat");
  const syncRelationsBtn = document.getElementById("syncRelationsBtn");
  const exportParentsCsvBtn = document.getElementById("exportParentsCsvBtn");

  // عناصر نافذة نقل الطالب إلى ولي أمر آخر
  const transferChildModal = document.getElementById("transferChildModal");
  const transferChildInfoText = document.getElementById("transferChildInfoText");
  const transferTargetParentSelect = document.getElementById("transferTargetParentSelect");
  const confirmTransferBtn = document.getElementById("confirmTransferBtn");

  let allParents = [];
  let allStudents = [];
  let editingParentId = null;
  let transferringStudentId = null;
  let transferringFromParentId = null;

  if (parentCountryCode && parentCountryCode.options.length === 0) {
    COUNTRY_CALLING_CODES.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.code;
      opt.textContent = c.name;
      parentCountryCode.appendChild(opt);
    });
    parentCountryCode.value = "+967";
  }

  // تهيئة المكون الموحد للبحث واختيار الطلاب (StudentPicker)
  const studentPicker = new StudentPicker({
    container: "parentStudentPickerContainer",
    multiple: true,
    pageSize: 12,
    placeholder: "ابحث باسم الطالب أو جزء منه أو بالرقم المدرسي...",
    showParentWarning: true,
  });

  function showMessage(text, type = "info") {
    if (!message) return;
    message.textContent = text;
    message.className = `alert show ${type}`;
    message.style.display = "block";
    clearTimeout(window._parentMsgTimer);
    window._parentMsgTimer = setTimeout(() => {
      message.style.display = "none";
    }, 5000);
  }

  function showModalMessage(text, type = "error") {
    if (!modalMessage) return;
    modalMessage.textContent = text;
    modalMessage.className = `alert show ${type}`;
    modalMessage.style.display = "block";
  }

  function clearModalMessage() {
    if (!modalMessage) return;
    modalMessage.style.display = "none";
    modalMessage.textContent = "";
  }

  function closeModal() {
    if (parentModal) parentModal.classList.remove("show");
    editingParentId = null;
    clearModalMessage();
  }

  function closeTransferModal() {
    if (transferChildModal) transferChildModal.classList.remove("show");
    transferringStudentId = null;
    transferringFromParentId = null;
  }

  document.getElementById("closeTransferModalBtn")?.addEventListener("click", closeTransferModal);
  document.getElementById("cancelTransferBtn")?.addEventListener("click", closeTransferModal);
  transferChildModal?.addEventListener("click", (e) => {
    if (e.target === transferChildModal) closeTransferModal();
  });

  document.getElementById("addParentBtn")?.addEventListener("click", () => {
    editingParentId = null;
    if (modalTitle) modalTitle.textContent = "إضافة ولي أمر جديد وربطه بالأبناء";
    if (parentForm) parentForm.reset();
    if (parentCountryCode) parentCountryCode.value = "+967";
    if (parentWhatsappOptIn) parentWhatsappOptIn.checked = true;
    const emailEl = document.getElementById("parentEmail");
    if (emailEl) emailEl.readOnly = false;
    const passGroup = document.getElementById("passwordGroup");
    if (passGroup) passGroup.style.display = "block";
    if (saveBtn) saveBtn.textContent = "حفظ ولي الأمر";
    clearModalMessage();

    studentPicker.setData(allStudents, allParents, null);
    studentPicker.resetFilters();
    studentPicker.setSelectedIds([], null);

    if (parentModal) parentModal.classList.add("show");
  });

  document.getElementById("cancelBtn")?.addEventListener("click", closeModal);
  document.getElementById("closeModalX")?.addEventListener("click", closeModal);

  if (parentModal) {
    parentModal.addEventListener("click", (e) => {
      if (e.target === parentModal) closeModal();
    });
  }

  async function loadAllData() {
    if (parentsContainer) {
      parentsContainer.innerHTML = `<div class="loading" style="grid-column:1/-1;"><div class="spinner"></div>جارٍ تحميل سجلات أولياء الأمور والطلاب...</div>`;
    }
    try {
      const [studentsSnap, parentsSnap] = await Promise.all([
        getDocs(collection(db, "students")),
        getDocs(collection(db, "parents")),
      ]);

      allStudents = studentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      allStudents.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"));

      allParents = parentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      allParents.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"));

      studentPicker.setData(allStudents, allParents, editingParentId);
      updateStats();
      renderParents();
    } catch (error) {
      console.error("Load Parents Error:", error);
      if (parentsContainer) {
        parentsContainer.innerHTML = `<div class="empty" style="grid-column:1/-1;">تعذر تحميل بيانات أولياء الأمور. تحقق من صلاحيات Firestore.</div>`;
      }
    }
  }

  function updateStats() {
    if (totalParentsStat) totalParentsStat.textContent = allParents.length;
    const linkedSet = new Set();
    allParents.forEach((p) => {
      (p.studentIds || []).forEach((id) => linkedSet.add(id));
    });
    allStudents.forEach((s) => {
      if (s.parentId) linkedSet.add(s.id);
    });
    if (totalLinkedStudentsStat) totalLinkedStudentsStat.textContent = linkedSet.size;
    if (unlinkedStudentsStat) {
      const unlinked = allStudents.filter((s) => !linkedSet.has(s.id)).length;
      unlinkedStudentsStat.textContent = unlinked;
    }
  }

  if (parentForm) {
    parentForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearModalMessage();

      const name = document.getElementById("parentName")?.value.trim() || "";
      const email = document.getElementById("parentEmail")?.value.trim() || "";
      const rawPhone = document.getElementById("parentPhone")?.value.trim() || "";
      const dialCode = parentCountryCode ? parentCountryCode.value : "+967";
      const whatsappOptIn = parentWhatsappOptIn ? parentWhatsappOptIn.checked : true;
      const password = document.getElementById("parentPassword")?.value || "";
      const selectedStudents = studentPicker.getSelectedIds();

      if (!name) {
        showModalMessage("يرجى إدخال اسم ولي الأمر.");
        return;
      }
      if (!email) {
        showModalMessage("يرجى إدخال البريد الإلكتروني لولي الأمر.");
        return;
      }
      if (!editingParentId && password.length < 8) {
        showModalMessage("كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.");
        return;
      }
      if (selectedStudents.length === 0) {
        showModalMessage("يرجى اختيار طالب واحد على الأقل لربطه بحساب ولي الأمر.");
        return;
      }

      let normalizedPhoneE164 = "";
      if (rawPhone) {
        const norm = normalizePhoneE164(rawPhone, dialCode);
        if (!norm.valid) {
          showModalMessage(norm.error);
          return;
        }
        normalizedPhoneE164 = norm.e164;

        // التحقق من عدم ارتباط رقم الهاتف بحساب آخر
        const uniqueCheck = await checkPhoneUniqueness(normalizedPhoneE164, editingParentId);
        if (!uniqueCheck.isUnique) {
          showModalMessage("رقم الهاتف المدخل مرتبط بالفعل بحساب آخر في النظام ولا يمكن تكراره.");
          return;
        }
      }

      // التحقق الصريح قبل نقل أي طالب مرتبط بولي أمر آخر (عدم النقل التلقائي دون تأكيد المدير)
      const conflicts = studentPicker.getConflictingParentTransfers();
      if (conflicts.length > 0) {
        const detailsLines = conflicts
          .map(
            (c) =>
              `• الطالب "${c.student.name}" (${c.student.studentId || "-"}) مرتبط حاليًا بولي الأمر: "${c.previousParent.name}"`,
          )
          .join("\n");
        const transferConfirmed = await confirmAction({
          title: "تأكيد نقل ارتباط طلاب من أولياء أمور آخرين",
          message: `الطلاب التالون مرتبطون حاليًا بأولياء أمور آخرين:\n${detailsLines}\n\nهل تريد تأكيد نقل ارتباطهم إلى ولي الأمر "${name}"؟`,
          confirmText: "نعم، تأكيد النقل والربط",
          danger: false,
        });
        if (!transferConfirmed) {
          return;
        }
      }

      saveBtn.disabled = true;
      saveBtn.textContent = editingParentId ? "جارٍ حفظ التعديلات..." : "جارٍ إنشاء الحساب والربط...";

      try {
        if (!editingParentId) {
          await createParentAccount(
            name,
            email,
            normalizedPhoneE164,
            whatsappOptIn,
            password,
            selectedStudents,
          );
          showMessage("تم إنشاء حساب ولي الأمر وربطه بالأبناء بنجاح.", "success");
          showToast("تم إنشاء حساب ولي الأمر بنجاح.", "success");
        } else {
          await updateParentRecord(
            editingParentId,
            name,
            normalizedPhoneE164,
            whatsappOptIn,
            selectedStudents,
          );
          showMessage("تم تحديث بيانات ولي الأمر وعلاقاته الأسرية بنجاح.", "success");
          showToast("تم تحديث بيانات ولي الأمر.", "success");
        }
        closeModal();
        await loadAllData();
      } catch (error) {
        console.error("Save Parent Error:", error);
        showModalMessage(translateAuthError(error), "error");
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = editingParentId ? "حفظ التعديلات" : "حفظ ولي الأمر";
      }
    });
  }

  async function createParentAccount(
    name,
    email,
    phoneE164,
    whatsappOptIn,
    password,
    selectedStudents,
  ) {
    const result = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    const uid = result.user.uid;
    const nowIso = new Date().toISOString();

    const batch = writeBatch(db);

    // 1) إنشاء وثيقة ولي الأمر في مجموعة parents
    batch.set(doc(db, "parents", uid), {
      uid,
      name,
      email,
      phone: phoneE164,
      phoneE164,
      whatsappPhone: phoneE164,
      whatsappOptIn: Boolean(whatsappOptIn),
      studentIds: selectedStudents,
      createdAt: serverTimestamp(),
      createdAtIso: nowIso,
      updatedAt: nowIso,
    });

    // 2) إنشاء وثيقة موازية في مجموعة users لتوحيد التحقق من الأدوار
    batch.set(doc(db, "users", uid), {
      uid,
      name,
      email,
      phone: phoneE164,
      phoneE164,
      whatsappOptIn: Boolean(whatsappOptIn),
      role: "parent",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    // 3) حجز رقم الهاتف في phoneIndex لمنع تكراره
    if (phoneE164) {
      batch.set(doc(db, "phoneIndex", phoneE164), {
        uid,
        role: "parent",
        phoneE164,
        updatedAt: nowIso,
      });
    }

    // 4) تحديث سجلات الطلاب المختارين وإزالة ارتباطهم من أي ولي أمر سابق ذريًا
    selectedStudents.forEach((studentId) => {
      const st = allStudents.find((s) => s.id === studentId);
      if (st && st.parentId && st.parentId !== uid) {
        const prevParent = allParents.find((p) => p.id === st.parentId);
        if (prevParent) {
          batch.update(doc(db, "parents", prevParent.id), {
            studentIds: arrayRemove(studentId),
            updatedAt: nowIso,
          });
        }
      }
      batch.update(doc(db, "students", studentId), {
        parentId: uid,
        updatedAt: nowIso,
      });
    });

    await batch.commit();
    await secondaryAuth.signOut();

    await logAuditAction({
      actionType: "إنشاء حساب ولي أمر",
      targetType: "parent",
      targetId: uid,
      description: `إنشاء حساب ولي الأمر: ${name} (${email}) وربطه بـ ${selectedStudents.length} طالب`,
    });
  }

  async function updateParentRecord(parentId, name, phoneE164, whatsappOptIn, selectedStudents) {
    const parentRef = doc(db, "parents", parentId);
    const parentSnapshot = await getDoc(parentRef);
    if (!parentSnapshot.exists()) {
      throw new Error("لم يتم العثور على سجل ولي الأمر.");
    }

    const oldData = parentSnapshot.data();
    const oldStudents = Array.isArray(oldData.studentIds) ? oldData.studentIds : [];
    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);

    // إزالة parentId من الطلاب الذين أُلغي ربطهم
    oldStudents.forEach((studentId) => {
      if (!selectedStudents.includes(studentId)) {
        batch.update(doc(db, "students", studentId), {
          parentId: deleteField(),
          updatedAt: nowIso,
        });
      }
    });

    // إضافة parentId للطلاب المختارين وإزالة ارتباطهم من أي ولي أمر آخر ذريًا
    selectedStudents.forEach((studentId) => {
      const st = allStudents.find((s) => s.id === studentId);
      if (st && st.parentId && st.parentId !== parentId) {
        const prevParent = allParents.find((p) => p.id === st.parentId);
        if (prevParent) {
          batch.update(doc(db, "parents", prevParent.id), {
            studentIds: arrayRemove(studentId),
            updatedAt: nowIso,
          });
        }
      }
      batch.update(doc(db, "students", studentId), {
        parentId,
        updatedAt: nowIso,
      });
    });

    batch.update(parentRef, {
      name,
      phone: phoneE164,
      phoneE164,
      whatsappPhone: phoneE164,
      whatsappOptIn: Boolean(whatsappOptIn),
      studentIds: selectedStudents,
      updatedAt: nowIso,
    });

    batch.set(
      doc(db, "users", parentId),
      {
        uid: parentId,
        name,
        phone: phoneE164,
        phoneE164,
        whatsappOptIn: Boolean(whatsappOptIn),
        role: "parent",
        updatedAt: nowIso,
      },
      { merge: true },
    );

    if (phoneE164) {
      batch.set(doc(db, "phoneIndex", phoneE164), {
        uid: parentId,
        role: "parent",
        phoneE164,
        updatedAt: nowIso,
      });
    }

    await batch.commit();

    await logAuditAction({
      actionType: "تحديث بيانات ولي أمر",
      targetType: "parent",
      targetId: parentId,
      description: `تحديث بيانات وعلاقات ولي الأمر: ${name} (${selectedStudents.length} أبناء)`,
    });
  }

  /**
   * فك ارتباط ابن واحد من حساب ولي الأمر دون حذف حساب ولي الأمر أو سجل الطالب
   */
  async function unlinkSingleChildFromParent(parentId, studentId) {
    const parent = allParents.find((p) => p.id === parentId);
    const student = allStudents.find((s) => s.id === studentId);
    if (!parent || !student) return;

    const confirmed = await confirmAction({
      title: "تأكيد إزالة ابن من حساب ولي الأمر",
      message: `هل أنت متأكد من فك ارتباط الطالب "${student.name}" (${student.studentId || "-"}) من حساب ولي الأمر "${parent.name}"؟\n(لن يتم حذف سجل الطالب أو حساب ولي الأمر).`,
      confirmText: "نعم، فك الارتباط",
      danger: true,
    });
    if (!confirmed) return;

    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);

      batch.update(doc(db, "parents", parentId), {
        studentIds: arrayRemove(studentId),
        updatedAt: nowIso,
      });
      batch.update(doc(db, "students", studentId), {
        parentId: deleteField(),
        updatedAt: nowIso,
      });

      await batch.commit();

      await logAuditAction({
        actionType: "إزالة ابن من حساب ولي أمر",
        targetType: "parent_student_link",
        targetId: `${parentId}_${studentId}`,
        description: `فك ارتباط الطالب ${student.name} (${student.studentId || ""}) من ولي الأمر ${parent.name}`,
      });

      showToast(`تم فك ارتباط الطالب "${student.name}" بنجاح.`, "success");
      await loadAllData();
    } catch (err) {
      console.error("Unlink Single Child Error:", err);
      showToast("تعذر فك ارتباط الطالب: " + translateAuthError(err), "error");
    }
  }

  /**
   * فتح نافذة نقل ابن إلى ولي أمر آخر
   */
  function openTransferChildDialog(studentId, fromParentId) {
    const student = allStudents.find((s) => s.id === studentId);
    const fromParent = allParents.find((p) => p.id === fromParentId);
    if (!student) return;

    const candidateParents = allParents.filter((p) => p.id !== fromParentId);
    if (candidateParents.length === 0) {
      showToast("لا يوجد ولي أمر آخر مسجل في النظام لنقل الطالب إليه.", "warning");
      return;
    }

    transferringStudentId = studentId;
    transferringFromParentId = fromParentId;

    if (transferChildInfoText) {
      transferChildInfoText.textContent = `سيتم نقل ارتباط الطالب "${student.name}" (الرقم المدرسي: ${student.studentId || "-"}) من ولي الأمر الحالي "${fromParent?.name || "غير محدد"}" إلى ولي الأمر الجديد المختار أدناه بطريقة ذرية متزامنة.`;
    }

    if (transferTargetParentSelect) {
      transferTargetParentSelect.innerHTML = `<option value="">-- اختر ولي الأمر الجديد --</option>`;
      candidateParents.forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.name || "ولي أمر"} (${p.phoneE164 || p.phone || p.email || p.id})`;
        transferTargetParentSelect.appendChild(opt);
      });
    }

    if (transferChildModal) transferChildModal.classList.add("show");
  }

  confirmTransferBtn?.addEventListener("click", async () => {
    const targetParentId = transferTargetParentSelect?.value || "";
    if (!targetParentId) {
      showToast("يرجى اختيار ولي الأمر الجديد أولاً.", "error");
      return;
    }
    if (!transferringStudentId) return;

    const student = allStudents.find((s) => s.id === transferringStudentId);
    const fromParent = allParents.find((p) => p.id === transferringFromParentId);
    const toParent = allParents.find((p) => p.id === targetParentId);
    if (!student || !toParent) return;

    confirmTransferBtn.disabled = true;
    confirmTransferBtn.textContent = "⏳ جارٍ النقل...";

    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);

      if (fromParent) {
        batch.update(doc(db, "parents", fromParent.id), {
          studentIds: arrayRemove(student.id),
          updatedAt: nowIso,
        });
      }

      batch.update(doc(db, "parents", toParent.id), {
        studentIds: arrayUnion(student.id),
        updatedAt: nowIso,
      });

      batch.update(doc(db, "students", student.id), {
        parentId: toParent.id,
        updatedAt: nowIso,
      });

      await batch.commit();

      await logAuditAction({
        actionType: "نقل ابن إلى ولي أمر آخر",
        targetType: "parent_student_transfer",
        targetId: student.id,
        description: `نقل الطالب ${student.name} (${student.studentId || ""}) من "${fromParent?.name || "غير مرتبط"}" إلى "${toParent.name}"`,
      });

      closeTransferModal();
      showToast(
        `تم نقل الطالب "${student.name}" إلى ولي الأمر "${toParent.name}" بنجاح.`,
        "success",
      );
      await loadAllData();
    } catch (err) {
      console.error("Transfer Child Error:", err);
      showToast("حدث خطأ أثناء نقل الطالب: " + translateAuthError(err), "error");
    } finally {
      confirmTransferBtn.disabled = false;
      confirmTransferBtn.textContent = "تأكيد نقل الطالب";
    }
  });

  function renderParents() {
    if (!parentsContainer) return;
    const rawSearch = (searchInput?.value || "").trim();
    const qNorm = normalizeArabicText(rawSearch);

    // البحث الموحد: يبحث باسم ولي الأمر أو هاتفه أو بريده، وكذلك باسم أي ابن مرتبط به أو رقمه المدرسي!
    const filtered = allParents.filter((p) => {
      if (!qNorm) return true;
      const nameNorm = normalizeArabicText(p.name || "");
      const emailNorm = normalizeArabicText(p.email || "");
      const phoneNorm = normalizeArabicText(p.phoneE164 || p.phone || "");

      if (nameNorm.includes(qNorm) || emailNorm.includes(qNorm) || phoneNorm.includes(qNorm)) {
        return true;
      }

      const explicitIds = Array.isArray(p.studentIds) ? p.studentIds : [];
      const reverseIds = allStudents.filter((s) => s.parentId === p.id).map((s) => s.id);
      const mergedIds = [...new Set([...explicitIds, ...reverseIds])];

      return mergedIds.some((stId) => {
        const st = allStudents.find((s) => s.id === stId);
        if (!st) return false;
        return (
          normalizeArabicText(st.name || "").includes(qNorm) ||
          normalizeArabicText(st.studentId || "").includes(qNorm)
        );
      });
    });

    parentsContainer.innerHTML = "";

    if (filtered.length === 0) {
      parentsContainer.innerHTML = `<div class="empty" style="grid-column:1/-1;">لا توجد سجلات أولياء أمور أو أبناء مطابقة للبحث.</div>`;
      return;
    }

    filtered.forEach((parent) => {
      const card = document.createElement("div");
      card.className = "parent-card";

      const explicitIds = Array.isArray(parent.studentIds) ? parent.studentIds : [];
      const reverseIds = allStudents.filter((s) => s.parentId === parent.id).map((s) => s.id);
      const mergedStudentIds = [...new Set([...explicitIds, ...reverseIds])];

      const childrenHtml = mergedStudentIds
        .map((studentId) => {
          const student = allStudents.find((item) => item.id === studentId);
          if (!student) {
            return `<div class="child" style="color:var(--status-error);">سجل طالب محذوف (${escapeHtml(studentId)})</div>`;
          }
          return `
          <div class="child" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(student.name || "بدون اسم")}</strong>
              <span class="badge badge-neutral" style="margin-right:4px;">${escapeHtml(student.studentId || "-")}</span>
              <div style="color:var(--text-secondary);font-size:0.8rem;margin-top:2px;">
                الصف ${escapeHtml(student.class || "-")} / شعبة ${escapeHtml(student.section || "-")}
              </div>
            </div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;">
              <a href="student-profile.html?id=${encodeURIComponent(student.id)}" class="btn btn-sm btn-outline" onclick="localStorage.setItem('selectedStudentId','${escapeHtml(student.id)}')">الملف</a>
              <button type="button" class="btn btn-sm btn-outline transfer-child-btn" data-student-id="${escapeHtml(student.id)}" data-parent-id="${escapeHtml(parent.id)}" title="نقل الطالب إلى ولي أمر آخر">نقل</button>
              <button type="button" class="btn btn-sm btn-soft-danger remove-child-btn" data-student-id="${escapeHtml(student.id)}" data-parent-id="${escapeHtml(parent.id)}" title="فك ارتباط هذا الابن فقط">فك الربط</button>
            </div>
          </div>
        `;
        })
        .join("");

      const displayPhone = parent.phoneE164 || parent.phone || "";
      const waConsentBadge =
        parent.whatsappOptIn !== false
          ? `<span class="badge badge-success" style="font-size:0.72rem;">واتساب مفعل</span>`
          : `<span class="badge badge-neutral" style="font-size:0.72rem;">واتساب متوقف</span>`;

      card.innerHTML = `
        <div class="parent-header">
          <div class="stat-icon navy">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          </div>
          <div class="parent-name">
            <h3>${escapeHtml(parent.name || "بدون اسم")}</h3>
            <p>${escapeHtml(parent.email || "")}</p>
            ${displayPhone ? `<p style="font-size:0.82rem;color:var(--text-secondary);font-weight:600;">${escapeHtml(displayPhone)}</p>` : `<span class="form-hint">بدون رقم هاتف مسجل</span>`}
            <div style="margin-top:4px;">${waConsentBadge}</div>
          </div>
          <span class="badge badge-info">${mergedStudentIds.length} أبناء</span>
        </div>

        <div class="children">
          <div class="children-title">الأبناء المرتبطون بالحساب:</div>
          ${childrenHtml || `<div class="child" style="color:var(--text-secondary);">لا يوجد طلاب مرتبطون بهذا الحساب حاليًا.</div>`}
        </div>

        <div class="card-actions no-print">
          <button type="button" class="btn btn-sm btn-primary edit-btn" data-id="${parent.id}">+ إضافة / تعديل الأبناء والبيانات</button>
          <button type="button" class="btn btn-sm btn-soft-danger unlink-btn" data-id="${parent.id}">حذف ملف ولي الأمر</button>
        </div>
      `;

      card
        .querySelector(".edit-btn")
        .addEventListener("click", () => editParent(parent.id, mergedStudentIds));
      card
        .querySelector(".unlink-btn")
        .addEventListener("click", () => unlinkParent(parent.id, mergedStudentIds));

      card.querySelectorAll(".remove-child-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          unlinkSingleChildFromParent(btn.dataset.parentId, btn.dataset.studentId);
        });
      });

      card.querySelectorAll(".transfer-child-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          openTransferChildDialog(btn.dataset.studentId, btn.dataset.parentId);
        });
      });

      parentsContainer.appendChild(card);
    });
  }

  async function editParent(parentId, mergedStudentIds) {
    const parent = allParents.find((item) => item.id === parentId);
    if (!parent) return;

    editingParentId = parentId;
    if (modalTitle) modalTitle.textContent = `تعديل بيانات وأبناء ولي الأمر: ${parent.name || ""}`;

    const nameEl = document.getElementById("parentName");
    const emailEl = document.getElementById("parentEmail");
    const phoneEl = document.getElementById("parentPhone");
    const passGroup = document.getElementById("passwordGroup");

    if (nameEl) nameEl.value = parent.name || "";
    if (emailEl) {
      emailEl.value = parent.email || "";
      emailEl.readOnly = true;
    }
    if (phoneEl) phoneEl.value = parent.phoneE164 || parent.phone || "";
    if (parentWhatsappOptIn) parentWhatsappOptIn.checked = parent.whatsappOptIn !== false;
    if (passGroup) passGroup.style.display = "none";
    if (saveBtn) saveBtn.textContent = "حفظ التعديلات";

    clearModalMessage();
    studentPicker.setData(allStudents, allParents, parentId);
    studentPicker.resetFilters();
    studentPicker.setSelectedIds(mergedStudentIds || parent.studentIds || [], parentId);

    if (parentModal) parentModal.classList.add("show");
  }

  async function unlinkParent(parentId, mergedStudentIds) {
    const parent = allParents.find((item) => item.id === parentId);
    if (!parent) return;

    const confirmed = await confirmAction({
      title: "إلغاء ربط وحذف سجل ولي الأمر",
      message: `هل أنت متأكد من إلغاء ربط جميع أبناء "${parent.name || "ولي الأمر"}" وحذف ملفه من قاعدة البيانات؟\n(لن يتم حذف سجلات الطلاب أنفسهم).`,
      confirmText: "نعم، إلغاء الربط والحذف",
    });

    if (!confirmed) return;

    try {
      const batch = writeBatch(db);
      const studentIds = mergedStudentIds || parent.studentIds || [];

      studentIds.forEach((studentId) => {
        if (allStudents.some((s) => s.id === studentId)) {
          batch.update(doc(db, "students", studentId), {
            parentId: deleteField(),
            updatedAt: new Date().toISOString(),
          });
        }
      });

      batch.delete(doc(db, "parents", parentId));
      await batch.commit();

      await logAuditAction({
        actionType: "حذف وإلغاء ربط ولي أمر",
        targetType: "parent",
        targetId: parentId,
        description: `إلغاء ربط وحذف ملف ولي الأمر: ${parent.name || ""}`,
      });

      showMessage("تم إلغاء الربط وحذف السجل بنجاح.", "success");
      showToast("تم إلغاء ربط ولي الأمر بنجاح.", "success");
      await loadAllData();
    } catch (error) {
      console.error("Unlink Parent Error:", error);
      showMessage("حدث خطأ أثناء إلغاء الربط: " + translateAuthError(error), "error");
    }
  }

  if (syncRelationsBtn) {
    syncRelationsBtn.addEventListener("click", async () => {
      syncRelationsBtn.disabled = true;
      try {
        const batch = writeBatch(db);
        const nowIso = new Date().toISOString();
        let fixesCount = 0;

        const validStudentIdsSet = new Set(allStudents.map((s) => s.id));

        allParents.forEach((parent) => {
          const rawIds = Array.isArray(parent.studentIds) ? parent.studentIds : [];
          const reverseIds = allStudents.filter((s) => s.parentId === parent.id).map((s) => s.id);
          const cleanIds = [...new Set([...rawIds, ...reverseIds])].filter((id) =>
            validStudentIdsSet.has(id),
          );

          if (JSON.stringify(rawIds) !== JSON.stringify(cleanIds)) {
            batch.update(doc(db, "parents", parent.id), {
              studentIds: cleanIds,
              updatedAt: nowIso,
            });
            fixesCount++;
          }

          cleanIds.forEach((stId) => {
            const st = allStudents.find((s) => s.id === stId);
            if (st && st.parentId !== parent.id) {
              batch.update(doc(db, "students", stId), {
                parentId: parent.id,
                updatedAt: nowIso,
              });
              fixesCount++;
            }
          });
        });

        if (fixesCount > 0) {
          await batch.commit();
          await logAuditAction({
            actionType: "مزامنة العلاقات الأسرية",
            targetType: "parents_students",
            description: `فحص ومزامنة ${fixesCount} علاقة بين أولياء الأمور والطلاب`,
          });
          showToast(`تم فحص ومزامنة ${fixesCount} علاقة أسرية بنجاح.`, "success");
          await loadAllData();
        } else {
          showToast("جميع العلاقات بين أولياء الأمور والطلاب متطابقة وسليمة.", "info");
        }
      } catch (err) {
        console.error("Sync Relations Error:", err);
        showToast("تعذر تنفيذ مزامنة العلاقات.", "error");
      } finally {
        syncRelationsBtn.disabled = false;
      }
    });
  }

  if (exportParentsCsvBtn) {
    exportParentsCsvBtn.addEventListener("click", () => {
      if (allParents.length === 0) {
        showToast("لا توجد بيانات لتصديرها.", "warning");
        return;
      }
      const headers = [
        "اسم ولي الأمر",
        "البريد الإلكتروني",
        "رقم الهاتف (E.164)",
        "موافقة واتساب",
        "عدد الأبناء",
        "أسماء الأبناء",
      ];
      const rows = allParents.map((p) => {
        const ids = Array.isArray(p.studentIds) ? p.studentIds : [];
        const names = ids.map((id) => allStudents.find((s) => s.id === id)?.name || id).join(" | ");
        return [
          p.name || "",
          p.email || "",
          p.phoneE164 || p.phone || "",
          p.whatsappOptIn !== false ? "نعم" : "لا",
          ids.length,
          names,
        ];
      });
      exportToCsv("سجل_أولياء_الأمور.csv", headers, rows);
      showToast("تم تصدير سجل أولياء الأمور بنجاح.", "success");
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", renderParents);
  }

  loadAllData();
}
