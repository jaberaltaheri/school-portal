import {
  M,
  escapeHtml,
  formatNumber,
  formatDate,
  getGradeEvaluation,
  DEFAULT_GRADING_POLICY,
} from "./utils.js";

/**
 * وحدة كشف الدرجات الفردي الرسمي القابل للطباعة والحفظ بصيغة PDF (A4 RTL)
 * - تحترم البنية القديمة والجديدة للدرجات
 * - تمنع تكرار المواد/التقييمات
 * - لا تفترض أن الدرجة العظمى 100 دائمًا بل تعتمد الدرجة العظمى الفعلية لكل مادة
 * - لا تعرض الدرجة غير المرصودة كصفر
 * - تتعامل مع الفصول غير المكتملة والدرجات الناقصة بوضوح تام
 */

export function processGradesForReportCard(rawGrades = [], selectedPeriod = "all", catalog = {}) {
  const policy = catalog?.gradingPolicy || DEFAULT_GRADING_POLICY;
  const included = rawGrades.filter(
    (g) =>
      g &&
      !g.voided &&
      (selectedPeriod === "all" || (g.termId || "الفصل الدراسي الأول") === selectedPeriod),
  );
  const totals = M.grades(included),
    dedupMap = new Map();
  included.forEach((r, i) => {
    const k = M.gradeKey(r) ?? i;
    if (!dedupMap.has(k)) dedupMap.set(k, r);
  });
  const rows = [];

  let unrecordedCount = 0;
  let hasUnrecorded = false;
  let hasInvalidMax = false;
  const termsPresent = new Set();

  const deduplicatedList = [...dedupMap.values()];
  deduplicatedList.sort((a, b) => {
    const tA = String(a.termId || "الفصل الدراسي الأول");
    const tB = String(b.termId || "الفصل الدراسي الأول");
    if (tA !== tB) return tA.localeCompare(tB, "ar");
    const sA = String(a.subject || a.subjectName || "");
    const sB = String(b.subject || b.subjectName || "");
    return sA.localeCompare(sB, "ar");
  });

  deduplicatedList.forEach((g) => {
    const subject = String(g.subject || g.subjectName || "-").trim();
    const examType =
      String(g.examType || g.assessmentType || g.type || "-").trim() +
      (g.number ? " #" + g.number : "");
    const termId = String(g.termId || "الفصل الدراسي الأول").trim();
    termsPresent.add(termId);

    const rawScore = g.grade ?? g.score;
    const rawMax = g.maxGrade ?? g.maxScore;

    const numScore = M.asNumber(rawScore);
    const numMax = M.asNumber(rawMax);
    if (numScore === null) {
      hasUnrecorded = true;
      unrecordedCount++;
      rows.push({
        subject,
        examType,
        termId,
        isRecorded: false,
        scoreText: "غير مرصودة",
        maxText: numMax && numMax > 0 ? formatNumber(numMax) : "—",
        percentageText: "—",
        evaluationText: "غير مرصود",
        badgeClass: "badge-neutral",
      });
      return;
    }

    if (
      numMax === null ||
      Number.isNaN(numMax) ||
      numMax <= 0 ||
      numScore < 0 ||
      numScore > numMax ||
      !Number.isFinite(numScore) ||
      !Number.isFinite(numMax)
    ) {
      hasInvalidMax = true;
      rows.push({
        subject,
        examType,
        termId,
        isRecorded: true,
        scoreText: formatNumber(numScore),
        maxText: "غير محدد",
        percentageText: "—",
        evaluationText: "—",
        badgeClass: "badge-neutral",
      });
      return;
    }

    const pct = (numScore / numMax) * 100;
    const evalObj = getGradeEvaluation(pct, policy);

    rows.push({
      subject,
      examType,
      termId,
      isRecorded: true,
      score: numScore,
      maxGrade: numMax,
      percentage: pct,
      scoreText: formatNumber(numScore),
      maxText: formatNumber(numMax),
      percentageText: `${pct.toFixed(1)}%`,
      evaluationText: evalObj.text,
      badgeClass: evalObj.badgeClass,
    });
  });

  const canAggregateTotal = totals.average !== null;
  const isPeriodComplete = canAggregateTotal && !hasUnrecorded && !hasInvalidMax;
  const overallPercentage = totals.average;
  const overallEvaluation =
    overallPercentage !== null ? getGradeEvaluation(overallPercentage, policy) : null;

  return {
    rows,
    validScoredCount: totals.count,
    unrecordedCount,
    totalRowsCount: rows.length,
    canAggregateTotal,
    isPeriodComplete,
    hasUnrecorded,
    hasInvalidMax,
    termsPresent: [...termsPresent],
    totalObtained: canAggregateTotal ? Number(totals.points.toFixed(2)) : null,
    totalMax: canAggregateTotal ? Number(totals.maximum.toFixed(2)) : null,
    overallPercentage: overallPercentage !== null ? Number(overallPercentage.toFixed(1)) : null,
    overallEvaluationText: overallEvaluation ? overallEvaluation.text : null,
  };
}

