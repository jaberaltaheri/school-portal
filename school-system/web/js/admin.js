import { call, table } from "./academic-api.js";
import {
  M,
  normalizeSubject,
  escapeHtml,
  formatDate,
  loadSchoolCatalog,
  showToast,
  logAuditAction,
} from "./utils.js";
import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  doc,
  setDoc,
  query,
  orderBy,
  limit,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

import { renderAdminFeedbackTable } from "./feedback.js";
import { performSignOut, translateAuthError } from "./auth.js";

export function initAdminDashboard() {
  const studentCountEl = document.getElementById("studentCount");
  const parentCountEl = document.getElementById("parentCount");
  const classCountEl = document.getElementById("classCount");
  const gradeCountEl = document.getElementById("gradeCount");
  const attendanceCountEl = document.getElementById("attendanceCount");
  const notificationCountEl = document.getElementById("notificationCount");
  const overallAttendanceRateEl = document.getElementById("overallAttendanceRate");
  const overallGradesAvgEl = document.getElementById("overallGradesAvg");
  const systemStatusEl = document.getElementById("systemStatus");

  const tabButtons = document.querySelectorAll("[data-admin-tab]");
  const tabPanes = document.querySelectorAll(".tab-pane");

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.adminTab;
      tabButtons.forEach((b) => b.classList.toggle("active", b.dataset.adminTab === target));
      tabPanes.forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));

      if (target === "feedback") {
        renderAdminFeedbackTable("adminFeedbackBody", {
          totalEl: document.getElementById("feedbackTotalCount"),
          avgEl: document.getElementById("feedbackAvgRating"),
        });
      } else if (target === "audit") {
        loadAuditLogs();
      } else if (target === "accounts") {
        loadAccountsDirectory();
      }
    });
  });

  document.querySelectorAll(".action-card[data-page]").forEach((card) => {
    card.addEventListener("click", () => {
      const page = card.dataset.page;
      if (page) window.location.href = page;
    });
  });

  document.querySelectorAll("#logoutBtn, .logout-trigger").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await performSignOut("login.html?role=admin");
      } catch {
        showToast("حدث خطأ أثناء تسجيل الخروج.", "error");
      }
    });
  });

  const refresh = document.querySelector("#overviewRefresh"),
    extra = document.querySelector("#overviewExtra");
  async function loadDashboardOverview() {
    refresh.disabled = true;
    try {
      const [x, catalog] = await Promise.all([call({ op: "overview" }), loadSchoolCatalog()]);
      const classes = [...new Set([...(catalog.classes || []), ...x.classes.map((v) => v.key)])];
      document.getElementById("activeSchool").textContent =
        x.school.yearId + " · " + x.school.termId;
      studentCountEl.textContent = x.students;
      parentCountEl.textContent = x.parents;
      classCountEl.textContent = classes.length;
      gradeCountEl.textContent = x.marks;
      attendanceCountEl.textContent = x.total;
      notificationCountEl.textContent = x.notifications;
      overallAttendanceRateEl.textContent = M.format(x.attendanceRate);
      overallGradesAvgEl.textContent = M.format(x.average);
      const cards = [
        ["المعلمون", x.teachers],
        ["شعب نشطة في التكليف والرصد", x.sections],
        ["طلبات جديدة", x.pending],
        ["غياب دون عذر", M.format(x.absenceRate)],
        ["غياب بعذر", M.format(x.excusedRate)],
      ];
      const bars = (title, field) =>
        "<div><h3>" +
        title +
        "</h3>" +
        x.monthly
          .map(
            (v) =>
              `<div class="chart-row"><span>${escapeHtml(v.key)}</span><meter min="0" max="100" value="${v[field] || 0}"></meter><b>${M.format(v[field])}</b></div>`,
          )
          .join("") +
        "</div>";
      extra.innerHTML =
        '<div class="ac-kpis">' +
        cards.map(([l, v]) => `<div><span>${l}</span><strong>${v}</strong></div>`).join("") +
        '</div><div class="ac-panels card">' +
        (x.monthly.length
          ? bars("الحضور الشهري", "attendanceRate") +
            bars("الأداء الشهري حسب تاريخ الرصد", "average")
          : "لم تُرصد بعد بيانات مرتبطة بهذا العام والفصل.") +
        '</div><div class="ac-panels"><div class="card"><h3>بحاجة إلى متابعة · أقل من ' +
        escapeHtml(x.threshold) +
        "% (" +
        x.supportCount +
        ")</h3>" +
        table(
          ["الطالب", "المعدل"],
          x.support.map((v) => [v.name, M.format(v.average)]),
        ) +
        '</div><div class="card"><h3>أحدث العمليات</h3>' +
        table(
          ["الإجراء", "التفاصيل"],
          x.events.map((v) => [v.actionType, v.description]),
        ) +
        "</div></div>";
      systemStatusEl.innerHTML =
        "<li>يشمل الملخص الرصد الجديد لهذا العام والفصل. تبقى السجلات القديمة في الكشوف والتقارير ولا تُنسب إلى سنة تلقائيًا.</li><li>آخر تحديث " +
        new Date().toLocaleTimeString("ar") +
        "</li>" +
        x.latest.map((e) => "<li>" + escapeHtml(e.title || "إشعار") + "</li>").join("");
      document.getElementById("classPerformanceBody").innerHTML =
        x.classes
          .map(
            (r) =>
              `<tr><td>${escapeHtml(r.key)}</td><td>${escapeHtml(r.sections.join("، "))}</td><td>${r.students}</td><td>${M.format(r.average)}</td><td>${M.format(r.attendanceRate)}</td><td><a href="students.html">إدارة الطلاب</a></td></tr>`,
          )
          .join("") || '<tr><td colspan="6">لا توجد بيانات لهذا الفصل</td></tr>';
      populateSettingsForms(
        catalog,
        classes.map((v) => ({ class: v })),
      );
    } catch (e) {
      extra.textContent = "تعذر تحديث الملخص. " + e.message;
      showToast(extra.textContent, "error");
    } finally {
      refresh.disabled = false;
    }
  }
  refresh.onclick = loadDashboardOverview;
  function populateSettingsForms(catalog, students) {
    const schoolNameInput = document.getElementById("settingSchoolName");
    const academicYearInput = document.getElementById("settingAcademicYear");
    const currentTermSelect = document.getElementById("settingCurrentTerm");
    const schoolAddressInput = document.getElementById("settingSchoolAddress");
    const schoolPhoneInput = document.getElementById("settingSchoolPhone");
    const principalNameInput = document.getElementById("settingPrincipalName");
    const reportCardNotesInput = document.getElementById("settingReportCardNotes");
    const allowStudentPrintSelect = document.getElementById("settingAllowStudentPrint");

    const exMinInput = document.getElementById("policyExcellentMin");
    const vgMinInput = document.getElementById("policyVeryGoodMin");
    const gdMinInput = document.getElementById("policyGoodMin");
    const psMinInput = document.getElementById("policyPassMin");

    if (schoolNameInput) schoolNameInput.value = catalog.schoolName || "";
    if (academicYearInput) academicYearInput.value = catalog.academicYear || "2026 / 2027";
    if (currentTermSelect) {
      if (
        catalog.currentTerm &&
        ![...currentTermSelect.options].some((o) => o.value === catalog.currentTerm)
      )
        currentTermSelect.add(new Option(catalog.currentTerm, catalog.currentTerm));
      currentTermSelect.value = catalog.currentTerm || "الفصل الدراسي الأول";
    }
    if (schoolAddressInput) schoolAddressInput.value = catalog.schoolAddress || "";
    if (schoolPhoneInput) schoolPhoneInput.value = catalog.schoolPhone || "";
    if (principalNameInput) principalNameInput.value = catalog.principalName || "";
    if (reportCardNotesInput) reportCardNotesInput.value = catalog.reportCardNotes || "";
    if (allowStudentPrintSelect)
      allowStudentPrintSelect.value =
        catalog.allowStudentReportCardPrint !== false ? "true" : "false";

    if (exMinInput) exMinInput.value = catalog.gradingPolicy?.excellentMin ?? 90;
    if (vgMinInput) vgMinInput.value = catalog.gradingPolicy?.veryGoodMin ?? 80;
    if (gdMinInput) gdMinInput.value = catalog.gradingPolicy?.goodMin ?? 70;
    if (psMinInput) psMinInput.value = catalog.gradingPolicy?.passMin ?? 60;

    const subjectsTextarea = document.getElementById("catalogSubjectsInput");
    const classesTextarea = document.getElementById("catalogClassesInput");
    const sectionsTextarea = document.getElementById("catalogSectionsInput");

    const allClasses = [
      ...new Set([...(catalog.classes || []), ...students.map((s) => s.class).filter(Boolean)]),
    ];

    if (subjectsTextarea) subjectsTextarea.value = (catalog.subjects || []).join("\n");
    if (classesTextarea) classesTextarea.value = allClasses.join("\n");
    if (sectionsTextarea) sectionsTextarea.value = (catalog.sections || ["أ", "ب", "ج"]).join("\n");
  }

  const saveGeneralSettingsBtn = document.getElementById("saveGeneralSettingsBtn");
  if (saveGeneralSettingsBtn) {
    saveGeneralSettingsBtn.addEventListener("click", async () => {
      const schoolName =
        document.getElementById("settingSchoolName")?.value.trim() ||
        "نظام إدارة شؤون الطلاب المدرسي";
      const academicYear =
        document.getElementById("settingAcademicYear")?.value.trim() || "2026 / 2027";
      const schoolAddress =
        document.getElementById("settingSchoolAddress")?.value.trim() ||
        "الجمهورية اليمنية — الإدارة المدرسية العامة";
      const schoolPhone = document.getElementById("settingSchoolPhone")?.value.trim() || "";
      const principalName =
        document.getElementById("settingPrincipalName")?.value.trim() || "مدير المدرسة";
      const reportCardNotes = document.getElementById("settingReportCardNotes")?.value.trim() || "";
      const allowStudentReportCardPrint =
        document.getElementById("settingAllowStudentPrint")?.value !== "false";

      const excellentMin = Number(document.getElementById("policyExcellentMin")?.value || 90);
      const veryGoodMin = Number(document.getElementById("policyVeryGoodMin")?.value || 80);
      const goodMin = Number(document.getElementById("policyGoodMin")?.value || 70);
      const passMin = Number(document.getElementById("policyPassMin")?.value || 60);

      if (!(
        excellentMin > veryGoodMin &&
        veryGoodMin > goodMin &&
        goodMin > passMin &&
        passMin > 0
      )) {
        showToast(
          "يرجى التأكد من تدرج حدود التقديرات بشكل منطقي (ممتاز > جيد جدًا > جيد > مقبول).",
          "error",
        );
        return;
      }

      saveGeneralSettingsBtn.disabled = true;
      try {
        await setDoc(
          doc(db, "schoolSettings", "general"),
          {
            schoolName,
            schoolAddress,
            schoolPhone,
            principalName,
            reportCardNotes,
            allowStudentReportCardPrint,
            gradingPolicy: {
              excellentMin,
              veryGoodMin,
              goodMin,
              passMin,
            },
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );

        await logAuditAction({
          actionType: "تحديث إعدادات النظام",
          targetType: "schoolSettings",
          targetId: "general",
          description: `تحديث إعدادات المدرسة (${schoolName}) وكشف الدرجات للعام ${academicYear}`,
        });

        showToast("تم حفظ إعدادات المدرسة وسياسة التقديرات وكشف الدرجات بنجاح.", "success");
      } catch (err) {
        showToast("تعذر حفظ الإعدادات: " + translateAuthError(err), "error");
      } finally {
        saveGeneralSettingsBtn.disabled = false;
      }
    });
  }

  const saveCatalogBtn = document.getElementById("saveCatalogBtn");
  if (saveCatalogBtn) {
    saveCatalogBtn.addEventListener("click", async () => {
      const parseLines = (id) =>
        (document.getElementById(id)?.value || "")
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);

      const subjects = [
        ...new Map(
          parseLines("catalogSubjectsInput").map((v) => [normalizeSubject(v), v]),
        ).values(),
      ];
      const classes = [...new Set(parseLines("catalogClassesInput"))];
      const sections = [...new Set(parseLines("catalogSectionsInput"))];

      if (subjects.length === 0) {
        showToast("يرجى إدخال مادة دراسية واحدة على الأقل.", "error");
        return;
      }

      saveCatalogBtn.disabled = true;
      try {
        await setDoc(
          doc(db, "schoolSettings", "catalog"),
          {
            subjects,
            classes,
            sections,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );

        await logAuditAction({
          actionType: "تحديث دليل المواد والصفوف",
          targetType: "schoolSettings",
          targetId: "catalog",
          description: `تحديث دليل المواد (${subjects.length} مادة) والصفوف (${classes.length} صف)`,
        });

        showToast("تم حفظ دليل المواد الدراسية والصفوف والشعب بنجاح.", "success");
      } catch (err) {
        showToast("تعذر حفظ دليل المواد والصفوف: " + translateAuthError(err), "error");
      } finally {
        saveCatalogBtn.disabled = false;
      }
    });
  }

  async function loadAccountsDirectory() {
    const tbody = document.getElementById("accountsTableBody");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" class="loading"><div class="spinner"></div>جارٍ تحميل دليل الحسابات والأدوار...</td></tr>`;

    try {
      const [usersSnap, parentsSnap] = await Promise.all([
        getDocs(collection(db, "users")),
        getDocs(collection(db, "parents")),
      ]);

      const accountsMap = new Map();

      usersSnap.forEach((uDoc) => {
        const d = uDoc.data();
        accountsMap.set(uDoc.id, {
          uid: uDoc.id,
          name: d.name || (d.role === "admin" ? "مدير النظام" : "مستخدم"),
          email: d.email || d.phoneE164 || "-",
          role: d.role || "unknown",
          linkedRef: d.studentId || "-",
          createdAt: d.createdAt || d.updatedAt || "",
        });
      });

      parentsSnap.forEach((pDoc) => {
        const d = pDoc.data();
        const existing = accountsMap.get(pDoc.id);
        accountsMap.set(pDoc.id, {
          uid: pDoc.id,
          name: d.name || existing?.name || "ولي أمر",
          email: d.email || d.phoneE164 || existing?.email || "-",
          role: "parent",
          linkedRef: `${(d.studentIds || []).length} أبناء مرتبطين`,
          createdAt: d.createdAtIso || existing?.createdAt || "",
        });
      });

      const list = [...accountsMap.values()];
      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty">لا توجد حسابات مسجلة في مجموعة users أو parents.</td></tr>`;
        return;
      }

      const roleBadge = (role) => {
        if (role === "admin") return `<span class="badge badge-error">مدير النظام (Admin)</span>`;
        if (role === "student") return `<span class="badge badge-info">طالب (Student)</span>`;
        if (role === "parent") return `<span class="badge badge-teal">ولي أمر (Parent)</span>`;
        return `<span class="badge badge-neutral">${escapeHtml(role)}</span>`;
      };

      tbody.innerHTML = "";
      list.forEach((acc) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><strong>${escapeHtml(acc.name)}</strong></td>
          <td dir="ltr" style="text-align:right;">${escapeHtml(acc.email)}</td>
          <td>${roleBadge(acc.role)}</td>
          <td><code style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(acc.uid)}</code></td>
          <td>${escapeHtml(acc.linkedRef)}</td>
        `;
        tbody.appendChild(tr);
      });
    } catch (error) {
      console.error("Load Accounts Error:", error);
      tbody.innerHTML = `<tr><td colspan="5" class="empty">تعذر تحميل دليل الحسابات.</td></tr>`;
    }
  }

  async function loadAuditLogs() {
    const tbody = document.getElementById("auditLogsBody");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" class="loading"><div class="spinner"></div>جارٍ تحميل سجل العمليات الإدارية...</td></tr>`;

    try {
      const q = query(collection(db, "auditLogs"), orderBy("createdAtIso", "desc"), limit(60));
      const snap = await getDocs(q);

      if (snap.empty) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty">لا توجد عمليات مسجلة في سجل التدقيق حتى الآن. ستظهر هنا جميع عمليات الإضافة والتعديل والحذف التي ينفذها المدير.</td></tr>`;
        return;
      }

      tbody.innerHTML = "";
      snap.forEach((docSnap) => {
        const log = docSnap.data();
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><strong>${escapeHtml(log.actionType || "-")}</strong></td>
          <td><span class="badge badge-neutral">${escapeHtml(log.targetType || "-")}</span></td>
          <td>${escapeHtml(log.description || "-")}</td>
          <td dir="ltr" style="text-align:right;">${escapeHtml(log.performedByEmail || log.performedByUid || "-")}</td>
          <td>${escapeHtml(formatDate(log.createdAtIso || log.createdAt))}</td>
        `;
        tbody.appendChild(tr);
      });
    } catch (error) {
      console.error("Load Audit Logs Error:", error);
      tbody.innerHTML = `<tr><td colspan="5" class="empty">تعذر تحميل سجل التدقيق.</td></tr>`;
    }
  }

  document.getElementById("refreshAuditBtn")?.addEventListener("click", loadAuditLogs);

  loadDashboardOverview();
}
