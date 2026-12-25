import {
  M,
  escapeHtml,
  formatDate,
  formatNumber,
  normalizePhoneE164,
  getGradeEvaluation,
  calculateAttendanceSummary,
  loadSchoolCatalog,
  showToast,
} from "./utils.js";
import { schoolDays } from "./academic-api.js";
import { showFamily, scopeYears } from "./family.js";
import { loadInbox } from "./notification-inbox.js";
import { db } from "./firebase-config.js";
import {
  doc,
  getDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  arrayUnion,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

import { performSignOut, updateCurrentUserPassword, translateAuthError } from "./auth.js";
import { openStudentReportCardModal } from "./report-card.js";

/**
 * التحقق مما إذا كان الإشعار موجهًا لطالب معين (سواء عبر recipientIds أو الاستهداف العام/الصف/الشعبة)
 */
export function isNotificationForStudent(notif, studentDocId, studentData = {}) {
  if (!notif) return false;
  // إذا كان الإشعار موجهًا عبر قناة واتساب فقط دون الإشعار الداخلي، لا نعرضه في صندوق الإشعارات الداخلي
  if (notif.channel === "whatsapp") return false;

  const sDocId = String(studentDocId || "").trim();
  const sSchoolNum = String(studentData?.studentId || "").trim();
  const sClass = String(studentData?.class || "").trim();
  const sSection = String(studentData?.section || "").trim();

  if (Array.isArray(notif.recipientIds)) {
    if (sDocId && notif.recipientIds.includes(sDocId)) return true;
    if (sSchoolNum && notif.recipientIds.includes(sSchoolNum)) return true;
  }

  const mode = String(notif.audienceType || "").trim();
  if (mode === "all" || mode === "all_students" || mode === "all_both") return true;
  if (mode === "class" && sClass && String(notif.targetClass || "").trim() === sClass) {
    return true;
  }
  if (
    mode === "section" &&
    sClass &&
    sSection &&
    String(notif.targetClass || "").trim() === sClass &&
    String(notif.targetSection || "").trim() === sSection
  ) {
    return true;
  }
  if (
    (mode === "student" || mode === "student_and_parent") &&
    notif.targetStudentId &&
    (notif.targetStudentId === sDocId || notif.targetStudentId === sSchoolNum)
  ) {
    return true;
  }

  return false;
}

/**
 * تهيئة لوحة الطالب (student-dashboard.html)
 */
export async function initStudentDashboard(identity) {
  const loadingEl = document.getElementById("loading");
  const errorBox = document.getElementById("error");
  const logoutBtn = document.getElementById("logoutBtn");

  const filterTermSelect = document.getElementById("studentTermFilter");
  const filterSubjectSelect = document.getElementById("studentSubjectFilter");
  const topPrintReportBtn = document.getElementById("studentPrintReportCardBtn");
  const sectionPrintReportBtn = document.getElementById("studentGradesReportCardBtn");

  let allStudentGrades = [];
  let gradingPolicy = null;
  let schoolCatalog = {};
  let currentStudentData = {};

  function showError(message) {
    if (loadingEl) loadingEl.style.display = "none";
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.className = "alert show error";
      errorBox.style.display = "block";
    }
  }

  function hideError() {
    if (errorBox) {
      errorBox.style.display = "none";
      errorBox.textContent = "";
    }
  }

  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => performSignOut("index.html"));
  }

  const studentDocId = identity?.studentDocId || sessionStorage.getItem("studentDocId");
  if (!studentDocId) {
    showError("لم يتم العثور على معرّف سجل الطالب المرتبط بهذا الحساب. يرجى مراجعة إدارة المدرسة.");
    return;
  }

  try {
    hideError();
    let student = null;
    try {
      const [studentSnapshot, catalog] = await Promise.all([
        getDoc(doc(db, "students", studentDocId)),
        loadSchoolCatalog(),
      ]);
      schoolCatalog = catalog;
      gradingPolicy = catalog.gradingPolicy;
      if (studentSnapshot.exists()) {
        student = studentSnapshot.data();
        try {
          sessionStorage.setItem("sms_stu_profile_" + studentDocId, JSON.stringify(student));
        } catch {}
      }
    } catch (offlineErr) {
      console.warn("Offline student profile fallback:", offlineErr);
    }

    if (!student) {
      try {
        const cached = sessionStorage.getItem("sms_stu_profile_" + studentDocId);
        if (cached) student = JSON.parse(cached);
      } catch {}
    }

    if (!student) {
      showError("لم يتم العثور على ملف الطالب في قاعدة البيانات.");
      return;
    }
    currentStudentData = student;
    showFamily(studentDocId);

    if (student.authUid && student.authUid !== identity.uid) {
      await performSignOut("index.html");
      return;
    }

    // التحكم في إظهار زر طباعة كشف الدرجات وفق سياسة المدرسة
    if (schoolCatalog.allowStudentReportCardPrint === false) {
      if (topPrintReportBtn) topPrintReportBtn.style.display = "none";
      if (sectionPrintReportBtn) sectionPrintReportBtn.style.display = "none";
    } else {
      const triggerStudentReportCard = () => {
        openStudentReportCardModal({
          student: currentStudentData,
          grades: allStudentGrades,
          catalog: {
            ...schoolCatalog,
            academicYear:
              document.getElementById("studentYear")?.value || schoolCatalog.academicYear,
          },
          initialPeriod: filterTermSelect?.value || "all",
        });
      };
      topPrintReportBtn?.addEventListener("click", triggerStudentReportCard);
      sectionPrintReportBtn?.addEventListener("click", triggerStudentReportCard);
    }

    const setElText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setElText("studentName", `مرحبًا بك، ${student.name || "طالبنا العزيز"}`);
    setElText("infoName", student.name || "-");
    setElText("infoStudentId", student.studentId || "-");
    setElText("infoClass", student.class || "-");
    setElText("infoSection", student.section || "-");
    setElText("infoEmail", student.email || identity.email || "-");

    const phoneInput = document.getElementById("studentPhoneInput");
    const optInCheckbox = document.getElementById("studentWhatsappOptIn");
    const noteInput = document.getElementById("studentPersonalNoteInput");
    if (phoneInput) phoneInput.value = student.phoneE164 || student.phone || "";
    if (optInCheckbox) optInCheckbox.checked = student.whatsappOptIn !== false;
    if (noteInput) noteInput.value = student.personalNote || "";

    if (loadingEl) loadingEl.style.display = "none";

    await Promise.allSettled([
      loadStudentGrades(studentDocId),
      loadStudentAttendance(studentDocId),
      loadStudentNotifications(studentDocId, identity.uid, currentStudentData),
    ]);
  } catch (error) {
    console.error("Student Dashboard Error:", error);
    showError("حدث خطأ أثناء تحميل بيانات الطالب الأساسية: " + translateAuthError(error));
  }

  async function loadStudentGrades(studentId) {
    const body = document.getElementById("gradesBody");
    try {
      try {
        const gradesQuery = query(collection(db, "grades"), where("studentId", "==", studentId));
        const snapshot = await getDocs(gradesQuery);
        allStudentGrades = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((g) => !g.voided);
        if (allStudentGrades.length > 0) {
          try {
            sessionStorage.setItem("sms_stu_grades_" + studentId, JSON.stringify(allStudentGrades));
          } catch {}
        }
      } catch {
        try {
          allStudentGrades = JSON.parse(
            sessionStorage.getItem("sms_stu_grades_" + studentId) || "[]",
          );
        } catch {
          allStudentGrades = [];
        }
      }

      scopeYears(
        "studentYear",
        allStudentGrades,
        schoolCatalog.academicYear,
        renderFilteredStudentGrades,
      );
      for (const t of new Set(allStudentGrades.map((g) => g.termId).filter(Boolean)))
        if (![...filterTermSelect.options].some((o) => o.value === t))
          filterTermSelect.add(new Option(t, t));
      if (filterSubjectSelect) {
        const subjects = [
          ...new Set(allStudentGrades.map((g) => g.subject || g.subjectName).filter(Boolean)),
        ].sort((a, b) => String(a).localeCompare(String(b), "ar"));
        filterSubjectSelect.innerHTML = `<option value="">جميع المواد الدراسية</option>`;
        subjects.forEach((sub) => {
          const opt = document.createElement("option");
          opt.value = sub;
          opt.textContent = sub;
          filterSubjectSelect.appendChild(opt);
        });
      }

      renderFilteredStudentGrades();
    } catch (err) {
      console.error("Load Student Grades Error:", err);
      if (body) {
        body.innerHTML = `<tr><td colspan="7" class="empty">تعذر تحميل سجل الدرجات حاليًا.</td></tr>`;
      }
    }
  }

  function renderFilteredStudentGrades() {
    const body = document.getElementById("gradesBody");
    if (!body) return;

    const termFilter = filterTermSelect?.value || "";
    const subFilter = filterSubjectSelect?.value || "";

    const filtered = allStudentGrades.filter((g) => {
      const gTerm = g.termId || "الفصل الدراسي الأول";
      const gSub = g.subject || g.subjectName || "";
      const matchTerm = !termFilter || gTerm === termFilter;
      const matchSub = !subFilter || gSub === subFilter;
      return (
        matchTerm &&
        matchSub &&
        (g.yearId || "أرشيف بلا سنة") === document.getElementById("studentYear").value
      );
    });

    body.innerHTML = "";

    const gradeTotals = M.grades(filtered);
    let count = 0;

    filtered.forEach((grade) => {
      const rawScore = grade.grade ?? grade.score;
      const rawMax = grade.maxGrade ?? grade.maxScore;
      const isRecorded =
        rawScore !== undefined && rawScore !== null && String(rawScore).trim() !== "";
      const value = isRecorded ? Number(rawScore) : null;
      const max =
        rawMax !== undefined && rawMax !== null && Number(rawMax) > 0 ? Number(rawMax) : null;

      let percentText = "—";
      let evaluation = { text: "غير مرصود", badgeClass: "badge-neutral" };

      if (isRecorded && value !== null && !Number.isNaN(value) && max !== null) {
        const percent = (value / max) * 100;

        count++;
        percentText = `${percent.toFixed(1)}%`;
        evaluation = getGradeEvaluation(percent, gradingPolicy);
      }

      const examLabel = grade.examType || grade.assessmentType || grade.type || "-";
      const subjectLabel = grade.subject || grade.subjectName || "-";
      const termLabel = grade.termId || "الفصل الدراسي الأول";

      const row = document.createElement("tr");
      row.innerHTML = `
        <td><strong>${escapeHtml(subjectLabel)}</strong></td>
        <td>${escapeHtml(examLabel)}</td>
        <td><span class="badge badge-neutral">${escapeHtml(termLabel)}</span></td>
        <td><strong>${isRecorded ? formatNumber(value) : "غير مرصود"}</strong></td>
        <td>${max !== null ? formatNumber(max) : "—"}</td>
        <td><strong>${percentText}</strong></td>
        <td><span class="badge ${evaluation.badgeClass}">${escapeHtml(evaluation.text)}</span></td>
      `;
      body.appendChild(row);
    });

    if (filtered.length === 0) {
      body.innerHTML = `
        <tr>
          <td colspan="7" class="empty">لا توجد درجات مسجلة مطابقة للاختيار الحالي.</td>
        </tr>
      `;
    }

    const gradesCountEl = document.getElementById("gradesCount");
    const gradesAverageEl = document.getElementById("gradesAverage");
    if (gradesCountEl) gradesCountEl.textContent = count;
    if (gradesAverageEl) {
      gradesAverageEl.textContent = M.format(gradeTotals.average);
    }
  }

  if (filterTermSelect) filterTermSelect.addEventListener("change", renderFilteredStudentGrades);
  if (filterSubjectSelect)
    filterSubjectSelect.addEventListener("change", renderFilteredStudentGrades);

  async function loadStudentAttendance(studentId) {
    const body = document.getElementById("attendanceBody");
    try {
      let records = [];
      try {
        const attendanceQuery = query(
          collection(db, "attendance"),
          where("studentId", "==", studentId),
        );
        const snapshot = await getDocs(attendanceQuery);
        records = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (records.length > 0) {
          try {
            sessionStorage.setItem("sms_stu_att_" + studentId, JSON.stringify(records));
          } catch {}
        }
      } catch {
        try {
          records = JSON.parse(sessionStorage.getItem("sms_stu_att_" + studentId) || "[]");
        } catch {}
      }
      records.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

      const fullAttendance = await schoolDays(records);
      scopeYears("attYear", fullAttendance, schoolCatalog.academicYear, renderAttendance);
      function renderAttendance() {
        records = fullAttendance.filter(
          (g) => (g.yearId || "أرشيف بلا سنة") === document.getElementById("attYear").value,
        );
        const summary = calculateAttendanceSummary(records);
        records = summary.records;

        const setEl = (id, v) => {
          const el = document.getElementById(id);
          if (el) el.textContent = v;
        };
        setEl("presentCount", summary.present);
        setEl("studentExcusedRate", M.format(summary.excusedRate));
        setEl("absenceRateStat", M.format(summary.absenceRate));
        setEl("absentCount", summary.absent);
        setEl("lateCount", summary.late);
        setEl("excusedCount", summary.excused);
        setEl("attendanceRateStat", M.format(summary.attendanceRate));

        if (!body) return;
        body.innerHTML = "";

        if (records.length === 0) {
          body.innerHTML = `<tr><td colspan="3" class="empty">لا توجد سجلات حضور مسجلة حتى الآن.</td></tr>`;
          return;
        }

        records.forEach((attendance) => {
          const status = String(attendance.status || "").trim();
          let badgeClass = "badge-success";
          if (status === "غائب" || status.toLowerCase() === "absent") badgeClass = "badge-error";
          else if (status === "متأخر" || status.toLowerCase() === "late")
            badgeClass = "badge-warning";
          else if (status === "مبرر" || status.toLowerCase() === "excused")
            badgeClass = "badge-info";

          const row = document.createElement("tr");
          row.innerHTML = `
          <td><strong>${escapeHtml(attendance.date || "-")}</strong></td>
          <td><span class="badge ${badgeClass}">${escapeHtml(status || "-")}</span></td>
          <td>${escapeHtml(attendance.notes || "—")}</td>
        `;
          body.appendChild(row);
        });
      }
      renderAttendance();
    } catch (err) {
      console.error("Load Student Attendance Error:", err);
      if (body) {
        body.innerHTML = `<tr><td colspan="3" class="empty">تعذر تحميل سجل الحضور حاليًا.</td></tr>`;
      }
    }
  }

  async function loadStudentNotifications(studentId, userUid, studentData) {
    const container = document.getElementById("notificationsContainer");
    const unreadBadge = document.getElementById("unreadNotificationsBadge");
    if (!container) return;

    try {
      let allNotifs = [];
      try {
        allNotifs = await loadInbox("student", userUid, [{ id: studentId }]);
      } catch {
        allNotifs = [];
      }

      const notifications = allNotifs.filter(
        (n) =>
          (n.audienceType === "service_owner" && n.serviceOwner === userUid) ||
          isNotificationForStudent(n, studentId, studentData),
      );

      notifications.sort((a, b) => {
        const tA =
          a.createdAtIso || (a.createdAt?.toDate ? a.createdAt.toDate().toISOString() : "");
        const tB =
          b.createdAtIso || (b.createdAt?.toDate ? b.createdAt.toDate().toISOString() : "");
        return String(tB).localeCompare(String(tA));
      });

      const unreadCount = notifications.filter(
        (n) => !Array.isArray(n.readBy) || !n.readBy.includes(userUid),
      ).length;

      if (unreadBadge) {
        unreadBadge.textContent = unreadCount;
        unreadBadge.style.display = unreadCount > 0 ? "inline-flex" : "none";
      }

      container.innerHTML = "";
      if (notifications.length === 0) {
        container.innerHTML = `<div class="empty">لا توجد إشعارات واردة لك حاليًا.</div>`;
        return;
      }

      notifications.forEach((notification) => {
        const isRead = Array.isArray(notification.readBy) && notification.readBy.includes(userUid);
        const div = document.createElement("div");
        div.className = "card";
        div.style.cssText = `margin-bottom:12px;padding:16px;border-right:4px solid ${isRead ? "var(--border-color)" : "var(--color-secondary)"};background:${isRead ? "var(--bg-card)" : "#F8FAFC"};`;

        div.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:1rem;color:var(--color-primary);">${escapeHtml(notification.title || "إشعار")}</strong>
              <span class="badge badge-info">${escapeHtml(notification.type || "عام")}</span>
              ${!isRead ? `<span class="badge badge-warning">جديد</span>` : `<span class="badge badge-neutral">مقروء</span>`}
            </div>
            <small style="color:var(--text-secondary);">${escapeHtml(formatDate(notification.createdAtIso || notification.createdAt))}</small>
          </div>
          <div style="color:var(--text-primary);line-height:1.75;white-space:pre-wrap;margin-bottom:10px;">${escapeHtml(notification.message || "")}</div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            ${!isRead ? `<button type="button" class="btn btn-sm btn-outline mark-read-btn" data-id="${notification.id}">تحديد كمقروء</button>` : ""}
            ${notification.link ? `<a href="${escapeHtml(notification.link)}" class="btn btn-sm btn-primary">فتح القسم المرتبط</a>` : ""}
          </div>
        `;

        const markBtn = div.querySelector(".mark-read-btn");
        if (markBtn) {
          markBtn.addEventListener("click", async () => {
            try {
              await updateDoc(doc(db, "notifications", notification.id), {
                readBy: arrayUnion(userUid),
              });
              showToast("تم تحديث حالة الإشعار إلى مقروء.", "success");
              await loadStudentNotifications(studentId, userUid, studentData);
            } catch {
              showToast("تعذر تحديث حالة القراءة.", "error");
            }
          });
        }

        container.appendChild(div);
      });
    } catch (err) {
      console.error("Load Student Notifications Error:", err);
      container.innerHTML = `<div class="empty">لا توجد إشعارات متاحة للعرض حاليًا.</div>`;
    }
  }

  // حفظ البيانات الشخصية المسموح للطالب بتعديلها فقط (رقم التواصل E.164 / موافقة واتساب / ملاحظة)
  const savePersonalInfoBtn = document.getElementById("saveStudentPersonalBtn");
  if (savePersonalInfoBtn) {
    savePersonalInfoBtn.addEventListener("click", async () => {
      const rawPhone = document.getElementById("studentPhoneInput")?.value.trim() || "";
      const whatsappOptIn = document.getElementById("studentWhatsappOptIn")?.checked !== false;
      const personalNote = document.getElementById("studentPersonalNoteInput")?.value.trim() || "";

      let phoneToSave = "";
      if (rawPhone) {
        const norm = normalizePhoneE164(rawPhone, "+967");
        if (!norm.valid) {
          showToast(norm.error, "error");
          return;
        }
        phoneToSave = norm.e164;
      }

      savePersonalInfoBtn.disabled = true;
      try {
        await updateDoc(doc(db, "students", studentDocId), {
          phone: phoneToSave,
          personalNote,
          updatedAt: new Date().toISOString(),
        });
        currentStudentData.phone = phoneToSave;
        currentStudentData.whatsappOptIn = whatsappOptIn;
        showToast("تم حفظ بيانات التواصل الشخصية بنجاح.", "success");
      } catch (err) {
        showToast("تعذر تحديث البيانات: " + translateAuthError(err), "error");
      } finally {
        savePersonalInfoBtn.disabled = false;
      }
    });
  }

  // تغيير كلمة المرور للطالب
  const changePasswordForm = document.getElementById("studentPasswordForm");
  if (changePasswordForm) {
    changePasswordForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const curPass = document.getElementById("currentPasswordInput")?.value || "";
      const newPass = document.getElementById("newPasswordInput")?.value || "";
      const btn = document.getElementById("changePasswordBtn");
      if (btn) btn.disabled = true;
      try {
        await updateCurrentUserPassword(curPass, newPass);
        changePasswordForm.reset();
        showToast("تم تغيير كلمة المرور بنجاح.", "success");
      } catch (err) {
        showToast(translateAuthError(err), "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }
}

/**
 * تهيئة صفحة ملف الطالب التفصيلي (student-profile.html) لولي الأمر والمدير
 * مع دعم زر "طباعة كشف الدرجات" الرسمي المستقل (A4 / PDF)
 */
export async function initStudentProfilePage(identity) {
  const params = new URLSearchParams(window.location.search);
  const selectedStudentId = params.get("id") || sessionStorage.getItem("selectedStudentId");

  const studentName = document.getElementById("studentName");
  const studentNumberEl = document.getElementById("studentNumber");
  const studentClass = document.getElementById("studentClass");
  const studentSection = document.getElementById("studentSection");
  const gradesTableBody = document.getElementById("gradesTableBody");
  const gradesCount = document.getElementById("gradesCount");
  const averagePercentage = document.getElementById("averagePercentage");
  const highestPercentage = document.getElementById("highestPercentage");
  const profileTermFilter = document.getElementById("profileTermFilter");
  const errorMessage = document.getElementById("errorMessage");
  const backLink = document.getElementById("backLink");
  const logoutBtn = document.getElementById("logoutBtn");

  const printReportCardBtn = document.getElementById("printReportCardBtn");
  const openReportCardHeaderBtn = document.getElementById("openReportCardHeaderBtn");
  const printTermReportBtn = document.getElementById("printTermReportBtn");

  let loadedStudent = null;
  let loadedGrades = [];
  let loadedCatalog = {};

  if (backLink) {
    if (identity.role === "admin") {
      backLink.href = "students.html";
      backLink.textContent = "← العودة إلى إدارة الطلاب";
    } else {
      backLink.href = "parent-dashboard.html";
      backLink.textContent = "← العودة إلى بوابة ولي الأمر";
    }
  }

  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => performSignOut("index.html"));
  }

  function showError(msg) {
    if (!errorMessage) return;
    errorMessage.innerHTML = `<div class="alert show error">${escapeHtml(msg)}</div>`;
  }

  if (!selectedStudentId) {
    showError("لم يتم تحديد طالب لعرض ملفه الشخصي.");
    return;
  }

  function handleOpenReportCard() {
    if (!loadedStudent) {
      showToast("يرجى الانتظار حتى يكتمل تحميل بيانات الطالب.", "warning");
      return;
    }
    const chosenPeriod = profileTermFilter?.value || "all";
    openStudentReportCardModal({
      student: loadedStudent,
      grades: loadedGrades,
      catalog: {
        ...loadedCatalog,
        academicYear: document.getElementById("profileYear")?.value || loadedCatalog.academicYear,
      },
      initialPeriod: chosenPeriod,
    });
  }

  printReportCardBtn?.addEventListener("click", handleOpenReportCard);
  openReportCardHeaderBtn?.addEventListener("click", handleOpenReportCard);
  printTermReportBtn?.addEventListener("click", handleOpenReportCard);

  function renderProfileGradesTable() {
    if (!gradesTableBody) return;
    const period = profileTermFilter?.value || "all";
    const filtered = loadedGrades.filter((g) => {
      if ((g.yearId || "أرشيف بلا سنة") !== document.getElementById("profileYear").value)
        return false;
      if (period === "all") return true;
      return (g.termId || "الفصل الدراسي الأول") === period;
    });

    const { average, highest, count: validCount } = M.grades(filtered);
    if (gradesCount) gradesCount.textContent = validCount;
    if (averagePercentage) averagePercentage.textContent = M.format(average);
    if (highestPercentage) highestPercentage.textContent = M.format(highest);

    if (filtered.length === 0) {
      gradesTableBody.innerHTML = `<tr><td colspan="8" class="empty">لا توجد درجات مسجلة لهذا الطالب في الفترة المحددة.</td></tr>`;
      return;
    }

    gradesTableBody.innerHTML = "";
    filtered.forEach((g, idx) => {
      const rawScore = g.grade ?? g.score;
      const rawMax = g.maxGrade ?? g.maxScore;
      const isRec = rawScore !== undefined && rawScore !== null && String(rawScore).trim() !== "";
      const score = isRec ? Number(rawScore) : null;
      const maxScore =
        rawMax !== undefined && rawMax !== null && Number(rawMax) > 0 ? Number(rawMax) : null;

      let pctText = "—";
      let evalObj = { text: "غير مرصود", badgeClass: "badge-neutral" };
      if (isRec && score !== null && !Number.isNaN(score) && maxScore !== null) {
        const pct = (score / maxScore) * 100;
        pctText = `${pct.toFixed(1)}%`;
        evalObj = getGradeEvaluation(pct, loadedCatalog.gradingPolicy);
      }

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(g.subject || g.subjectName || "-")}</strong></td>
        <td>${escapeHtml(g.examType || g.assessmentType || g.type || "-")}</td>
        <td><span class="badge badge-neutral">${escapeHtml(g.termId || "الفصل الدراسي الأول")}</span></td>
        <td><strong>${isRec ? formatNumber(score) : "غير مرصود"}</strong></td>
        <td>${maxScore !== null ? formatNumber(maxScore) : "—"}</td>
        <td class="percentage"><strong>${pctText}</strong></td>
        <td class="evaluation"><span class="badge ${evalObj.badgeClass}">${escapeHtml(evalObj.text)}</span></td>
      `;
      gradesTableBody.appendChild(tr);
    });
  }

  profileTermFilter?.addEventListener("change", renderProfileGradesTable);

  try {
    const catalog = await loadSchoolCatalog();
    loadedCatalog = catalog;

    if (identity.role === "parent") {
      const parentSnapshot = await getDoc(doc(db, "parents", identity.uid));
      const parentData = parentSnapshot.exists() ? parentSnapshot.data() : {};
      const studentIds = Array.isArray(parentData.studentIds) ? parentData.studentIds : [];

      const studentSnapCheck = await getDoc(doc(db, "students", selectedStudentId));
      const isDirectParent =
        studentSnapCheck.exists() && studentSnapCheck.data().parentId === identity.uid;

      if (!studentIds.includes(selectedStudentId) && !isDirectParent) {
        showError("ليس لديك صلاحية لعرض بيانات هذا الطالب لأنه غير مرتبط بحسابك.");
        return;
      }
    }

    const studentSnapshot = await getDoc(doc(db, "students", selectedStudentId));
    if (!studentSnapshot.exists()) {
      showError("لم يتم العثور على بيانات الطالب في النظام.");
      return;
    }

    const student = { id: studentSnapshot.id, ...studentSnapshot.data() };
    loadedStudent = student;

    if (studentName) studentName.textContent = student.name || "-";
    if (studentNumberEl) studentNumberEl.textContent = student.studentId || "-";
    if (studentClass) studentClass.textContent = student.class || "-";
    if (studentSection) studentSection.textContent = student.section || "-";

    // 1. تحميل الدرجات
    try {
      const gradesSnap = await getDocs(
        query(collection(db, "grades"), where("studentId", "==", selectedStudentId)),
      );
      loadedGrades = gradesSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((g) => !g.voided);
      scopeYears("profileYear", loadedGrades, catalog.academicYear, renderProfileGradesTable);
      renderProfileGradesTable();

      // إذا طلب الرابط فتح كشف الدرجات مباشرة (?printReport=1)
      if (params.get("printReport") === "1") {
        handleOpenReportCard();
      }
    } catch (gErr) {
      console.error("Profile Grades Error:", gErr);
      if (gradesTableBody) {
        gradesTableBody.innerHTML = `<tr><td colspan="8" class="empty">تعذر تحميل الدرجات.</td></tr>`;
      }
    }

    // 2. تحميل الحضور
    const attendanceTableBody = document.getElementById("attendanceTableBody");
    try {
      const attSnap = await getDocs(
        query(collection(db, "attendance"), where("studentId", "==", selectedStudentId)),
      );
      const complete = await schoolDays(attSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      scopeYears(
        "profileAttendanceYear",
        complete,
        loadedCatalog.academicYear,
        drawProfileAttendance,
      );
      drawProfileAttendance();
      function drawProfileAttendance() {
        const attRecords = complete.filter(
          (r) =>
            (r.yearId || "أرشيف بلا سنة") ===
            document.getElementById("profileAttendanceYear").value,
        );
        if (attendanceTableBody) attendanceTableBody.replaceChildren();
        attRecords.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

        const attSummary = calculateAttendanceSummary(attRecords);
        const setEl = (id, val) => {
          const el = document.getElementById(id);
          if (el) el.textContent = val;
        };
        setEl("profileExcused", M.format(attSummary.excusedRate));
        setEl("profileUnexcused", M.format(attSummary.absenceRate));
        setEl("attendanceTotal", attSummary.total);
        setEl("attendancePresent", attSummary.present);
        setEl("attendanceAbsent", attSummary.absent);
        setEl("attendanceLate", attSummary.late);
        setEl("attendanceExcused", attSummary.excused);
        setEl("attendancePercentage", M.format(attSummary.attendanceRate));

        if (attendanceTableBody) {
          if (attSummary.total === 0) {
            attendanceTableBody.innerHTML = `<tr><td colspan="3" class="empty">لا توجد سجلات حضور لهذا الطالب حاليًا.</td></tr>`;
          } else {
            attendanceTableBody.innerHTML = "";
            attSummary.records.forEach((record) => {
              let badgeCls = "badge-success";
              if (record.status === "غائب") badgeCls = "badge-error";
              else if (record.status === "متأخر") badgeCls = "badge-warning";
              else if (record.status === "مبرر") badgeCls = "badge-info";

              const tr = document.createElement("tr");
              tr.innerHTML = `
              <td><strong>${escapeHtml(record.date || "-")}</strong></td>
              <td><span class="badge ${badgeCls}">${escapeHtml(record.status || "-")}</span></td>
              <td>${escapeHtml(record.notes || "—")}</td>
            `;
              attendanceTableBody.appendChild(tr);
            });
          }
        }
      }
    } catch (aErr) {
      console.error("Profile Attendance Error:", aErr);
      if (attendanceTableBody) {
        attendanceTableBody.innerHTML = `<tr><td colspan="3" class="empty">تعذر تحميل سجلات الحضور.</td></tr>`;
      }
    }

    // 3. تحميل الإشعارات
    const notificationsSection = document.getElementById("profileNotificationsBox");
    if (notificationsSection) {
      try {
        const allNotifs = await loadInbox(
          identity.role === "parent" ? "parent" : "student",
          identity.uid,
          [{ id: selectedStudentId }],
        );
        const notifs = allNotifs.filter((n) =>
          isNotificationForStudent(n, selectedStudentId, student),
        );
        notifs.sort((a, b) => {
          const tA =
            a.createdAtIso || (a.createdAt?.toDate ? a.createdAt.toDate().toISOString() : "");
          const tB =
            b.createdAtIso || (b.createdAt?.toDate ? b.createdAt.toDate().toISOString() : "");
          return String(tB).localeCompare(String(tA));
        });

        if (notifs.length === 0) {
          notificationsSection.innerHTML = `<div class="empty">لا توجد إشعارات مسجلة لهذا الطالب حاليًا.</div>`;
        } else {
          notificationsSection.innerHTML = "";
          notifs.forEach((n) => {
            const item = document.createElement("div");
            item.className = "card";
            item.style.cssText = "padding:14px 16px;margin-bottom:10px;background:#F8FAFC;";
            item.innerHTML = `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
                <strong>${escapeHtml(n.title || "بدون عنوان")}</strong>
                <span class="badge badge-info">${escapeHtml(n.type || "عام")}</span>
              </div>
              <div style="color:var(--text-primary);line-height:1.7;white-space:pre-wrap;margin-bottom:6px;">${escapeHtml(n.message || "")}</div>
              <div style="color:var(--text-secondary);font-size:0.78rem;">${escapeHtml(formatDate(n.createdAtIso || n.createdAt))}</div>
            `;
            notificationsSection.appendChild(item);
          });
        }
      } catch (nErr) {
        console.error("Profile Notifications Error:", nErr);
        notificationsSection.innerHTML = `<div class="empty">لا توجد إشعارات متاحة حاليًا.</div>`;
      }
    }
  } catch (error) {
    console.error("Student Profile Error:", error);
    showError("حدث خطأ أثناء تحميل ملف الطالب: " + translateAuthError(error));
  }
}