/**
 * بناء HTML الرسمي لكشف درجات الطالب (مستند A4 مستقل للطباعة والحفظ كـ PDF)
 */
export function buildReportCardDocumentHtml({
  student = {},
  grades = [],
  selectedPeriod = "all",
  catalog = {},
  approvedRank = null,
}) {
  const summary = processGradesForReportCard(grades, selectedPeriod, catalog);
  const periodTitle =
    selectedPeriod === "all" ? "كشف درجات السنة الدراسية الكاملة" : `كشف درجات ${selectedPeriod}`;

  const issueDate = formatDate(new Date(), false);
  const schoolName = catalog.schoolName || "نظام إدارة شؤون الطلاب المدرسي";
  const schoolAddress = catalog.schoolAddress || "الجمهورية اليمنية — الإدارة المدرسية العامة";
  const schoolPhone = catalog.schoolPhone || "";
  const schoolLogoUrl = catalog.schoolLogoUrl || "images/icon.svg";
  const academicYear = catalog.academicYear || "2026 / 2027";
  const principalName = catalog.principalName || "مدير المدرسة";
  const schoolNotes =
    student.academicNote ||
    catalog.reportCardNotes ||
    "يُعتمد هذا الكشف رسميًا بعد توقيع مدير المدرسة وختم شؤون الطلاب.";

  const statusLabels = {
    active: "منتظم",
    graduated: "متخرج",
    transferred: "منقول",
    inactive: "موقوف",
  };
  const enrollmentStatus = statusLabels[student.status || "active"] || "منتظم";

  const rowsHtml =
    summary.rows.length > 0
      ? summary.rows
          .map(
            (r, idx) => `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><strong>${escapeHtml(r.subject)}</strong></td>
          <td>${escapeHtml(r.examType)}</td>
          ${selectedPeriod === "all" ? `<td>${escapeHtml(r.termId)}</td>` : ""}
          <td style="text-align:center;font-weight:700;">${escapeHtml(r.scoreText)}</td>
          <td style="text-align:center;">${escapeHtml(r.maxText)}</td>
          <td style="text-align:center;font-weight:700;">${escapeHtml(r.percentageText)}</td>
          <td style="text-align:center;">
            <span class="rc-eval-pill ${escapeHtml(r.badgeClass)}">${escapeHtml(r.evaluationText)}</span>
          </td>
        </tr>
      `,
          )
          .join("")
      : `
      <tr>
        <td colspan="${selectedPeriod === "all" ? 8 : 7}" style="text-align:center;padding:28px;color:#64748B;">
          لا توجد درجات مرصودة لهذا الطالب في الفترة المحددة (${escapeHtml(selectedPeriod === "all" ? "السنة الدراسية كاملة" : selectedPeriod)}).
        </td>
      </tr>
    `;

  const sumRowLabel = summary.isPeriodComplete
    ? "المجموع العام والمعدل التراكمي الموزون"
    : "مجموع المواد المرصودة حاليًا (فترة غير مكتملة الرصد)";

  return `
    <div class="rc-a4-page" dir="rtl" lang="ar">
      <!-- أ. ترويسة بيانات المدرسة الرسمية -->
      <header class="rc-header">
        <div class="rc-header-right">
          <div class="rc-ministry-line">الجمهورية اليمنية — وزارة التربية والتعليم</div>
          <h1 class="rc-school-name">${escapeHtml(schoolName)}</h1>
          <div class="rc-school-meta">${escapeHtml(schoolAddress)}</div>
          ${schoolPhone ? `<div class="rc-school-meta" dir="ltr" style="text-align:right;">هاتف التواصل: ${escapeHtml(schoolPhone)}</div>` : ""}
        </div>

        <div class="rc-header-center">
          <img src="${escapeHtml(schoolLogoUrl)}" alt="شعار المدرسة" class="rc-logo" onerror="this.style.display='none'">
          <div class="rc-doc-badge">كشف درجات الطالب</div>
          <div class="rc-doc-sub">${escapeHtml(periodTitle)}</div>
        </div>

        <div class="rc-header-left">
          <div class="rc-meta-row"><span>العام الدراسي:</span> <strong>${escapeHtml(academicYear)}</strong></div>
          <div class="rc-meta-row"><span>الفترة الدراسية:</span> <strong>${escapeHtml(selectedPeriod === "all" ? "السنة الكاملة" : selectedPeriod)}</strong></div>
          <div class="rc-meta-row"><span>حالة الرصد:</span> <strong>${summary.isPeriodComplete ? "مكتمل" : "قيد الاستكمال"}</strong></div>
          <div class="rc-meta-row"><span>تاريخ الإصدار:</span> <strong>${escapeHtml(issueDate)}</strong></div>
        </div>
      </header>

      <!-- ب. جدول بيانات الطالب -->
      <section class="rc-student-box">
        <div class="rc-student-field">
          <span class="rc-field-label">الاسم الكامل للطالب</span>
          <strong class="rc-field-value">${escapeHtml(student.name || "-")}</strong>
        </div>
        <div class="rc-student-field">
          <span class="rc-field-label">الرقم المدرسي</span>
          <strong class="rc-field-value">${escapeHtml(student.studentId || "-")}</strong>
        </div>
        <div class="rc-student-field">
          <span class="rc-field-label">الصف الدراسي</span>
          <strong class="rc-field-value">${escapeHtml(student.class || "-")}</strong>
        </div>
        <div class="rc-student-field">
          <span class="rc-field-label">الشعبة</span>
          <strong class="rc-field-value">${escapeHtml(student.section || "-")}</strong>
        </div>
        <div class="rc-student-field">
          <span class="rc-field-label">حالة القيد / رقم القيد</span>
          <strong class="rc-field-value">${escapeHtml(student.registrationNumber || enrollmentStatus)}</strong>
        </div>
      </section>

      ${
        summary.hasUnrecorded
          ? `
        <div class="rc-incomplete-note">
          تنبيه أكاديمي: توجد (${summary.unrecordedCount}) مادة/تقييم غير مرصودة بعد في هذه الفترة الدراسية؛ لم يتم احتسابها كصفر، ويعبر المجموع أدناه عن المواد المرصودة فعليًا فقط.
        </div>
      `
          : ""
      }

      <!-- ج. جدول الدرجات التفصيلي -->
      <section class="rc-grades-section">
        <table class="rc-table">
          <thead>
            <tr>
              <th style="width:42px;text-align:center;">م</th>
              <th>المادة الدراسية</th>
              <th>نوع التقييم / الاختبار</th>
              ${selectedPeriod === "all" ? `<th>الفصل الدراسي</th>` : ""}
              <th style="text-align:center;">الدرجة المستحقة</th>
              <th style="text-align:center;">الدرجة العظمى</th>
              <th style="text-align:center;">النسبة المئوية</th>
              <th style="text-align:center;">التقدير</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
          ${
            summary.canAggregateTotal
              ? `
            <tfoot>
              <tr class="rc-tfoot-row">
                <td colspan="${selectedPeriod === "all" ? 4 : 3}" style="text-align:right;font-weight:800;">${escapeHtml(sumRowLabel)}</td>
                <td style="text-align:center;font-weight:800;">${formatNumber(summary.totalObtained)}</td>
                <td style="text-align:center;font-weight:800;">${formatNumber(summary.totalMax)}</td>
                <td style="text-align:center;font-weight:800;">${summary.overallPercentage}%</td>
                <td style="text-align:center;font-weight:800;">${escapeHtml(summary.overallEvaluationText || "-")}</td>
              </tr>
            </tfoot>
          `
              : ""
          }
        </table>
      </section>

      <!-- د. الملخص الأكاديمي (يخفي المؤشرات غير القابلة للحساب بدل اختراع قيم) -->
      ${
        summary.canAggregateTotal
          ? `
        <section class="rc-summary-grid">
          <div class="rc-summary-card">
            <span>${summary.isPeriodComplete ? "مجموع الدرجات المحققة" : "مجموع المواد المرصودة"}</span>
            <strong>${formatNumber(summary.totalObtained)} من ${formatNumber(summary.totalMax)}</strong>
          </div>
          <div class="rc-summary-card">
            <span>المعدل العام (النسبة المئوية)</span>
            <strong>${summary.overallPercentage}%</strong>
          </div>
          <div class="rc-summary-card">
            <span>التقدير العام</span>
            <strong>${escapeHtml(summary.overallEvaluationText || "-")}</strong>
          </div>
          ${
            approvedRank && summary.isPeriodComplete
              ? `
            <div class="rc-summary-card">
              <span>الترتيب على الصف</span>
              <strong>${escapeHtml(String(approvedRank))}</strong>
            </div>
          `
              : ""
          }
        </section>
      `
          : `
        <div class="rc-incomplete-note">
          ملاحظة: لم يتم احتساب المجموع العام لعدم وجود درجات مكتملة قابلة للجمع في هذه الفترة الدراسية.
        </div>
      `
      }

      <!-- ملاحظات المدرسة -->
      <section class="rc-notes-box">
        <strong>ملاحظات الإدارة المدرسية والتوجيه التربوي:</strong>
        <p>${escapeHtml(schoolNotes)}</p>
      </section>

      <!-- هـ. الاعتماد والتوقيع والختم -->
      <footer class="rc-signatures">
        <div class="rc-sig-block">
          <div class="rc-sig-title">مسؤول شؤون الطلاب والامتحانات</div>
          <div class="rc-sig-line">التوقيع: ........................................</div>
        </div>

        <div class="rc-sig-block rc-stamp-block">
          <div class="rc-stamp-circle">
            <span>مكان الختم الرسمي</span>
            <small>${escapeHtml(schoolName)}</small>
          </div>
        </div>

        <div class="rc-sig-block">
          <div class="rc-sig-title">اعتماد مدير المدرسة</div>
          <div class="rc-sig-name">${escapeHtml(principalName)}</div>
          <div class="rc-sig-line">التوقيع: ........................................</div>
        </div>
      </footer>

      <div class="rc-page-footer">
        <span>تم استخراج هذا الكشف إلكترونيًا عبر ${escapeHtml(schoolName)} — العام الدراسي ${escapeHtml(academicYear)}</span>
        <span class="rc-page-num"></span>
      </div>
    </div>
  `;
}

