import { escapeHtml, normalizeArabicText } from "./utils.js";

/**
 * المكون الهندسي الموحد للبحث عن الطلاب واختيارهم (StudentPicker)
 * قابل لإعادة الاستخدام في:
 * 1) إدارة أولياء الأمور (اختيار متعدد + كشف الارتباط بولي أمر آخر + الاحتفاظ بالاختيارات + تحديد/إلغاء تحديد النتائج الظاهرة)
 * 2) إدارة الإشعارات (اختيار فردي أو متعدد + عرض بيانات الصف والشعبة والرقم المدرسي والهاتف)
 * 3) الدرجات والحضور والتقارير (تصفية سريعة وانتقال مباشر لملف الطالب)
 */
export class StudentPicker {
  constructor(options = {}) {
    this.container =
      typeof options.container === "string"
        ? document.getElementById(options.container)
        : options.container;

    this.multiple = options.multiple !== false;
    this.pageSize = Number(options.pageSize) || 12;
    this.currentParentId = options.currentParentId || null;
    this.placeholder = options.placeholder || "ابحث باسم الطالب أو جزء منه أو بالرقم المدرسي...";
    this.emptyMessage =
      options.emptyMessage || "لا يوجد طلاب مطابقون لمعايير البحث والفلترة الحالية.";
    this.onChange = typeof options.onChange === "function" ? options.onChange : null;
    this.showParentWarning = options.showParentWarning !== false;
    this.showPhoneInfo = Boolean(options.showPhoneInfo);

    this.students = [];
    this.parentsMap = {};
    this.selectedIds = new Set(
      Array.isArray(options.initialSelectedIds) ? options.initialSelectedIds : [],
    );

    this.searchQuery = "";
    this.selectedClass = "";
    this.selectedSection = "";
    this.visibleLimit = this.pageSize;

    if (this.container) {
      this.renderShell();
    }
  }

  setData(students = [], parents = [], currentParentId = null) {
    this.students = Array.isArray(students) ? [...students] : [];
    this.students.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"));

    this.parentsMap = {};
    if (Array.isArray(parents)) {
      parents.forEach((p) => {
        if (p && p.id) this.parentsMap[p.id] = p;
      });
    } else if (parents && typeof parents === "object") {
      this.parentsMap = { ...parents };
    }

    if (currentParentId !== undefined) {
      this.currentParentId = currentParentId;
    }

    this.visibleLimit = this.pageSize;
    this.populateClassAndSectionFilters();
    this.renderResults();
    this.renderSelectedChips();
  }

  setSelectedIds(ids = [], currentParentId = undefined) {
    if (currentParentId !== undefined) {
      this.currentParentId = currentParentId;
    }
    this.selectedIds = new Set(Array.isArray(ids) ? ids.filter(Boolean) : []);
    this.renderResults();
    this.renderSelectedChips();
    this.emitChange();
  }

  getSelectedIds() {
    return [...this.selectedIds];
  }

  getSelectedStudents() {
    return this.students.filter((s) => this.selectedIds.has(s.id));
  }

  /**
   * إرجاع قائمة الطلاب المختارين الذين يرتبطون حاليًا بولي أمر آخر مختلف عن ولي الأمر الجاري تعديله
   */
  getConflictingParentTransfers() {
    return this.getSelectedStudents()
      .filter(
        (s) => s.parentId && s.parentId !== this.currentParentId && this.parentsMap[s.parentId],
      )
      .map((s) => ({
        student: s,
        previousParent: this.parentsMap[s.parentId],
      }));
  }

  resetFilters() {
    this.searchQuery = "";
    this.selectedClass = "";
    this.selectedSection = "";
    this.visibleLimit = this.pageSize;
    if (this.searchInputEl) this.searchInputEl.value = "";
    if (this.classSelectEl) this.classSelectEl.value = "";
    this.populateSectionOptions();
    if (this.sectionSelectEl) this.sectionSelectEl.value = "";
    this.renderResults();
  }

