import { setupClassSelectors, loadRoster, call } from "./academic-api.js";
import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  query,
  where,
  limit,
  startAfter,
  orderBy,
  documentId,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  M,
  escapeHtml,
  formatNumber,
  normalizeSubject,
  normalizeArabicText,
  getGradeEvaluation,
  loadSchoolCatalog,
  showToast,
  confirmAction,
  exportToCsv,
} from "./utils.js";
import { translateAuthError } from "./auth.js";
import { openStudentReportCardModal } from "./report-card.js";

export function initGradesPage() {
  const termSelect = document.getElementById("termSelect");
  const subjectInput = document.getElementById("subjectInput");
  const subjectSelect = document.getElementById("subjectSelect");
  const examType = document.getElementById("examType");
  const classSelect = document.getElementById("classSelect");
  const sectionSelect = document.getElementById("sectionSelect");
  const maxGradeInput = document.getElementById("maxGradeInput");

  const loadStudentsBtn = document.getElementById("loadStudentsBtn");
  const saveGradesBtn = document.getElementById("saveGradesBtn");
  const clearGradesBtn = document.getElementById("clearGradesBtn");

  const tableBody = document.getElementById("studentsTableBody");
  const examTitle = document.getElementById("examTitle");
  const studentCount = document.getElementById("studentCount");
  const enteredCount = document.getElementById("enteredCount");
  const averageGrade = document.getElementById("averageGrade");
  const highestGrade = document.getElementById("highestGrade");
  const statusMessage = document.getElementById("statusMessage");

  const regClassFilter = document.getElementById("regClassFilter");
  const regSubjectFilter = document.getElementById("regSubjectFilter");
  const regTermFilter = document.getElementById("regTermFilter");
  const regSearchInput = document.getElementById("regSearchInput");
  const refreshRegistryBtn = document.getElementById("refreshRegistryBtn");
  const exportGradesCsvBtn = document.getElementById("exportGradesCsvBtn");
  const gradesRegistryBody = document.getElementById("gradesRegistryBody");

  let studentsMap = {};
  let displayedStudents = [];
  let allGrades = [],
    context = "",
    versions = {},
    cursor;
  const number = document.getElementById("examNumber"),
    reason = document.getElementById("editReason"),
    more = document.getElementById("moreGrades");
  function scope() {
    return {
      class: classSelect.value,
      section: sectionSelect.value,
      yearId: schoolCatalog.academicYear,
      termId: termSelect.value,
      subject: getSelectedSubjectName(),
      examType: examType.value,
      number: Number(number.value),
      maxGrade: Number(maxGradeInput.value),
    };
  }
  async function registry() {
    const q = [orderBy(documentId()), limit(150)];
    if (cursor) q.push(startAfter(cursor));
    const snap = await getDocs(query(collection(db, "grades"), ...q));
    cursor = snap.docs.at(-1);
    if (!cursor) {
      more.hidden = true;
      return;
    }
    allGrades.push(...snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    more.hidden = snap.size < 150;
    renderGradesRegistry();
  }
  more.onclick = () => registry().catch((e) => showMessage(e.message, "error"));
  let gradingPolicy = null;
  let schoolCatalog = {};
  let catalogSubjects = [];

  function getSelectedSubjectName() {
    if (subjectSelect && subjectSelect.value && subjectSelect.value !== "__custom__") {
      return subjectSelect.value.trim();
    }
    return (subjectInput?.value || "").trim();
  }

  if (subjectSelect && subjectInput) {
    subjectSelect.addEventListener("change", () => {
      if (subjectSelect.value === "__custom__") {
        subjectInput.style.display = "block";
        subjectInput.value = "";
        subjectInput.focus();
      } else {
        subjectInput.style.display = "none";
        subjectInput.value = subjectSelect.value;
      }
    });
  }

  function showMessage(message, type = "success") {
    if (!statusMessage) return;
    statusMessage.textContent = message;
    let cls = "success";
    if (type === "error") cls = "error";
    if (type === "warning") cls = "warning";
    statusMessage.className = `status-message alert show ${cls}`;
    statusMessage.style.display = "block";
    clearTimeout(window._gradesMsgTimer);
    window._gradesMsgTimer = setTimeout(() => {
      statusMessage.style.display = "none";
    }, 4500);
  }

  async function initializeGradesModule() {
    try {
      const catalog = await loadSchoolCatalog();
      schoolCatalog = catalog;
      gradingPolicy = catalog.gradingPolicy;
      catalogSubjects = catalog.subjects || [];
      studentsMap = await setupClassSelectors(catalog, classSelect, sectionSelect, regClassFilter);

      document.getElementById("recordYear").textContent = "العام " + catalog.academicYear;
      if (![...termSelect.options].some((o) => o.value === catalog.currentTerm))
        termSelect.add(new Option(catalog.currentTerm, catalog.currentTerm));
      termSelect.value = catalog.currentTerm;
      allGrades = [];
      cursor = null;
      await registry();

      populateSubjectOptions();
      renderGradesRegistry();
    } catch (error) {
      console.error("Init Grades Error:", error);
      showMessage(
        "حدث خطأ أثناء تحميل بيانات الطلاب والدرجات: " + translateAuthError(error),
        "error",
      );
    }
  }

  function populateSubjectOptions() {
    const existingSubjects = allGrades
      .map((g) => String(g.subject || g.subjectName || "").trim())
      .filter(Boolean);
    const merged = [...new Set([...catalogSubjects, ...existingSubjects])].sort((a, b) =>
      a.localeCompare(b, "ar"),
    );

    if (subjectSelect) {
      subjectSelect.innerHTML = `<option value="">اختر المادة الدراسية</option>`;
      merged.forEach((sub) => {
        const opt = document.createElement("option");
        opt.value = sub;
        opt.textContent = sub;
        subjectSelect.appendChild(opt);
      });
      const customOpt = document.createElement("option");
      customOpt.value = "__custom__";
      customOpt.textContent = "+ كتابة مادة أخرى جديدة...";
      subjectSelect.appendChild(customOpt);
    }

    if (regSubjectFilter) {
      regSubjectFilter.innerHTML = `<option value="">جميع المواد</option>`;
      merged.forEach((sub) => {
        const opt = document.createElement("option");
        opt.value = sub;
        opt.textContent = sub;
        regSubjectFilter.appendChild(opt);
      });
    }
  }

  if (loadStudentsBtn) {
    loadStudentsBtn.addEventListener("click", async () => {
      const subject = getSelectedSubjectName();
      const type = examType.value;
      const selectedClass = classSelect.value;
      const selectedSection = sectionSelect.value;
      const maxGrade = Number(maxGradeInput.value);
      const selectedTerm = termSelect ? termSelect.value : "الفصل الدراسي الأول";

      if (!subject) {
        showMessage("يرجى اختيار أو كتابة اسم المادة الدراسية.", "error");
        return;
      }
      if (!type) {
        showMessage("يرجى اختيار نوع التقييم / الاختبار.", "error");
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
      if (!maxGrade || maxGrade <= 0) {
        showMessage("الدرجة العظمى يجب أن تكون رقمًا أكبر من الصفر.", "error");
        return;
      }

      try {
        displayedStudents = await loadRoster(scope, loadStudentsBtn, studentsMap);
      } catch (e) {
        showMessage(e.message, "error");
        return;
      }
      context = "";
      saveGradesBtn.disabled = true;

      if (examTitle) {
        examTitle.innerHTML = `
          <span class="badge badge-info">${escapeHtml(selectedTerm)}</span>
          <strong>${escapeHtml(subject)}</strong> — ${escapeHtml(type)} — الصف: ${escapeHtml(selectedClass)} / شعبة: ${escapeHtml(selectedSection)} — الدرجة العظمى: <strong id="assessmentMaximum">${maxGrade}</strong>
        `;
      }

      await loadExistingGradesForSelection();
    });
  }

  function renderStudents() {
    if (!tableBody) return;
    tableBody.innerHTML = "";

    if (displayedStudents.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="6" class="empty">لا يوجد طلاب في هذا الصف وهذه الشعبة.</td>
        </tr>
      `;
      updateStatistics();
      return;
    }

    displayedStudents.forEach((student, index) => {
      const row = document.createElement("tr");
      row.dataset.studentId = student.id;

      row.innerHTML = `
        <td>${index + 1}</td>
        <td><strong>${escapeHtml(student.name || "")}</strong></td>
        <td class="student-number"><span class="badge badge-neutral">${escapeHtml(student.studentId || "")}</span></td>
        <td class="grade-cell">
          <input type="number" class="grade-input form-control" min="0" step="0.01" placeholder="--" style="width:120px;margin:0 auto;text-align:center;font-weight:700;">
        </td>
        <td class="percentage">-</td>
        <td class="evaluation">-</td>
      `;

      tableBody.appendChild(row);
    });

    attachGradeEvents();
    updateStatistics();
  }

  function attachGradeEvents() {
    const inputs = document.querySelectorAll(".grade-input");
    inputs.forEach((input) => {
      input.addEventListener("input", () => {
        updateRow(input);
        updateStatistics();
      });

      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          const allInputs = [...document.querySelectorAll(".grade-input")];
          const index = allInputs.indexOf(input);
          if (index >= 0 && index < allInputs.length - 1) {
            allInputs[index + 1].focus();
          }
        }
      });
    });
  }

  function updateRow(input) {
    const row = input.closest("tr");
    const value = input.value.trim();
    const maxGrade = Number(maxGradeInput.value);
    const percentageCell = row.querySelector(".percentage");
    const evaluationCell = row.querySelector(".evaluation");

    input.classList.remove("invalid");

    if (value === "") {
      percentageCell.textContent = "-";
      evaluationCell.innerHTML = "-";
      return;
    }

    const grade = Number(value);
    if (!Number.isFinite(grade) || !(maxGrade > 0) || grade < 0 || grade > maxGrade) {
      input.classList.add("invalid");
      percentageCell.innerHTML = `<span class="badge badge-error">خارج الحدود (0 - ${maxGrade})</span>`;
      evaluationCell.textContent = "—";
      return;
    }

    const percentage = (grade / maxGrade) * 100;
    const evalObj = getGradeEvaluation(percentage, gradingPolicy);
    percentageCell.textContent = percentage.toFixed(1) + "%";
    evaluationCell.innerHTML = `<span class="badge ${evalObj.badgeClass}">${escapeHtml(evalObj.text)}</span>`;
  }

  function updateStatistics() {
    const inputs = document.querySelectorAll(".grade-input");
    const maxGrade = Number(maxGradeInput.value);
    const totals = M.grades(Array.from(inputs, (input) => ({ grade: input.value, maxGrade })));
    if (studentCount) studentCount.textContent = displayedStudents.length;
    if (enteredCount) enteredCount.textContent = totals.count;
    if (averageGrade) averageGrade.textContent = M.format(totals.average);
    if (highestGrade)
      highestGrade.textContent = totals.count
        ? `${Math.max(...totals.valid.map((g) => Number(g.grade)))} / ${maxGrade}`
        : "—";
  }

  async function loadExistingGradesForSelection() {
    try {
      const data = scope(),
        marker = JSON.stringify(data);
      const snapshot = await getDocs(
        query(
          collection(db, "grades"),
          ...["yearId", "termId", "class", "section", "subject", "examType", "number"].map((k) =>
            where(k, "==", data[k]),
          ),
        ),
      );
      if (marker !== JSON.stringify(scope())) throw Error("تغيّر الاختيار. أعد عرض الطلاب.");
      const records = Object.fromEntries(snapshot.docs.map((d) => [d.data().studentId, d.data()]));
      versions = Object.fromEntries(
        snapshot.docs.map((d) => [d.data().studentId, d.data().revision || 0]),
      );
      const maxima = new Set(
        Object.values(records).map((r) => M.asNumber(r.maxGrade ?? r.maxScore)),
      );
      if (maxima.size > 1 || (maxima.size && !([...maxima][0] > 0)))
        throw Error("راجع النهايات العظمى المسجلة لهذا الاختبار.");
      // The saved denominator determines the result even if the form had a different default.
      if (maxima.size) maxGradeInput.value = String([...maxima][0]);
      const maximumLabel = document.getElementById("assessmentMaximum");
      if (maximumLabel) maximumLabel.textContent = maxGradeInput.value;
      context = JSON.stringify(scope());
      renderStudents();
      saveGradesBtn.disabled = false;
      displayedStudents.forEach((student) => {
        const record = records[student.id];
        if (!record) return;
        const row = document.querySelector(`tr[data-student-id="${student.id}"]`);
        if (!row) return;
        const input = row.querySelector(".grade-input");
        if (record.voided) {
          input.disabled = true;
          input.placeholder = "ملغاة";
          return;
        }
        input.value = record.grade ?? record.score ?? "";
        updateRow(input);
      });

      updateStatistics();
    } catch (error) {
      console.error("Load Existing Grades Error:", error);
      context = "";
      saveGradesBtn.disabled = true;
      showMessage(error.message || "تعذر تحميل الدرجات السابقة.", "error");
    }
  }

  if (maxGradeInput) {
    maxGradeInput.addEventListener("input", () => {
      const previous = context && JSON.parse(context);
      if (previous && JSON.stringify({ ...scope(), maxGrade: previous.maxGrade }) !== context) {
        context = "";
        saveGradesBtn.disabled = true;
        if (examTitle) examTitle.textContent = "تغيّر التقييم. أعد عرض الطلاب.";
        return;
      }
      if (previous && Object.keys(versions).length) {
        maxGradeInput.value = String(previous.maxGrade);
        showMessage("هذا التقييم مرصود. لبدء تقييم آخر غيّر رقمه واعرض الطلاب.", "error");
        return;
      }
      if (context) {
        context = JSON.stringify(scope());
        const label = document.getElementById("assessmentMaximum");
        if (label) label.textContent = maxGradeInput.value;
      }
      document.querySelectorAll(".grade-input").forEach((input) => updateRow(input));
      updateStatistics();
    });
  }

  if (saveGradesBtn) {
    saveGradesBtn.addEventListener("click", async () => {
      if (displayedStudents.length === 0) {
        showMessage("يرجى عرض طلاب الصف والشعبة أولاً.", "error");
        return;
      }

      const subject = getSelectedSubjectName();
      const type = examType.value;
      const selectedClass = classSelect.value;
      const selectedSection = sectionSelect.value;
      const maxGrade = Number(maxGradeInput.value);

      if (!subject || !type || !selectedClass || !selectedSection || !maxGrade || maxGrade <= 0) {
        showMessage("بيانات التقييم غير مكتملة.", "error");
        return;
      }

      if (context !== JSON.stringify(scope())) {
        showMessage("تغيرت بيانات التقييم. أعد عرض الطلاب قبل الحفظ.", "error");
        return;
      }
      const inputs = document.querySelectorAll(".grade-input");
      for (const input of inputs) {
        if (input.classList.contains("invalid")) {
          showMessage(
            `يوجد طالب لديه درجة خارج الحدود المسموحة (0 إلى ${maxGrade}). يرجى تصحيحها قبل الحفظ.`,
            "error",
          );
          input.focus();
          return;
        }
      }

      saveGradesBtn.disabled = true;
      saveGradesBtn.textContent = "⏳ جارٍ حفظ الدرجات...";

      try {
        const rows = displayedStudents.flatMap((student) => {
          const input = tableBody.querySelector(
            'tr[data-student-id="' + CSS.escape(student.id) + '"] .grade-input',
          );
          return input && input.value.trim() !== ""
            ? [
                {
                  studentId: student.id,
                  grade: Number(input.value),
                  revision: versions[student.id] || 0,
                },
              ]
            : [];
        });
        if (!rows.length) throw Error("لم يتم إدخال درجات.");
        const { count: savedCount } = await call({
          ...scope(),
          kind: "grades",
          op: "save",
          rows,
          reason: reason.value,
        });
        reason.value = "";
        showMessage(`تم حفظ ${savedCount} درجة بنجاح في قاعدة البيانات.`, "success");
        showToast(`تم حفظ ${savedCount} درجة بنجاح.`, "success");
        await loadExistingGradesForSelection();
        allGrades = [];
        cursor = null;
        await registry();
      } catch (error) {
        console.error("Save Grades Error:", error);
        showMessage("تعذّر الحفظ. " + error.message, "error");
      } finally {
        saveGradesBtn.disabled = false;
        saveGradesBtn.textContent = "حفظ جميع الدرجات";
      }
    });
  }

  if (clearGradesBtn) {
    clearGradesBtn.addEventListener("click", async () => {
      const inputs = document.querySelectorAll(".grade-input");
      let hasGrades = false;
      inputs.forEach((input) => {
        if (input.value.trim() !== "") hasGrades = true;
      });

      if (!hasGrades) {
        showMessage("لا توجد درجات مدخلة في الجدول لمسحها.", "warning");
        return;
      }

      const confirmed = await confirmAction({
        title: "مسح الدرجات من الشاشة",
        message:
          "هل أنت متأكد من تفريغ حقول الدرجات المعروضة حاليًا على الشاشة؟\n(لن يتم حذف الدرجات المحفوظة مسبقًا في قاعدة البيانات).",
        confirmText: "نعم، تفريغ الحقول",
        danger: false,
      });

      if (!confirmed) return;

      inputs.forEach((input) => {
        input.value = "";
        updateRow(input);
      });
      updateStatistics();
      showMessage("تم مسح الحقول من الشاشة.", "success");
    });
  }

  function getFilteredRegistryGrades() {
    const cls = regClassFilter?.value || "";
    const sub = regSubjectFilter?.value || "";
    const trm = regTermFilter?.value || "";
    const qNorm = normalizeArabicText(regSearchInput?.value || "");

    return allGrades.filter((g) => {
      const st = studentsMap[g.studentId] || {};
      const sName = g.studentName || st.name || "";
      const sNum = g.studentNumber || st.studentId || "";
      const gClass = g.class || st.class || "";
      const gSub = g.subject || g.subjectName || "";
      const gTerm = g.termId || "الفصل الدراسي الأول";

      const matchClass = !cls || gClass === cls;
      const matchSub = !sub || normalizeSubject(gSub) === normalizeSubject(sub);
      const matchTerm = !trm || gTerm === trm;
      const matchQuery =
        !qNorm ||
        normalizeArabicText(sName).includes(qNorm) ||
        normalizeArabicText(sNum).includes(qNorm) ||
        normalizeArabicText(gSub).includes(qNorm);

      return matchClass && matchSub && matchTerm && matchQuery;
    });
  }

  function renderGradesRegistry() {
    if (!gradesRegistryBody) return;
    const list = getFilteredRegistryGrades();

    if (list.length === 0) {
      gradesRegistryBody.innerHTML = `<tr><td colspan="8" class="empty">لا توجد سجلات درجات مطابقة للفلاتر المحددة.</td></tr>`;
      return;
    }

    gradesRegistryBody.innerHTML = "";
    list.forEach((g) => {
      const st = studentsMap[g.studentId] || {};
      const sName = g.studentName || st.name || "طالب";
      const sNum = g.studentNumber || st.studentId || "-";
      const gClass = g.class || st.class || "-";
      const gSec = g.section || st.section || "-";

      const rawSc = g.grade ?? g.score;
      const rawMx = g.maxGrade ?? g.maxScore;
      const isRec = rawSc !== undefined && rawSc !== null && String(rawSc).trim() !== "";
      const score = isRec ? Number(rawSc) : null;
      const max = rawMx !== undefined && rawMx !== null && Number(rawMx) > 0 ? Number(rawMx) : null;
      const pct = isRec && score !== null && max !== null ? (score / max) * 100 : null;
      const evalObj =
        pct !== null
          ? getGradeEvaluation(pct, gradingPolicy)
          : { text: "غير مرصود", badgeClass: "badge-neutral" };

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <strong>${escapeHtml(sName)}</strong>
          <div class="form-hint">${escapeHtml(sNum)}</div>
        </td>
        <td>${escapeHtml(gClass)} / ${escapeHtml(gSec)}</td>
        <td><strong>${escapeHtml(g.subject || g.subjectName || "-")}</strong></td>
        <td>${escapeHtml(g.examType || g.assessmentType || g.type || "-")} ${g.number ? "#" + escapeHtml(g.number) : ""}<br>${escapeHtml(g.yearId || "أرشيف بلا سنة")}</td>
        <td><span class="badge badge-neutral">${escapeHtml(g.termId || "الفصل الدراسي الأول")}</span></td>
        <td><strong>${isRec ? formatNumber(score) : "غير مرصود"}</strong> / ${max !== null ? formatNumber(max) : "—"}</td>
        <td>
          <strong>${pct !== null ? `${pct.toFixed(1)}%` : "—"}</strong>
          <span class="badge ${evalObj.badgeClass}" style="margin-right:4px;">${escapeHtml(evalObj.text)}</span>
        </td>
        <td class="no-print">
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline print-student-rc-btn" data-student-id="${escapeHtml(g.studentId || "")}">كشف الطالب</button>
            <button type="button" class="btn btn-sm btn-outline history-grade">التعديلات</button><button type="button" class="btn btn-sm btn-soft-danger delete-grade-btn" data-id="${escapeHtml(g.id)}">${g.voided ? "استعادة" : g.schemaVersion === 2 ? "إلغاء الدرجة" : "أرشيف محفوظ"}</button>
          </div>
        </td>
      `;

      tr.querySelector(".history-grade").onclick = async () => {
        try {
          const res = await call({ op: "history", id: g.id });
          alert(
            res.rows
              .map((v) =>
                [v.at, v.actor, v.before?.grade ?? "—", v.after?.grade ?? "—", v.reason].join(
                  " • ",
                ),
              )
              .join("\n") || "لا توجد مراجعات مسجلة.",
          );
        } catch (e) {
          showToast(e.message, "error");
        }
      };
      tr.querySelector(".print-student-rc-btn")?.addEventListener("click", async () => {
        const studentObj = studentsMap[g.studentId] || {
          id: g.studentId,
          name: sName,
          studentId: sNum,
          class: gClass,
          section: gSec,
        };
        const stuGrades = (
          await getDocs(query(collection(db, "grades"), where("studentId", "==", g.studentId)))
        ).docs.map((d) => ({ ...d.data(), id: d.id }));
        openStudentReportCardModal({
          student: studentObj,
          grades: stuGrades,
          catalog: schoolCatalog,
          initialPeriod: regTermFilter?.value || "all",
        });
      });

      tr.querySelector(".delete-grade-btn").disabled = g.schemaVersion !== 2;
      if (g.voided) {
        tr.style.opacity = ".65";
        tr.cells[0].append(" • ملغاة");
      }
      tr.querySelector(".delete-grade-btn").addEventListener("click", async () => {
        const ok = await confirmAction({
          title: g.voided ? "استعادة الدرجة" : "إلغاء الدرجة",
          message: `هل أنت متأكد من ${g.voided ? "استعادة" : "إلغاء"} درجة الطالب "${sName}" في مادة "${g.subject || ""}" (${g.examType || ""})؟`,
          confirmText: "تأكيد",
        });
        if (!ok) return;
        try {
          const reason = prompt("سبب التغيير (تبقى نسخة في سجل المراجعات)");
          if (!reason?.trim()) return;
          await call({
            op: g.voided ? "restore" : "void",
            id: g.id,
            revision: g.revision || 0,
            reason,
          });
          g.voided = !g.voided;
          g.revision++;
          context = "";
          saveGradesBtn.disabled = true;
          renderGradesRegistry();
          showToast("حُفظ التغيير في سجل المراجعة.", "success");
        } catch (err) {
          showToast("تعذر التغيير. " + translateAuthError(err), "error");
        }
      });

      gradesRegistryBody.appendChild(tr);
    });
  }

  if (refreshRegistryBtn) refreshRegistryBtn.addEventListener("click", initializeGradesModule);
  if (regClassFilter) regClassFilter.addEventListener("change", renderGradesRegistry);
  if (regSubjectFilter) regSubjectFilter.addEventListener("change", renderGradesRegistry);
  if (regTermFilter) regTermFilter.addEventListener("change", renderGradesRegistry);
  if (regSearchInput) regSearchInput.addEventListener("input", renderGradesRegistry);

  if (exportGradesCsvBtn) {
    exportGradesCsvBtn.addEventListener("click", () => {
      const list = getFilteredRegistryGrades().filter((g) => !g.voided);
      if (list.length === 0) {
        showToast("لا توجد درجات لتصديرها.", "warning");
        return;
      }
      const headers = [
        "اسم الطالب",
        "الرقم المدرسي",
        "الصف",
        "الشعبة",
        "المادة",
        "نوع التقييم",
        "الفصل الدراسي",
        "الدرجة",
        "الدرجة العظمى",
        "النسبة المئوية",
        "التقدير",
      ];
      const rows = list.map((g) => {
        const st = studentsMap[g.studentId] || {};
        const rawSc = g.grade ?? g.score;
        const rawMx = g.maxGrade ?? g.maxScore;
        const isRec = rawSc !== undefined && rawSc !== null && String(rawSc).trim() !== "";
        const score = isRec ? Number(rawSc) : "";
        const max = rawMx !== undefined && rawMx !== null && Number(rawMx) > 0 ? Number(rawMx) : "";
        const pct = isRec && score !== "" && max !== "" ? (score / max) * 100 : null;
        const evalObj =
          pct !== null ? getGradeEvaluation(pct, gradingPolicy) : { text: "غير مرصود" };
        return [
          g.studentName || st.name || "",
          g.studentNumber || st.studentId || "",
          g.class || st.class || "",
          g.section || st.section || "",
          g.subject || g.subjectName || "",
          g.examType || g.assessmentType || g.type || "",
          g.termId || "الفصل الدراسي الأول",
          isRec ? score : "غير مرصود",
          max,
          pct !== null ? `${pct.toFixed(1)}%` : "-",
          evalObj.text,
        ];
      });
      exportToCsv("كشف_درجات_الطلاب.csv", headers, rows);
      showToast("تم تصدير كشف الدرجات إلى ملف CSV بنجاح.", "success");
    });
  }

  initializeGradesModule();
}