/**
 * فتح نافذة معاينة وطباعة كشف الدرجات الفردي مع دعم الفصول الثلاثة والسنة الكاملة وحفظ PDF
 */
export function openStudentReportCardModal({
  student = {},
  grades = [],
  catalog = {},
  initialPeriod = "all",
}) {
  let modal = document.getElementById("studentReportCardModal");
  if (modal) modal.remove();

  let printContainer = document.getElementById("standaloneReportCardPrintRoot");
  if (!printContainer) {
    printContainer = document.createElement("div");
    printContainer.id = "standaloneReportCardPrintRoot";
    printContainer.className = "rc-print-only-root";
    document.body.appendChild(printContainer);
  }

  modal = document.createElement("div");
  modal.id = "studentReportCardModal";
  modal.className = "modal show no-print";
  modal.innerHTML = `
    <div class="modal-content" style="max-width:960px;width:96%;max-height:94vh;padding:20px;">
      <div class="modal-header">
        <div>
          <h2 style="font-size:1.12rem;color:var(--color-primary);">كشف درجات الطالب الرسمي القابل للطباعة وحفظ PDF</h2>
          <p style="font-size:0.82rem;color:var(--text-secondary);">اختر الفصل الدراسي أو السنة الكاملة، ثم اطبع الكشف أو احفظه بصيغة PDF بحجم A4</p>
        </div>
        <button type="button" class="modal-close" id="closeReportCardModalBtn" aria-label="إغلاق">×</button>
      </div>

      <div class="rc-controls-bar" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px;padding:12px;background:var(--bg-subtle);border:1px solid var(--border-color);border-radius:var(--radius-sm);">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <select class="form-control" aria-label="العام الدراسي" id="rcYear" style="width:auto"></select><label for="rcPeriodSelect" style="font-weight:700;font-size:0.88rem;color:var(--color-primary);">نوع الكشف:</label>
          <select id="rcPeriodSelect" class="form-control" style="width:auto;min-width:210px;">
            <option value="الفصل الدراسي الأول">1. كشف الفصل الدراسي الأول</option>
            <option value="الفصل الدراسي الثاني">2. كشف الفصل الدراسي الثاني</option>
            <option value="الفصل الدراسي الثالث">3. كشف الفصل الدراسي الثالث</option>
            <option value="all">4. كشف السنة الدراسية كاملة</option>
          </select>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="rcDirectPrintBtn">
            🖨️ طباعة مباشرة (A4)
          </button>
          <button type="button" class="btn btn-accent" id="rcSavePdfBtn" title="حفظ المستند بصيغة PDF عبر نافذة الطباعة الرسمية">
            📄 حفظ بصيغة PDF
          </button>
        </div>
      </div>

      <div id="rcPdfHint" class="alert info" style="display:none;margin-bottom:12px;">
        لحفظ الكشف بصيغة <strong>PDF</strong>: في نافذة الطباعة التي ستظهر الآن، اختر الوجهة <strong>(Save as PDF / حفظ بتنسيق PDF)</strong> وتأكد من حجم الورق <strong>A4</strong>.
      </div>

      <div id="rcPreviewViewport" class="rc-preview-viewport"></div>
    </div>
  `;

  document.body.appendChild(modal);

  const periodSelect = modal.querySelector("#rcPeriodSelect");
  const previewViewport = modal.querySelector("#rcPreviewViewport");
  const directPrintBtn = modal.querySelector("#rcDirectPrintBtn");
  const savePdfBtn = modal.querySelector("#rcSavePdfBtn");
  const closeBtn = modal.querySelector("#closeReportCardModalBtn");
  const pdfHint = modal.querySelector("#rcPdfHint");

  const year = modal.querySelector("#rcYear");
  const years = [...new Set(grades.map((g) => g.yearId || "أرشيف بلا سنة"))];
  if (!years.length) years.push(catalog.academicYear || "أرشيف بلا سنة");
  years.forEach((y) => year.add(new Option(y, y)));
  year.value = years.includes(catalog.academicYear) ? catalog.academicYear : years[0];
  for (const term of new Set(grades.map((g) => g.termId).filter(Boolean)))
    if (![...periodSelect.options].some((o) => o.value === term))
      periodSelect.add(new Option(term, term));
  if (periodSelect) {
    periodSelect.value = initialPeriod || "all";
  }

  const renderCurrentPeriod = () => {
    const period = periodSelect ? periodSelect.value : "all";
    const html = buildReportCardDocumentHtml({
      student: {
        ...student,
        ...(() => {
          const row = grades.find((g) => (g.yearId || "أرشيف بلا سنة") === year.value);
          return row
            ? { class: row.class || student.class, section: row.section || student.section }
            : {};
        })(),
      },
      grades: grades.filter((g) => (g.yearId || "أرشيف بلا سنة") === year.value),
      selectedPeriod: period,
      catalog: { ...catalog, academicYear: year.value },
    });
    if (previewViewport) previewViewport.innerHTML = html;
    if (printContainer) printContainer.innerHTML = html;
  };

  const executePrint = (isPdfMode = false) => {
    renderCurrentPeriod();
    const originalTitle = document.title;
    const periodLabel =
      periodSelect?.value === "all"
        ? "السنة_الكاملة"
        : (periodSelect?.value || "الفصل").replace(/\s+/g, "_");
    const safeStuName = String(student.name || "طالب")
      .trim()
      .replace(/\s+/g, "_");
    document.title = `كشف_درجات_${safeStuName}_${periodLabel}`;

    if (isPdfMode && pdfHint) {
      pdfHint.style.display = "flex";
    }

    document.body.classList.add("printing-report-card");

    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove("printing-report-card");
        document.title = originalTitle;
      }, 400);
    }, 120);
  };

  year.addEventListener("change", renderCurrentPeriod);
  periodSelect?.addEventListener("change", renderCurrentPeriod);
  directPrintBtn?.addEventListener("click", () => executePrint(false));
  savePdfBtn?.addEventListener("click", () => executePrint(true));

  const closeModal = () => {
    document.body.classList.remove("printing-report-card");
    modal.remove();
  };

  closeBtn?.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  renderCurrentPeriod();
}