  renderShell() {
    if (!this.container) return;
    this.container.classList.add("student-picker-root");
    this.container.innerHTML = `
      <div class="sp-selected-bar">
        <div class="sp-selected-header">
          <span class="sp-selected-title">
            ${this.multiple ? "الطلاب المختارون:" : "الطالب المختار:"}
            <strong class="badge badge-info sp-count-badge">0</strong>
          </span>
          <div class="sp-bulk-actions">
            ${
              this.multiple
                ? `
              <button type="button" class="btn btn-sm btn-outline sp-select-visible-btn" title="تحديد جميع الطلاب الظاهرين في نتائج البحث الحالية فقط">تحديد الظاهر فقط</button>
              <button type="button" class="btn btn-sm btn-outline sp-unselect-visible-btn" title="إلغاء تحديد الطلاب الظاهرين في نتائج البحث الحالية فقط">إلغاء تحديد الظاهر</button>
            `
                : `
              <button type="button" class="btn btn-sm btn-outline sp-clear-single-btn">إلغاء الاختيار</button>
            `
            }
          </div>
        </div>
        <div class="sp-chips-wrap"></div>
      </div>

      <div class="sp-filters-row">
        <div class="sp-search-box">
          <input type="search" class="form-control sp-search-input" placeholder="${escapeHtml(this.placeholder)}" autocomplete="off">
        </div>
        <select class="form-control sp-class-select" aria-label="فلترة حسب الصف">
          <option value="">جميع الصفوف</option>
        </select>
        <select class="form-control sp-section-select" aria-label="فلترة حسب الشعبة">
          <option value="">جميع الشعب</option>
        </select>
      </div>

      <div class="sp-results-meta"></div>
      <div class="sp-results-list" role="listbox" aria-multiselectable="${this.multiple ? "true" : "false"}"></div>
      <div class="sp-load-more-wrap" style="display:none;margin-top:8px;text-align:center;">
        <button type="button" class="btn btn-sm btn-outline sp-load-more-btn" style="width:100%;"></button>
      </div>
    `;

    this.countBadgeEl = this.container.querySelector(".sp-count-badge");
    this.chipsWrapEl = this.container.querySelector(".sp-chips-wrap");
    this.searchInputEl = this.container.querySelector(".sp-search-input");
    this.classSelectEl = this.container.querySelector(".sp-class-select");
    this.sectionSelectEl = this.container.querySelector(".sp-section-select");
    this.resultsMetaEl = this.container.querySelector(".sp-results-meta");
    this.resultsListEl = this.container.querySelector(".sp-results-list");
    this.loadMoreWrapEl = this.container.querySelector(".sp-load-more-wrap");
    this.loadMoreBtnEl = this.container.querySelector(".sp-load-more-btn");

    this.searchInputEl?.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value;
      this.visibleLimit = this.pageSize;
      this.renderResults();
    });

    this.classSelectEl?.addEventListener("change", () => {
      this.selectedClass = this.classSelectEl.value;
      this.selectedSection = "";
      this.visibleLimit = this.pageSize;
      this.populateSectionOptions();
      this.renderResults();
    });

    this.sectionSelectEl?.addEventListener("change", () => {
      this.selectedSection = this.sectionSelectEl.value;
      this.visibleLimit = this.pageSize;
      this.renderResults();
    });

    this.loadMoreBtnEl?.addEventListener("click", () => {
      this.visibleLimit += this.pageSize;
      this.renderResults();
    });

    const selectVisibleBtn = this.container.querySelector(".sp-select-visible-btn");
    const unselectVisibleBtn = this.container.querySelector(".sp-unselect-visible-btn");
    const clearSingleBtn = this.container.querySelector(".sp-clear-single-btn");

    selectVisibleBtn?.addEventListener("click", () => {
      const visible = this.getVisibleSlice();
      visible.forEach((s) => this.selectedIds.add(s.id));
      this.renderResults();
      this.renderSelectedChips();
      this.emitChange();
    });

    unselectVisibleBtn?.addEventListener("click", () => {
      const visible = this.getVisibleSlice();
      visible.forEach((s) => this.selectedIds.delete(s.id));
      this.renderResults();
      this.renderSelectedChips();
      this.emitChange();
    });

    clearSingleBtn?.addEventListener("click", () => {
      this.selectedIds.clear();
      this.renderResults();
      this.renderSelectedChips();
      this.emitChange();
    });
  }

  populateClassAndSectionFilters() {
    if (!this.classSelectEl) return;
    const classes = [
      ...new Set(this.students.map((s) => String(s.class || "").trim()).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b, "ar"));

    const currentClass = this.selectedClass;
    this.classSelectEl.innerHTML = `<option value="">جميع الصفوف (${this.students.length})</option>`;
    classes.forEach((cls) => {
      const opt = document.createElement("option");
      opt.value = cls;
      opt.textContent = cls;
      this.classSelectEl.appendChild(opt);
    });
    this.classSelectEl.value = classes.includes(currentClass) ? currentClass : "";
    this.selectedClass = this.classSelectEl.value;
    this.populateSectionOptions();
  }

  populateSectionOptions() {
    if (!this.sectionSelectEl) return;
    const baseList = this.selectedClass
      ? this.students.filter((s) => String(s.class || "").trim() === this.selectedClass)
      : this.students;

    const sections = [
      ...new Set(baseList.map((s) => String(s.section || "").trim()).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b, "ar"));

    const currentSec = this.selectedSection;
    this.sectionSelectEl.innerHTML = `<option value="">جميع الشعب</option>`;
    sections.forEach((sec) => {
      const opt = document.createElement("option");
      opt.value = sec;
      opt.textContent = `شعبة ${sec}`;
      this.sectionSelectEl.appendChild(opt);
    });
    this.sectionSelectEl.value = sections.includes(currentSec) ? currentSec : "";
    this.selectedSection = this.sectionSelectEl.value;
  }

  getFilteredStudents() {
    const qNorm = normalizeArabicText(this.searchQuery);
    const cls = this.selectedClass;
    const sec = this.selectedSection;

    return this.students.filter((s) => {
      if (cls && String(s.class || "").trim() !== cls) return false;
      if (sec && String(s.section || "").trim() !== sec) return false;
      if (!qNorm) return true;

      const nameNorm = normalizeArabicText(s.name || "");
      const idNorm = normalizeArabicText(s.studentId || "");
      const classNorm = normalizeArabicText(s.class || "");
      const phoneNorm = normalizeArabicText(s.phone || s.whatsappPhone || "");

      // دعم البحث بالاسم الكامل أو بأجزاء متفرقة من الاسم أو بالرقم المدرسي
      const queryTokens = qNorm.split(" ").filter(Boolean);
      const allTokensMatch = queryTokens.every(
        (token) =>
          nameNorm.includes(token) ||
          idNorm.includes(token) ||
          classNorm.includes(token) ||
          phoneNorm.includes(token),
      );

      return allTokensMatch;
    });
  }

  getVisibleSlice() {
    return this.getFilteredStudents().slice(0, this.visibleLimit);
  }

  renderSelectedChips() {
    if (this.countBadgeEl) {
      this.countBadgeEl.textContent = this.selectedIds.size;
    }
    if (!this.chipsWrapEl) return;

    const selectedObjects = this.getSelectedStudents();
    if (selectedObjects.length === 0) {
      this.chipsWrapEl.innerHTML = `<span class="form-hint">لم يتم اختيار أي طالب بعد. استخدم مربع البحث أو الفلاتر أدناه للاختيار.</span>`;
      return;
    }

    this.chipsWrapEl.innerHTML = "";
    selectedObjects.forEach((st) => {
      const otherParent =
        this.showParentWarning && st.parentId && st.parentId !== this.currentParentId
          ? this.parentsMap[st.parentId]
          : null;

      const chip = document.createElement("span");
      chip.className = `sp-chip ${otherParent ? "sp-chip-warning" : ""}`;
      chip.innerHTML = `
        <span>${escapeHtml(st.name || "طالب")} <small>(${escapeHtml(st.studentId || "-")})</small></span>
        ${otherParent ? `<small class="sp-chip-transfer-tag" title="سيتم نقله من ولي الأمر السابق بعد تأكيدك">⇄ من: ${escapeHtml(otherParent.name || "ولي أمر")}</small>` : ""}
        <button type="button" class="sp-chip-remove" data-id="${escapeHtml(st.id)}" aria-label="إزالة ${escapeHtml(st.name || "")}">×</button>
      `;

      chip.querySelector(".sp-chip-remove").addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectedIds.delete(st.id);
        this.renderResults();
        this.renderSelectedChips();
        this.emitChange();
      });

      this.chipsWrapEl.appendChild(chip);
    });
  }

  renderResults() {
    if (!this.resultsListEl) return;

    if (this.students.length === 0) {
      this.resultsMetaEl.textContent = "";
      this.resultsListEl.innerHTML = `<div class="empty" style="padding:20px;">لا توجد سجلات طلاب متاحة حاليًا.</div>`;
      if (this.loadMoreWrapEl) this.loadMoreWrapEl.style.display = "none";
      return;
    }

    const filtered = this.getFilteredStudents();
    const visible = filtered.slice(0, this.visibleLimit);
    const remaining = Math.max(0, filtered.length - visible.length);

    if (this.resultsMetaEl) {
      this.resultsMetaEl.innerHTML = `
        <span>النتائج المطابقة: <strong>${filtered.length}</strong> من أصل ${this.students.length} طالب (معروض حاليًا: ${visible.length})</span>
      `;
    }

    if (filtered.length === 0) {
      this.resultsListEl.innerHTML = `<div class="empty" style="padding:20px;">${escapeHtml(this.emptyMessage)}</div>`;
      if (this.loadMoreWrapEl) this.loadMoreWrapEl.style.display = "none";
      return;
    }

    this.resultsListEl.innerHTML = "";
    visible.forEach((student) => {
      const isChecked = this.selectedIds.has(student.id);
      const otherParent =
        this.showParentWarning && student.parentId && student.parentId !== this.currentParentId
          ? this.parentsMap[student.parentId]
          : null;
      const sameParent =
        student.parentId && this.currentParentId && student.parentId === this.currentParentId;

      const item = document.createElement("label");
      item.className = `student-option sp-option-item ${isChecked ? "selected" : ""}`;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", isChecked ? "true" : "false");

      const input = document.createElement("input");
      input.type = this.multiple ? "checkbox" : "radio";
      input.name = this.multiple
        ? `sp_multi_${this.container.id || "picker"}`
        : `sp_single_${this.container.id || "picker"}`;
      input.value = student.id;
      input.checked = isChecked;

      const info = document.createElement("div");
      info.className = "student-option-info";

      let parentBadgeHtml = "";
      if (sameParent) {
        parentBadgeHtml = `<span class="badge badge-teal">مرتبط بهذا الحساب حاليًا</span>`;
      } else if (otherParent) {
        parentBadgeHtml = `<span class="badge badge-warning">مرتبط بولي أمر آخر: ${escapeHtml(otherParent.name || "ولي أمر")}</span>`;
      }

      let phoneBadgeHtml = "";
      if (this.showPhoneInfo) {
        const stuPhone = student.whatsappPhone || student.phone || "";
        const parObj = student.parentId ? this.parentsMap[student.parentId] : null;
        const parPhone = parObj ? parObj.whatsappPhone || parObj.phone || "" : "";
        phoneBadgeHtml = `
          <div style="margin-top:4px;font-size:0.76rem;color:var(--text-secondary);display:flex;gap:8px;flex-wrap:wrap;">
            <span>هاتف الطالب: <strong dir="ltr">${escapeHtml(stuPhone || "غير مسجل")}</strong></span>
            <span>|</span>
            <span>هاتف ولي الأمر: <strong dir="ltr">${escapeHtml(parPhone || "غير مسجل")}</strong></span>
          </div>
        `;
      }

      info.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="color:var(--color-primary);">${escapeHtml(student.name || "بدون اسم")}</strong>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <span class="badge badge-neutral">رقم: ${escapeHtml(student.studentId || "-")}</span>
            ${parentBadgeHtml}
          </div>
        </div>
        <div style="font-size:0.82rem;color:var(--text-secondary);margin-top:3px;">
          الصف: <strong>${escapeHtml(student.class || "غير محدد")}</strong> — الشعبة: <strong>${escapeHtml(student.section || "غير محددة")}</strong>
        </div>
        ${phoneBadgeHtml}
      `;

      input.addEventListener("change", () => {
        if (this.multiple) {
          if (input.checked) {
            this.selectedIds.add(student.id);
          } else {
            this.selectedIds.delete(student.id);
          }
        } else {
          this.selectedIds.clear();
          if (input.checked) {
            this.selectedIds.add(student.id);
          }
        }
        this.renderResults();
        this.renderSelectedChips();
        this.emitChange();
      });

      item.appendChild(input);
      item.appendChild(info);
      this.resultsListEl.appendChild(item);
    });

    if (this.loadMoreWrapEl && this.loadMoreBtnEl) {
      if (remaining > 0) {
        this.loadMoreWrapEl.style.display = "block";
        this.loadMoreBtnEl.textContent = `عرض المزيد من الطلاب (متبقي ${remaining} طالب)`;
      } else {
        this.loadMoreWrapEl.style.display = "none";
      }
    }
  }

  emitChange() {
    if (this.onChange) {
      this.onChange(this.getSelectedIds(), this.getSelectedStudents());
    }
  }
}
