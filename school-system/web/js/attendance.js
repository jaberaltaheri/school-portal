import { setupClassSelectors, loadRoster, call, schoolDays } from "./academic-api.js";
import {
  loadSchoolCatalog,
  M,
  escapeHtml,
  normalizeArabicText,
  getTodayIsoDate,
  calculateAttendanceSummary,
  showToast,
  exportToCsv,
} from "./utils.js";
import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  limit,
  startAfter,
  orderBy,
  documentId,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

import { translateAuthError } from "./auth.js";

export function initAttendancePage() {
  const dateInput = document.getElementById("attendanceDate");
  const classSelect = document.getElementById("classSelect");
  const sectionSelect = document.getElementById("sectionSelect");

  const loadStudentsBtn = document.getElementById("loadStudentsBtn");
  const markAllPresentBtn = document.getElementById("markAllPresentBtn");
  const resetBtn = document.getElementById("resetBtn");
  const saveAttendanceBtn = document.getElementById("saveAttendanceBtn");

  const tableBody = document.getElementById("studentsTableBody");
  const presentCount = document.getElementById("presentCount");
  const absentCount = document.getElementById("absentCount");
  const lateCount = document.getElementById("lateCount");
  const excusedCount = document.getElementById("excusedCount");
  const statusMessage = document.getElementById("statusMessage");

  const historyDateFilter = document.getElementById("historyDateFilter");
  const historyClassFilter = document.getElementById("historyClassFilter");
  const historyStatusFilter = document.getElementById("historyStatusFilter");
  const historySearchInput = document.getElementById("historySearchInput");
  const loadHistoryBtn = document.getElementById("loadHistoryBtn");
  const exportAttendanceCsvBtn = document.getElementById("exportAttendanceCsvBtn");
  const historyTableBody = document.getElementById("historyTableBody");
  const historyRateEl = document.getElementById("historyRateStat");

  let catalog,
    context = "",
    versions = {},
    cursor;
  const more = document.getElementById("moreAttendance"),
    reason = document.getElementById("editReason");
  function scope() {
    return {
      yearId: catalog.academicYear,
      termId: catalog.currentTerm,
      class: classSelect.value,
      section: sectionSelect.value,
      date: dateInput.value,
    };
  }

  let studentsMap = {};
  let displayedStudents = [];
  let allAttendanceRecords = [];

  if (dateInput) {
    dateInput.value = getTodayIsoDate();
  }

  function showMessage(message, type = "success") {
    if (!statusMessage) return;
    statusMessage.textContent = message;
    statusMessage.className = `status-message alert show ${type === "success" ? "success" : "error"}`;
    statusMessage.style.display = "block";
    clearTimeout(window._attMsgTimer);
    window._attMsgTimer = setTimeout(() => {
      statusMessage.style.display = "none";
    }, 4500);
  }

  async function loadAllStudents() {
    try {
      catalog = await loadSchoolCatalog();
      document.getElementById("attendanceScope").textContent =
        catalog.academicYear + " • " + catalog.currentTerm;
      studentsMap = await setupClassSelectors(
        catalog,
        classSelect,
        sectionSelect,
        historyClassFilter,
      );
    } catch (error) {
      console.error("Load Students for Attendance Error:", error);
      showMessage("حدث خطأ أثناء تحميل قائمة الطلاب: " + translateAuthError(error), "error");
    }
  }

  if (loadStudentsBtn) {
    loadStudentsBtn.addEventListener("click", async () => {
      const selectedClass = classSelect.value;
      const selectedSection = sectionSelect.value;

      if (!dateInput.value) {
        showMessage("يرجى اختيار التاريخ أولاً.", "error");
        return;
      }
      if (!selectedClass) {
        showMessage("يرجى اختيار الصف.", "error");
        return;
      }
      if (!selectedSection) {
        showMessage("يرجى اختيار الشعبة.", "error");
        return;
      }

      try {
        displayedStudents = await loadRoster(scope, loadStudentsBtn, studentsMap);
      } catch (e) {
        showMessage(e.message, "error");
        return;
      }
      context = "";
      saveAttendanceBtn.disabled = true;
      await loadExistingAttendanceForDate(dateInput.value);
    });
  }

  function renderStudents() {
    if (!tableBody) return;
    tableBody.innerHTML = "";

    if (displayedStudents.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="5" class="empty">لا يوجد طلاب مسجلون في هذا الصف وهذه الشعبة.</td>
        </tr>
      `;
      updateSummary();
      return;
    }

    displayedStudents.forEach((student, index) => {
      const row = document.createElement("tr");
      row.dataset.studentId = student.id;

      row.innerHTML = `
        <td>${index + 1}</td>
        <td><strong>${escapeHtml(student.name || "")}</strong></td>
        <td class="student-number"><span class="badge badge-neutral">${escapeHtml(student.studentId || "")}</span></td>
        <td>
          <select class="status-select form-control" style="max-width:160px;">
            <option value="" selected>لم يُرصد</option>
            <option value="حاضر">حاضر</option>
            <option value="غائب">غائب دون عذر</option>
            <option value="متأخر">متأخر</option>
            <option value="مبرر">مبرر (بعذر معتمد)</option>
          </select>
        </td>
        <td>
          <input type="text" class="notes-input form-control" placeholder="ملاحظة أو سبب العذر (اختياري)">
        </td>
      `;

      tableBody.appendChild(row);
    });

    updateSummary();
  }

  if (markAllPresentBtn) {
    markAllPresentBtn.addEventListener("click", () => {
      const selects = document.querySelectorAll(".status-select");
      if (selects.length === 0) {
        showMessage("يرجى عرض طلاب الصف والشعبة أولاً.", "error");
        return;
      }
      selects.forEach((select) => {
        select.value = "حاضر";
      });
      updateSummary();
      showMessage("تم تعيين حالة جميع الطلاب المعروضين إلى (حاضر).", "success");
    });
  }

  if (tableBody) {
    tableBody.addEventListener("change", (event) => {
      if (event.target.classList.contains("status-select")) {
        updateSummary();
      }
    });
  }

  function updateSummary() {
    const selects = document.querySelectorAll(".status-select");
    let present = 0;
    let absent = 0;
    let late = 0;
    let excused = 0;

    selects.forEach((select) => {
      if (select.value === "حاضر") present++;
      else if (select.value === "غائب") absent++;
      else if (select.value === "متأخر") late++;
      else if (select.value === "مبرر") excused++;
    });

    if (presentCount) presentCount.textContent = present;
    if (absentCount) absentCount.textContent = absent;
    if (lateCount) lateCount.textContent = late;
    if (excusedCount) excusedCount.textContent = excused;
  }

  async function loadExistingAttendanceForDate(selectedDate) {
    try {
      const marker = JSON.stringify(scope());
      const q = query(
        collection(db, "attendance"),
        where("date", "==", selectedDate),
        where("class", "==", classSelect.value),
        where("section", "==", sectionSelect.value),
      );
      const snapshot = await getDocs(q);
      if (marker !== JSON.stringify(scope())) throw Error("أعد عرض الطلاب.");
      context = marker;
      renderStudents();
      saveAttendanceBtn.disabled = false;
      versions = {};
      const records = {};

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        versions[data.studentId] = data.revision || 0;
        records[data.studentId] = {
          status: data.status || "",
          notes: data.notes || "",
        };
      });

      let loadedExistingCount = 0;
      displayedStudents.forEach((student) => {
        const record = records[student.id];
        const row = document.querySelector(`tr[data-student-id="${student.id}"]`);
        if (!row) return;
        const select = row.querySelector(".status-select");
        const notes = row.querySelector(".notes-input");

        if (record) {
          select.value = record.status;
          notes.value = record.notes;
          select.dataset.initial = select.value;
          notes.defaultValue = record.notes;
          loadedExistingCount++;
        }
      });

      updateSummary();
      if (loadedExistingCount > 0) {
        showToast(
          `تم استرجاع سجل حضور مسجل مسبقًا لهذا التاريخ (${loadedExistingCount} طالب).`,
          "info",
        );
      }
    } catch (error) {
      console.error("Load Existing Attendance Error:", error);
      showMessage("تعذر تحميل سجل الحضور السابق لهذا التاريخ.", "error");
    }
  }

  if (saveAttendanceBtn) {
    saveAttendanceBtn.addEventListener("click", async () => {
      if (displayedStudents.length === 0) {
        showMessage("لا يوجد طلاب معروضون لحفظ حضورهم.", "error");
        return;
      }

      const selectedDate = dateInput.value;
      if (!selectedDate) {
        showMessage("يرجى اختيار التاريخ.", "error");
        return;
      }

      saveAttendanceBtn.disabled = true;
      saveAttendanceBtn.textContent = "⏳ جارٍ حفظ الحضور...";

      try {
        if (context !== JSON.stringify(scope()))
          throw Error("تغيّر تاريخ الحضور أو الشعبة. أعد عرض الطلاب أولًا.");
        const rows = displayedStudents
          .map((student) => {
            const tr = tableBody.querySelector(
              'tr[data-student-id="' + CSS.escape(student.id) + '"]',
            );
            return {
              studentId: student.id,
              revision: versions[student.id] || 0,
              status: tr.querySelector(".status-select").value,
              notes: tr.querySelector(".notes-input").value.trim(),
            };
          })
          .filter((r) => r.status !== "");
        if (!rows.length) {
          showMessage("لم يُرصد أي طالب. اختر حالة واحدة على الأقل.", "error");
          return;
        }
        const { count } = await call({
          ...scope(),
          op: "save",
          kind: "attendance",
          rows,
          reason: reason.value,
        });
        reason.value = "";
        await loadExistingAttendanceForDate(selectedDate);
        showMessage(`تم حفظ سجل حضور ${count} طالبًا بنجاح لتاريخ ${selectedDate}.`, "success");
        showToast(`تم حفظ حضور ${count} طالبًا بنجاح.`, "success");
      } catch (error) {
        console.error("Save Attendance Error:", error);
        showMessage("تعذّر الحفظ. " + error.message, "error");
      } finally {
        saveAttendanceBtn.disabled = false;
        saveAttendanceBtn.textContent = "حفظ الحضور";
      }
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      displayedStudents.forEach((student) => {
        const row = document.querySelector(`tr[data-student-id="${student.id}"]`);
        if (!row) return;
        const select = row.querySelector(".status-select");
        const notes = row.querySelector(".notes-input");
        select.value = select.dataset.initial || "";
        notes.value = notes.defaultValue;
      });
      updateSummary();
    });
  }

  async function loadAttendanceHistory(append = false) {
    if (!historyTableBody) return;
    historyTableBody.innerHTML = `<tr><td colspan="6" class="loading"><div class="spinner"></div>جارٍ تحميل سجل الحضور...</td></tr>`;

    try {
      const filters = [orderBy(documentId()), limit(150)];
      if (append === true && cursor) filters.push(startAfter(cursor));
      else allAttendanceRecords = [];
      const snap = await getDocs(query(collection(db, "attendance"), ...filters));
      cursor = snap.docs.at(-1);
      more.hidden = snap.size < 150;
      allAttendanceRecords.push(
        ...(await schoolDays(snap.docs.map((d) => ({ ...d.data(), id: d.id })))),
      );
      allAttendanceRecords.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
      renderFilteredHistory();
    } catch (error) {
      console.error("Load Attendance History Error:", error);
      historyTableBody.innerHTML = `<tr><td colspan="6" class="empty">تعذر تحميل سجل الحضور.</td></tr>`;
    }
  }

  function getFilteredHistory() {
    const dt = historyDateFilter?.value || "";
    const cls = historyClassFilter?.value || "";
    const stFilter = historyStatusFilter?.value || "";
    const qNorm = normalizeArabicText(historySearchInput?.value || "");

    return allAttendanceRecords.filter((rec) => {
      const student = studentsMap[rec.studentId] || {};
      const sName = rec.studentName || student.name || "";
      const sNum = rec.studentNumber || student.studentId || "";
      const sClass = rec.class || student.class || "";

      const matchDate = !dt || rec.date === dt;
      const matchClass = !cls || sClass === cls;
      const matchStatus = !stFilter || rec.status === stFilter;
      const matchQuery =
        !qNorm ||
        normalizeArabicText(sName).includes(qNorm) ||
        normalizeArabicText(sNum).includes(qNorm) ||
        normalizeArabicText(rec.notes || "").includes(qNorm);

      return matchDate && matchClass && matchStatus && matchQuery;
    });
  }

  function renderFilteredHistory() {
    if (!historyTableBody) return;
    const filtered = getFilteredHistory();
    const summary = calculateAttendanceSummary(filtered);

    if (historyRateEl) {
      historyRateEl.textContent = `${M.format(summary.attendanceRate)} (حاضر: ${summary.present} | متأخر: ${summary.late} | بعذر: ${summary.excused} ${M.format(summary.excusedRate)} | دون عذر: ${summary.absent} ${M.format(summary.absenceRate)})`;
    }

    if (filtered.length === 0) {
      historyTableBody.innerHTML = `<tr><td colspan="6" class="empty">لا توجد سجلات حضور مطابقة للفلاتر المحددة.</td></tr>`;
      return;
    }

    historyTableBody.innerHTML = "";
    filtered.forEach((rec) => {
      const student = studentsMap[rec.studentId] || {};
      const sName = rec.studentName || student.name || "طالب";
      const sNum = rec.studentNumber || student.studentId || "-";
      const sClass = rec.class || student.class || "-";
      const sSec = rec.section || student.section || "-";

      let badgeCls = "badge-success";
      if (rec.status === "غائب") badgeCls = "badge-error";
      else if (rec.status === "متأخر") badgeCls = "badge-warning";
      else if (rec.status === "مبرر") badgeCls = "badge-info";

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(rec.date || "-")}</strong></td>
        <td><a href="student-profile.html?id=${encodeURIComponent(rec.studentId || "")}" onclick="localStorage.setItem('selectedStudentId','${escapeHtml(rec.studentId || "")}')"><strong>${escapeHtml(sName)}</strong></a></td>
        <td><span class="badge badge-neutral">${escapeHtml(sNum)}</span></td>
        <td>${escapeHtml(sClass)} / ${escapeHtml(sSec)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(rec.holiday || rec.isSchoolDay === false ? "إجازة • مستبعد" : rec.status || "لم يُرصد")}</span></td>
        <td>${escapeHtml(rec.notes || "—")}</td>
      `;
      historyTableBody.appendChild(tr);
    });
  }

  if (loadHistoryBtn) loadHistoryBtn.addEventListener("click", () => loadAttendanceHistory());
  if (historyDateFilter) historyDateFilter.addEventListener("change", renderFilteredHistory);
  if (historyClassFilter) historyClassFilter.addEventListener("change", renderFilteredHistory);
  if (historyStatusFilter) historyStatusFilter.addEventListener("change", renderFilteredHistory);
  if (historySearchInput) historySearchInput.addEventListener("input", renderFilteredHistory);

  if (exportAttendanceCsvBtn) {
    exportAttendanceCsvBtn.addEventListener("click", () => {
      const list = getFilteredHistory();
      if (list.length === 0) {
        showToast("لا توجد سجلات حضور لتصديرها.", "warning");
        return;
      }
      const headers = [
        "التاريخ",
        "اسم الطالب",
        "الرقم المدرسي",
        "الصف",
        "الشعبة",
        "الحالة",
        "ملاحظات",
      ];
      const rows = list.map((rec) => {
        const student = studentsMap[rec.studentId] || {};
        return [
          rec.date || "",
          rec.studentName || student.name || "",
          rec.studentNumber || student.studentId || "",
          rec.class || student.class || "",
          rec.section || student.section || "",
          rec.status || "",
          rec.notes || "",
        ];
      });
      exportToCsv("تقرير_الحضور_والغياب.csv", headers, rows);
      showToast("تم تصدير تقرير الحضور إلى ملف CSV بنجاح.", "success");
    });
  }

  more.onclick = () => loadAttendanceHistory(true);
  loadAllStudents().then(() => {
    if (historyTableBody) loadAttendanceHistory();
  });
}
