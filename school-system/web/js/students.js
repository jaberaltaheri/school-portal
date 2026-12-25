import { db, getSecondaryAuth } from "./firebase-config.js";
import { createUserWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  collection,
  addDoc,
  getDocs,
  updateDoc,
  doc,
  setDoc,
  writeBatch,
  arrayUnion,
  arrayRemove,
  deleteField,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  escapeHtml,
  normalizeArabicText,
  normalizePhoneE164,
  showToast,
  confirmAction,
  exportToCsv,
  logAuditAction,
  loadSchoolCatalog,
} from "./utils.js";
import { translateAuthError, checkPhoneUniqueness } from "./auth.js";

export function initStudentsPage() {
  const studentName = document.getElementById("studentName");
  const studentIdInput = document.getElementById("studentId");
  const studentClass = document.getElementById("studentClass");
  const studentSection = document.getElementById("studentSection");
  const studentPhone = document.getElementById("studentPhone");
  const studentWhatsappOptIn = document.getElementById("studentWhatsappOptIn");
  const studentParentSelect = document.getElementById("studentParentSelect");
  const studentStatusSelect = document.getElementById("studentStatus");

  const createStudentAccount = document.getElementById("createStudentAccount");
  const studentAccountFields = document.getElementById("studentAccountFields");
  const studentEmail = document.getElementById("studentEmail");
  const studentPassword = document.getElementById("studentPassword");

  const addStudentBtn = document.getElementById("addStudentBtn");
  const cancelEditBtn = document.getElementById("cancelEditBtn");
  const formTitle = document.getElementById("formTitle");
  const messageBox = document.getElementById("message");

  const searchInput = document.getElementById("searchInput");
  const filterClassSelect = document.getElementById("filterClassSelect");
  const filterSectionSelect = document.getElementById("filterSectionSelect");
  const sortSelect = document.getElementById("sortSelect");
  const exportCsvBtn = document.getElementById("exportCsvBtn");
  const printBtn = document.getElementById("printBtn");

  const studentsTable = document.getElementById("studentsTable");
  const studentsLoadMoreWrap = document.getElementById("studentsLoadMoreWrap");
  const studentsLoadMoreBtn = document.getElementById("studentsLoadMoreBtn");
  const totalStudentsStat = document.getElementById("totalStudentsStat");
  const linkedAccountsStat = document.getElementById("linkedAccountsStat");
  const linkedParentsStat = document.getElementById("linkedParentsStat");

  let students = [],
    activeYear;
  let parentsMap = {};
  let parentsList = [];
  let editingStudentId = null;
  const PAGE_SIZE = 30;
  let visibleCount = PAGE_SIZE;

  const secondaryAuth = getSecondaryAuth("studentAccountCreator");

  function showBanner(text, type = "success") {
    if (!messageBox) return;
    messageBox.textContent = text;
    messageBox.className = `alert show ${type}`;
    messageBox.style.display = "block";
    clearTimeout(window._studentMsgTimer);
    window._studentMsgTimer = setTimeout(() => {
      messageBox.style.display = "none";
    }, 5000);
  }

  if (createStudentAccount && studentAccountFields) {
    createStudentAccount.addEventListener("change", () => {
      studentAccountFields.style.display = createStudentAccount.checked ? "block" : "none";
    });
  }

  async function loadInitialData() {
    if (studentsTable) {
      studentsTable.innerHTML = `<tr><td colspan="7" class="loading"><div class="spinner"></div>جارٍ تحميل سجلات الطلاب...</td></tr>`;
    }
    try {
      const [studentsSnap, parentsSnap, catalog] = await Promise.all([
        getDocs(collection(db, "students")),
        getDocs(collection(db, "parents")),
        loadSchoolCatalog(),
      ]);

      activeYear = catalog.academicYear;
      parentsMap = {};
      parentsList = [];
      parentsSnap.forEach((pDoc) => {
        const pData = { id: pDoc.id, ...pDoc.data() };
        parentsMap[pDoc.id] = pData;
        parentsList.push(pData);
      });

      students = [];
      studentsSnap.forEach((sDoc) => {
        students.push({
          id: sDoc.id,
          ...sDoc.data(),
        });
      });

      populateParentDropdown();
      populateFilterDropdowns(catalog);
      updateStats();
      applyFiltersAndRender();
    } catch (error) {
      console.error("Load Students Error:", error);
      showBanner("تعذر تحميل بيانات الطلاب: " + translateAuthError(error), "error");
      if (studentsTable) {
        studentsTable.innerHTML = `<tr><td colspan="7" class="empty">تعذر تحميل بيانات الطلاب. تحقق من اتصال Firebase وصلاحيات Firestore.</td></tr>`;
      }
    }
  }

  function populateParentDropdown() {
    if (!studentParentSelect) return;
    studentParentSelect.innerHTML = `<option value="">-- بدون ربط بولي أمر حاليًا --</option>`;
    parentsList
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"))
      .forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.name || "ولي أمر"} (${p.phoneE164 || p.phone || p.email || p.id})`;
        studentParentSelect.appendChild(opt);
      });
  }

  function populateFilterDropdowns(catalog) {
    const classesSet = new Set([
      ...(catalog?.classes || []),
      ...students.map((s) => String(s.class || "").trim()).filter(Boolean),
    ]);
    const sectionsSet = new Set([
      ...(catalog?.sections || []),
      ...students.map((s) => String(s.section || "").trim()).filter(Boolean),
    ]);

    const sortedClasses = [...classesSet].sort((a, b) => a.localeCompare(b, "ar"));
    const sortedSections = [...sectionsSet].sort((a, b) => a.localeCompare(b, "ar"));

    if (filterClassSelect) {
      const currentVal = filterClassSelect.value;
      filterClassSelect.innerHTML = `<option value="">جميع الصفوف</option>`;
      sortedClasses.forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        filterClassSelect.appendChild(opt);
      });
      filterClassSelect.value = currentVal;
    }

    if (filterSectionSelect) {
      const currentVal = filterSectionSelect.value;
      filterSectionSelect.innerHTML = `<option value="">جميع الشعب</option>`;
      sortedSections.forEach((s) => {
        const opt = document.createElement("option");
        opt.value = s;
        opt.textContent = s;
        filterSectionSelect.appendChild(opt);
      });
      filterSectionSelect.value = currentVal;
    }

    const classDatalist = document.getElementById("classSuggestions");
    if (classDatalist) {
      classDatalist.innerHTML = sortedClasses
        .map((c) => `<option value="${escapeHtml(c)}">`)
        .join("");
    }
    const sectionDatalist = document.getElementById("sectionSuggestions");
    if (sectionDatalist) {
      sectionDatalist.innerHTML = sortedSections
        .map((s) => `<option value="${escapeHtml(s)}">`)
        .join("");
    }
  }

  function updateStats() {
    if (totalStudentsStat) totalStudentsStat.textContent = students.length;
    if (linkedAccountsStat) {
      linkedAccountsStat.textContent = students.filter((s) => s.hasAccount || s.authUid).length;
    }
    if (linkedParentsStat) {
      linkedParentsStat.textContent = students.filter(
        (s) => s.parentId && parentsMap[s.parentId],
      ).length;
    }
  }

  function getFilteredAndSortedStudents() {
    const qNorm = normalizeArabicText(searchInput?.value || "");
    const cls = filterClassSelect?.value || "";
    const sec = filterSectionSelect?.value || "";
    const sortBy = sortSelect?.value || "name_asc";

    const filtered = students.filter((s) => {
      const matchesClass = !cls || String(s.class || "").trim() === cls;
      const matchesSection = !sec || String(s.section || "").trim() === sec;
      if (!matchesClass || !matchesSection) return false;
      if (!qNorm) return true;

      const nameNorm = normalizeArabicText(s.name || "");
      const idNorm = normalizeArabicText(s.studentId || "");
      const emailNorm = normalizeArabicText(s.email || "");
      const phoneNorm = normalizeArabicText(s.phoneE164 || s.phone || "");

      const tokens = qNorm.split(" ").filter(Boolean);
      return tokens.every(
        (tok) =>
          nameNorm.includes(tok) ||
          idNorm.includes(tok) ||
          emailNorm.includes(tok) ||
          phoneNorm.includes(tok),
      );
    });

    filtered.sort((a, b) => {
      if (sortBy === "id_asc") {
        return String(a.studentId || "").localeCompare(String(b.studentId || ""), "ar", {
          numeric: true,
        });
      }
      if (sortBy === "id_desc") {
        return String(b.studentId || "").localeCompare(String(a.studentId || ""), "ar", {
          numeric: true,
        });
      }
      if (sortBy === "class_asc") {
        return String(a.class || "").localeCompare(String(b.class || ""), "ar");
      }
      if (sortBy === "name_desc") {
        return String(b.name || "").localeCompare(String(a.name || ""), "ar");
      }
      return String(a.name || "").localeCompare(String(b.name || ""), "ar");
    });

    return filtered;
  }

  function applyFiltersAndRender(resetSlice = true) {
    if (resetSlice) visibleCount = PAGE_SIZE;
    const list = getFilteredAndSortedStudents();
    displayStudents(list);
  }

  function displayStudents(list) {
    if (!studentsTable) return;
    studentsTable.innerHTML = "";

    if (list.length === 0) {
      studentsTable.innerHTML = `
        <tr>
          <td colspan="7" class="empty">لا توجد سجلات طلاب مطابقة لمعايير البحث أو التصفية الحالية.</td>
        </tr>
      `;
      if (studentsLoadMoreWrap) studentsLoadMoreWrap.style.display = "none";
      return;
    }

    const slice = list.slice(0, visibleCount);
    const remaining = Math.max(0, list.length - slice.length);

    slice.forEach((student) => {
      const row = document.createElement("tr");
      const hasAcc = Boolean(student.hasAccount || student.authUid);
      const parentObj = student.parentId ? parentsMap[student.parentId] : null;
      const recordStatus = student.status || "active";
      const statusLabels = {
        active: { text: "منتظم", cls: "badge-success" },
        graduated: { text: "متخرج", cls: "badge-info" },
        transferred: { text: "منقول", cls: "badge-warning" },
        inactive: { text: "موقوف", cls: "badge-error" },
      };
      const stMeta = statusLabels[recordStatus] || statusLabels.active;
      const stuPhone = student.phoneE164 || student.phone || "";

      row.innerHTML = `
        <td>
          <div style="font-weight:700;color:var(--color-primary);">${escapeHtml(student.name || "-")}</div>
          ${student.email ? `<div class="form-hint" dir="ltr" style="text-align:right;">${escapeHtml(student.email)}</div>` : ""}
          ${stuPhone ? `<div class="form-hint" dir="ltr" style="text-align:right;">${escapeHtml(stuPhone)}</div>` : ""}
        </td>
        <td><span class="badge badge-neutral">${escapeHtml(student.studentId || "-")}</span></td>
        <td>${escapeHtml(student.class || "-")}</td>
        <td>${escapeHtml(student.section || "-")}</td>
        <td>
          ${
            hasAcc
              ? `<span class="badge badge-success">مرتبط بحساب دخول</span>`
              : `<span class="badge badge-warning">بدون حساب دخول</span>`
          }
          <div style="margin-top:4px;">
            <span class="badge ${stMeta.cls}">${stMeta.text}</span>
          </div>
        </td>
        <td>
          ${
            parentObj
              ? `<span class="badge badge-teal">${escapeHtml(parentObj.name || "ولي أمر")}</span>`
              : `<span class="form-hint">غير مرتبط</span>`
          }
        </td>
        <td class="no-print">
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;">
            <button type="button" class="btn btn-sm btn-outline view-profile-btn" data-id="${student.id}" title="عرض ملف الطالب التفصيلي">الملف</button>
            <button type="button" class="btn btn-sm btn-accent report-card-btn" data-id="${student.id}" title="طباعة كشف الدرجات الفردي">كشف الدرجات</button>
            <button type="button" class="btn btn-sm btn-primary edit-btn" data-id="${student.id}">تعديل</button>
            <button type="button" class="btn btn-sm btn-soft-danger delete-btn" data-id="${student.id}">حذف</button>
          </div>
        </td>
      `;

      row.querySelector(".view-profile-btn").addEventListener("click", () => {
        try {
          localStorage.setItem("selectedStudentId", student.id);
        } catch {}
        window.location.href = `student-profile.html?id=${encodeURIComponent(student.id)}`;
      });

      row.querySelector(".report-card-btn").addEventListener("click", () => {
        try {
          localStorage.setItem("selectedStudentId", student.id);
        } catch {}
        window.location.href = `student-profile.html?id=${encodeURIComponent(student.id)}&printReport=1`;
      });

      row.querySelector(".edit-btn").addEventListener("click", () => editStudent(student.id));
      row.querySelector(".delete-btn").addEventListener("click", () => deleteStudent(student.id));

      studentsTable.appendChild(row);
    });

    if (studentsLoadMoreWrap && studentsLoadMoreBtn) {
      if (remaining > 0) {
        studentsLoadMoreWrap.style.display = "block";
        studentsLoadMoreBtn.textContent = `عرض المزيد من الطلاب (متبقي ${remaining} طالب)`;
      } else {
        studentsLoadMoreWrap.style.display = "none";
      }
    }
  }

  studentsLoadMoreBtn?.addEventListener("click", () => {
    visibleCount += PAGE_SIZE;
    applyFiltersAndRender(false);
  });

  function isDuplicateSchoolId(schoolId, ignoreDocId = null) {
    const normalized = String(schoolId || "")
      .trim()
      .toLowerCase();
    return students.some(
      (s) =>
        s.id !== ignoreDocId &&
        String(s.studentId || "")
          .trim()
          .toLowerCase() === normalized,
    );
  }

  async function syncParentRelation(studentDocId, newParentId, oldParentId) {
    if (newParentId === oldParentId) return;
    const batch = writeBatch(db);
    const studentRef = doc(db, "students", studentDocId);

    if (oldParentId && parentsMap[oldParentId]) {
      batch.update(doc(db, "parents", oldParentId), {
        studentIds: arrayRemove(studentDocId),
        updatedAt: new Date().toISOString(),
      });
    }

    if (newParentId && parentsMap[newParentId]) {
      batch.update(doc(db, "parents", newParentId), {
        studentIds: arrayUnion(studentDocId),
        updatedAt: new Date().toISOString(),
      });
      batch.update(studentRef, { parentId: newParentId });
    } else {
      batch.update(studentRef, { parentId: deleteField() });
    }

    await batch.commit();
  }

  if (addStudentBtn) {
    addStudentBtn.addEventListener("click", async () => {
      const name = studentName.value.trim();
      const schoolNumber = studentIdInput.value.trim();
      const cls = studentClass.value.trim();
      const sec = studentSection.value.trim();
      const rawPhone = studentPhone ? studentPhone.value.trim() : "";
      const whatsappOptIn = studentWhatsappOptIn ? studentWhatsappOptIn.checked : true;
      const selectedParentId = studentParentSelect ? studentParentSelect.value : "";
      const recordStatus = studentStatusSelect ? studentStatusSelect.value : "active";

      if (!name || !schoolNumber || !cls || !sec) {
        showBanner(
          "يرجى تعبئة جميع الحقول الأساسية المطلوبة (الاسم، الرقم المدرسي، الصف، الشعبة).",
          "error",
        );
        return;
      }

      if (isDuplicateSchoolId(schoolNumber, editingStudentId)) {
        showBanner(
          `الرقم المدرسي (${schoolNumber}) مسجل مسبقًا لطالب آخر. يرجى إدخال رقم مدرسي فريد.`,
          "error",
        );
        studentIdInput.focus();
        return;
      }

      let normalizedPhoneE164 = "";
      if (rawPhone) {
        const norm = normalizePhoneE164(rawPhone, "+967");
        if (!norm.valid) {
          showBanner(norm.error, "error");
          studentPhone?.focus();
          return;
        }
        normalizedPhoneE164 = norm.e164;

        const existingStu = editingStudentId
          ? students.find((s) => s.id === editingStudentId)
          : null;
        const uniqueCheck = await checkPhoneUniqueness(
          normalizedPhoneE164,
          existingStu?.authUid || editingStudentId,
        );
        if (!uniqueCheck.isUnique) {
          showBanner("رقم الهاتف المدخل مرتبط بالفعل بحساب آخر في النظام.", "error");
          return;
        }
      }

      // إذا كان الطالب مرتبطًا بولي أمر آخر وتم تغيير ولي الأمر، نطلب تأكيدًا صريحًا
      if (editingStudentId) {
        const existingStu = students.find((s) => s.id === editingStudentId);
        const oldPid = existingStu?.parentId || "";
        if (oldPid && selectedParentId && oldPid !== selectedParentId && parentsMap[oldPid]) {
          const okTransfer = await confirmAction({
            title: "تأكيد نقل ارتباط الطالب إلى ولي أمر آخر",
            message: `الطالب "${name}" مرتبط حاليًا بولي الأمر "${parentsMap[oldPid].name}".\nهل تريد تأكيد نقله إلى ولي الأمر الجديد؟`,
            confirmText: "نعم، تأكيد النقل",
            danger: false,
          });
          if (!okTransfer) return;
        }
      }

      const wantsAccount = Boolean(createStudentAccount && createStudentAccount.checked);
      const email = studentEmail ? studentEmail.value.trim() : "";
      const password = studentPassword ? studentPassword.value : "";

      if (wantsAccount) {
        if (!email) {
          showBanner("يرجى إدخال البريد الإلكتروني لإنشاء حساب الدخول للطالب.", "error");
          return;
        }
        if (!password || password.length < 8) {
          showBanner("كلمة مرور حساب الطالب يجب أن تتكون من 8 أحرف على الأقل.", "error");
          return;
        }
      }

      addStudentBtn.disabled = true;
      addStudentBtn.textContent = "جارٍ الحفظ...";

      try {
        const nowIso = new Date().toISOString();

        if (editingStudentId) {
          const existingStudent = students.find((s) => s.id === editingStudentId);
          const studentRef = doc(db, "students", editingStudentId);

          if (existingStudent.class !== cls || existingStudent.section !== sec) {
            showBanner("استخدم نقل طالب في الإدارة الأكاديمية للاحتفاظ بسجل الانتقال.", "error");
            return;
          }
          await updateDoc(studentRef, {
            name,
            studentId: schoolNumber,
            phone: normalizedPhoneE164,
            phoneE164: normalizedPhoneE164,
            whatsappPhone: normalizedPhoneE164,
            whatsappOptIn: Boolean(whatsappOptIn),
            status: recordStatus,
            updatedAt: nowIso,
          });

          if (studentParentSelect) {
            await syncParentRelation(
              editingStudentId,
              selectedParentId,
              existingStudent?.parentId || "",
            );
          }

          if (wantsAccount && !existingStudent?.authUid) {
            await createAndLinkStudentAccount(
              editingStudentId,
              name,
              email,
              password,
              normalizedPhoneE164,
              whatsappOptIn,
            );
          }

          await logAuditAction({
            actionType: "تعديل بيانات طالب",
            targetType: "student",
            targetId: editingStudentId,
            description: `تعديل الطالب: ${name} (${schoolNumber})`,
          });

          showBanner("تم تحديث بيانات الطالب بنجاح.", "success");
          showToast("تم حفظ تعديلات الطالب بنجاح.", "success");
        } else {
          if (!activeYear) throw Error("تعذر تحديد العام النشط. حدّث الصفحة.");
          const newDocData = {
            yearId: activeYear,
            name,
            studentId: schoolNumber,
            class: cls,
            section: sec,
            phone: normalizedPhoneE164,
            phoneE164: normalizedPhoneE164,
            whatsappPhone: normalizedPhoneE164,
            whatsappOptIn: Boolean(whatsappOptIn),
            status: recordStatus,
            hasAccount: false,
            createdAt: serverTimestamp(),
            createdAtIso: nowIso,
            updatedAt: nowIso,
          };
          if (selectedParentId) {
            newDocData.parentId = selectedParentId;
          }

          const studentRef = await addDoc(collection(db, "students"), newDocData);

          if (selectedParentId && parentsMap[selectedParentId]) {
            await updateDoc(doc(db, "parents", selectedParentId), {
              studentIds: arrayUnion(studentRef.id),
              updatedAt: nowIso,
            });
          }

          if (wantsAccount) {
            try {
              await createAndLinkStudentAccount(
                studentRef.id,
                name,
                email,
                password,
                normalizedPhoneE164,
                whatsappOptIn,
              );
              showBanner("تمت إضافة الطالب وإنشاء حساب الدخول وربطه بنجاح.", "success");
            } catch (accountErr) {
              console.error("Account creation error:", accountErr);
              showBanner(
                "تمت إضافة سجل الطالب، ولكن تعذر إنشاء حساب الدخول: " +
                  translateAuthError(accountErr),
                "warning",
              );
            }
          } else {
            showBanner("تمت إضافة سجل الطالب بنجاح.", "success");
          }

          await logAuditAction({
            actionType: "إضافة طالب جديد",
            targetType: "student",
            targetId: studentRef.id,
            description: `إضافة الطالب: ${name} (${schoolNumber}) - ${cls}/${sec}`,
          });
        }

        clearForm();
        await loadInitialData();
      } catch (error) {
        console.error("Save Student Error:", error);
        showBanner("حدث خطأ أثناء حفظ بيانات الطالب: " + translateAuthError(error), "error");
      } finally {
        addStudentBtn.disabled = false;
        addStudentBtn.textContent = editingStudentId ? "حفظ التعديل" : "إضافة الطالب";
      }
    });
  }

  async function createAndLinkStudentAccount(
    studentDocId,
    name,
    email,
    password,
    phoneE164 = "",
    whatsappOptIn = true,
  ) {
    const userCredential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    const studentUid = userCredential.user.uid;
    const nowIso = new Date().toISOString();

    await setDoc(doc(db, "users", studentUid), {
      uid: studentUid,
      name,
      email,
      phone: phoneE164,
      phoneE164,
      whatsappOptIn: Boolean(whatsappOptIn),
      role: "student",
      studentId: studentDocId,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    if (phoneE164) {
      await setDoc(doc(db, "phoneIndex", phoneE164), {
        uid: studentUid,
        role: "student",
        studentDocId,
        phoneE164,
        updatedAt: nowIso,
      });
    }

    await updateDoc(doc(db, "students", studentDocId), {
      authUid: studentUid,
      email,
      hasAccount: true,
      updatedAt: nowIso,
    });

    await secondaryAuth.signOut();
  }

  function editStudent(id) {
    const student = students.find((item) => item.id === id);
    if (!student) return;

    studentName.value = student.name || "";
    studentIdInput.value = student.studentId || "";
    studentClass.value = student.class || "";
    studentSection.value = student.section || "";
    if (studentPhone) studentPhone.value = student.phoneE164 || student.phone || "";
    if (studentWhatsappOptIn) studentWhatsappOptIn.checked = student.whatsappOptIn !== false;
    if (studentParentSelect) studentParentSelect.value = student.parentId || "";
    if (studentStatusSelect) studentStatusSelect.value = student.status || "active";

    editingStudentId = id;
    formTitle.textContent = `تعديل بيانات الطالب: ${student.name || ""}`;
    addStudentBtn.textContent = "حفظ التعديل";
    cancelEditBtn.style.display = "inline-flex";

    const accountToggleWrapper = document.getElementById("accountToggleWrapper");
    if (student.authUid || student.hasAccount) {
      if (createStudentAccount) createStudentAccount.checked = false;
      if (studentAccountFields) studentAccountFields.style.display = "none";
      if (accountToggleWrapper) accountToggleWrapper.style.display = "none";
    } else {
      if (accountToggleWrapper) accountToggleWrapper.style.display = "block";
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function deleteStudent(id) {
    const student = students.find((item) => item.id === id);
    if (!student) return;

    const confirmed = await confirmAction({
      title: "تأكيد حذف سجل الطالب",
      message: `هل أنت متأكد من حذف سجل الطالب "${student.name}" (الرقم المدرسي: ${student.studentId || "-"})؟\nسيتم فك ارتباطه بولي الأمر إن وجد.`,
      confirmText: "نعم، حذف الطالب",
    });

    if (!confirmed) return;

    try {
      const batch = writeBatch(db);
      if (student.parentId && parentsMap[student.parentId]) {
        batch.update(doc(db, "parents", student.parentId), {
          studentIds: arrayRemove(id),
          updatedAt: new Date().toISOString(),
        });
      }
      if (student.phoneE164) {
        batch.delete(doc(db, "phoneIndex", student.phoneE164));
      }
      batch.delete(doc(db, "students", id));
      await batch.commit();

      await logAuditAction({
        actionType: "حذف طالب",
        targetType: "student",
        targetId: id,
        description: `حذف الطالب: ${student.name} (${student.studentId || ""})`,
      });

      showBanner("تم حذف سجل الطالب بنجاح.", "success");
      showToast("تم حذف الطالب.", "success");
      if (editingStudentId === id) clearForm();
      await loadInitialData();
    } catch (error) {
      console.error("Delete Student Error:", error);
      showBanner("حدث خطأ أثناء حذف الطالب: " + translateAuthError(error), "error");
    }
  }

  function clearForm() {
    studentName.value = "";
    studentIdInput.value = "";
    studentClass.value = "";
    studentSection.value = "";
    if (studentPhone) studentPhone.value = "";
    if (studentWhatsappOptIn) studentWhatsappOptIn.checked = true;
    if (studentParentSelect) studentParentSelect.value = "";
    if (studentStatusSelect) studentStatusSelect.value = "active";

    if (createStudentAccount) createStudentAccount.checked = false;
    if (studentAccountFields) studentAccountFields.style.display = "none";
    const accountToggleWrapper = document.getElementById("accountToggleWrapper");
    if (accountToggleWrapper) accountToggleWrapper.style.display = "block";
    if (studentEmail) studentEmail.value = "";
    if (studentPassword) studentPassword.value = "";

    editingStudentId = null;
    formTitle.textContent = "إضافة طالب جديد";
    addStudentBtn.textContent = "إضافة الطالب";
    cancelEditBtn.style.display = "none";
  }

  if (cancelEditBtn) {
    cancelEditBtn.addEventListener("click", clearForm);
  }

  if (searchInput) searchInput.addEventListener("input", () => applyFiltersAndRender(true));
  if (filterClassSelect)
    filterClassSelect.addEventListener("change", () => applyFiltersAndRender(true));
  if (filterSectionSelect)
    filterSectionSelect.addEventListener("change", () => applyFiltersAndRender(true));
  if (sortSelect) sortSelect.addEventListener("change", () => applyFiltersAndRender(true));

  if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", () => {
      const list = getFilteredAndSortedStudents();
      if (list.length === 0) {
        showToast("لا توجد بيانات طلاب لتصديرها.", "warning");
        return;
      }
      const headers = [
        "الاسم الكامل",
        "الرقم المدرسي",
        "الصف",
        "الشعبة",
        "رقم الهاتف",
        "البريد الإلكتروني",
        "حالة الحساب",
        "ولي الأمر",
      ];
      const rows = list.map((s) => [
        s.name || "",
        s.studentId || "",
        s.class || "",
        s.section || "",
        s.phoneE164 || s.phone || "",
        s.email || "",
        s.hasAccount || s.authUid ? "مرتبط بحساب" : "بدون حساب",
        s.parentId && parentsMap[s.parentId] ? parentsMap[s.parentId].name : "غير مرتبط",
      ]);
      exportToCsv("سجل_الطلاب.csv", headers, rows);
      showToast("تم تصدير قائمة الطلاب إلى ملف CSV بنجاح.", "success");
    });
  }

  if (printBtn) {
    printBtn.addEventListener("click", () => window.print());
  }

  loadInitialData();
}
