import {
  M,
  escapeHtml,
  formatDate,
  formatNumber,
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
  onSnapshot,
  orderBy,
  limit,
  arrayUnion,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

import { isNotificationForStudent } from "./student.js";
import { performSignOut, updateCurrentUserPassword, translateAuthError } from "./auth.js";
import { openStudentReportCardModal } from "./report-card.js";

export async function initParentDashboard(identity) {
  let childEpoch = 0;
  const studentsContainer = document.getElementById("studentsContainer");
  const welcomeTitle = document.getElementById("welcomeTitle");
  const welcomeDescription = document.getElementById("welcomeDescription");
  const parentEmail = document.getElementById("parentEmail");
  const logoutBtn = document.getElementById("logoutBtn");
  const notificationsContainer = document.getElementById("notificationsContainer");
  const childOverviewSection = document.getElementById("childOverviewSection");

  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => performSignOut("index.html"));
  }

  let validStudents = [];
  let gradingPolicy = null;
  let schoolCatalog = {};

  try {
    let parentDataObj = null;
    let reverseIds = [];
    try {
      const [parentSnapshot, catalog] = await Promise.all([
        getDoc(doc(db, "parents", identity.uid)),
        loadSchoolCatalog(),
      ]);
      schoolCatalog = catalog;
      gradingPolicy = catalog.gradingPolicy;
      if (parentSnapshot.exists()) {
        parentDataObj = parentSnapshot.data();
        try {
          sessionStorage.setItem("sms_parent_doc_" + identity.uid, JSON.stringify(parentDataObj));
        } catch {}
      }
      const reverseStudentsSnap = await getDocs(
        query(collection(db, "students"), where("parentId", "==", identity.uid)),
      );
      reverseIds = reverseStudentsSnap.docs.map((d) => d.id);
    } catch (offErr) {
      console.warn("Parent offline cache fallback:", offErr);
    }

    if (!parentDataObj) {
      try {
        const raw = sessionStorage.getItem("sms_parent_doc_" + identity.uid);
        if (raw) parentDataObj = JSON.parse(raw);
      } catch {}
    }

    const parentSnapshot = {
      exists: () => Boolean(parentDataObj),
      data: () => parentDataObj || {},
    };

    if (!parentSnapshot.exists() && reverseIds.length === 0) {
      if (studentsContainer) {
        studentsContainer.innerHTML = `
          <div class="empty-state card" style="grid-column: 1 / -1;">
            <h3>لم يتم العثور على سجل ولي الأمر</h3>
            <p>يرجى مراجعة إدارة المدرسة للتأكد من تفعيل حسابك وربطه بملفات الأبناء.</p>
          </div>
        `;
      }
      return;
    }

    const parent = parentSnapshot.exists() ? parentSnapshot.data() : {};
    const parentName = parent.name || identity.name || "ولي الأمر";
    const email = parent.email || identity.email || "";

    const explicitIds = Array.isArray(parent.studentIds) ? parent.studentIds : [];
    const mergedStudentIds = [...new Set([...explicitIds, ...reverseIds])];

    if (welcomeTitle) welcomeTitle.textContent = `مرحبًا بك، ${parentName}`;
    if (welcomeDescription) {
      welcomeDescription.textContent =
        mergedStudentIds.length > 0
          ? `لديك ${mergedStudentIds.length} من الأبناء المرتبطين بحسابك. اختر أي طالب لاستعراض ملخصه الفوري أو طباعة كشف درجاته الرسمي.`
          : "لا يوجد أبناء مرتبطون بهذا الحساب حاليًا.";
    }
    if (parentEmail) parentEmail.textContent = email;

    await loadChildrenCards(mergedStudentIds);
    await loadParentNotifications(validStudents, identity.uid);
    for (const child of validStudents) {
      let initial = true;
      const watch = query(
        collection(db, "notifications"),
        where("academicParentUid", "==", identity.uid),
        where("childRef", "==", child.id),
        orderBy("createdAtIso", "desc"),
        limit(10),
      );
      const stop = onSnapshot(
        watch,
        (snap) => {
          const fresh = snap.docChanges().filter((c) => c.type === "added");
          if (!initial && fresh.length)
            showToast(fresh[0].doc.data().title || "إشعار مدرسي جديد", "info");
          if (fresh.length) loadParentNotifications(validStudents, identity.uid);
          initial = false;
        },
        (e) => {
          console.error("Live notices", e.code);
          showToast("تعذر تحديث التنبيهات المباشرة، حدّث الصفحة.", "error");
        },
      );
      window.addEventListener("pagehide", stop, { once: true });
    }
  } catch (error) {
    console.error("Load Parent Data Error:", error);
    if (studentsContainer) {
      studentsContainer.innerHTML = `
        <div class="alert show error" style="grid-column: 1 / -1;">
          حدث خطأ أثناء تحميل بيانات ولي الأمر: ${escapeHtml(translateAuthError(error))}
        </div>
      `;
    }
  }

  async function loadChildrenCards(studentIds) {
    if (!studentsContainer) return;
    studentsContainer.innerHTML = "";

    if (studentIds.length === 0) {
      studentsContainer.innerHTML = `
        <div class="empty-state card" style="grid-column: 1 / -1;">
          <h3>لا يوجد أبناء مرتبطون بهذا الحساب</h3>
          <p>لم تقم إدارة المدرسة بربط أي طالب بهذا الحساب حتى الآن. يرجى التواصل مع إدارة المدرسة لربط ملفات أبنائك.</p>
        </div>
      `;
      if (childOverviewSection) childOverviewSection.style.display = "none";
      return;
    }

    const studentPromises = studentIds.map(async (studentId) => {
      try {
        const snap = await getDoc(doc(db, "students", studentId));
        if (!snap.exists()) return null;
        return { id: snap.id, ...snap.data() };
      } catch {
        return null;
      }
    });

    const results = await Promise.all(studentPromises);
    validStudents = results.filter(Boolean);

    if (validStudents.length === 0) {
      studentsContainer.innerHTML = `
        <div class="empty-state card" style="grid-column: 1 / -1;">
          <h3>لم يتم العثور على بيانات الأبناء</h3>
          <p>تأكد من أن سجلات الطلاب المرتبطين ما زالت نشطة في النظام.</p>
        </div>
      `;
      if (childOverviewSection) childOverviewSection.style.display = "none";
      return;
    }

    validStudents.forEach((student, index) => {
      const card = document.createElement("div");
      card.className = `student-card card ${index === 0 ? "active-child-card" : ""}`;
      card.dataset.studentId = student.id;
      card.style.cssText =
        "margin-bottom:0;cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;gap:14px;";

      card.innerHTML = `
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            <span class="badge badge-info">الرقم المدرسي: ${escapeHtml(student.studentId || "-")}</span>
            <span class="badge badge-teal">الصف ${escapeHtml(student.class || "-")} / ${escapeHtml(student.section || "-")}</span>
          </div>
          <h3 style="font-size:1.12rem;color:var(--color-primary);margin-bottom:4px;">${escapeHtml(student.name || "بدون اسم")}</h3>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-primary preview-child-btn" style="flex:1;">الملخص السريع</button>
          <button type="button" class="btn btn-sm btn-accent print-child-rc-btn">🖨️ كشف الدرجات</button>
          <button type="button" class="btn btn-sm btn-outline open-profile-btn">الملف الكامل ←</button>
        </div>
      `;

      card.querySelector(".preview-child-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        selectChildForQuickView(student);
      });

      card.querySelector(".print-child-rc-btn").addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const gSnap = await getDocs(
            query(collection(db, "grades"), where("studentId", "==", student.id)),
          );
          const childGrades = gSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          openStudentReportCardModal({
            student,
            grades: childGrades,
            catalog: schoolCatalog,
            initialPeriod: "all",
          });
        } catch (err) {
          showToast("تعذر تحميل درجات الابن لطباعة الكشف.", "error");
        }
      });

      card.querySelector(".open-profile-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        try {
          sessionStorage.setItem("selectedStudentId", student.id);
        } catch {}
        window.location.href = `student-profile.html?id=${encodeURIComponent(student.id)}`;
      });

      card.addEventListener("click", () => selectChildForQuickView(student));
      studentsContainer.appendChild(card);
    });

    await selectChildForQuickView(validStudents[0]);
  }

  async function selectChildForQuickView(student) {
    const epoch = ++childEpoch;
    showFamily(student.id);
    if (!childOverviewSection) return;
    childOverviewSection.style.display = "block";

    try {
      sessionStorage.setItem("selectedStudentId", student.id);
    } catch {}

    document.querySelectorAll(".student-card").forEach((c) => {
      const isSelected = c.dataset.studentId === student.id;
      c.style.borderColor = isSelected ? "var(--color-secondary)" : "var(--border-color)";
      c.style.boxShadow = isSelected ? "0 0 0 3px rgba(37,99,235,0.14)" : "";
    });

    const titleEl = document.getElementById("selectedChildTitle");
    const fullProfileBtn = document.getElementById("openFullChildProfileBtn");
    const gradesBody = document.getElementById("childQuickGradesBody");
    const attBody = document.getElementById("childQuickAttendanceBody");

    if (titleEl) {
      titleEl.textContent = `ملخص الأداء الأكاديمي والحضور للطالب: ${student.name || ""} (${student.class || "-"} / ${student.section || "-"})`;
    }
    if (fullProfileBtn) {
      fullProfileBtn.onclick = () => {
        window.location.href = `student-profile.html?id=${encodeURIComponent(student.id)}`;
      };
    }

    if (gradesBody)
      gradesBody.innerHTML = `<tr><td colspan="5" class="loading">جارٍ تحميل الدرجات...</td></tr>`;
    if (attBody)
      attBody.innerHTML = `<tr><td colspan="3" class="loading">جارٍ تحميل سجل الحضور...</td></tr>`;

    try {
      const [gradesSnap, attSnap] = await Promise.all([
        getDocs(query(collection(db, "grades"), where("studentId", "==", student.id))),
        getDocs(query(collection(db, "attendance"), where("studentId", "==", student.id))),
      ]);

      if (epoch !== childEpoch) return;
      const all = gradesSnap.docs.map((d) => ({ ...d.data(), id: d.id })),
        attAll = await schoolDays(attSnap.docs.map((d) => d.data()));
      if (epoch !== childEpoch) return;
      const filter = document.getElementById("parentYear");
      scopeYears("parentYear", [...all, ...attAll], schoolCatalog.academicYear, paintChild);
      function paintChild() {
        const match = (g) => (g.yearId || "أرشيف بلا سنة") === filter.value;
        const grades = all.filter((g) => !g.voided && match(g)),
          attRecords = attAll
            .filter(match)
            .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
        const { count: validCount, average } = M.grades(grades),
          avgPct = M.format(average);
        const attSummary = calculateAttendanceSummary(attRecords);

        const setStat = (id, v) => {
          const el = document.getElementById(id);
          if (el) el.textContent = v;
        };
        setStat("quickChildExamsCount", validCount);
        setStat("quickChildAvgGrade", avgPct);
        setStat("quickChildAttendanceRate", M.format(attSummary.attendanceRate));
        setStat("parentExcusedRate", M.format(attSummary.excusedRate));
        setStat("parentAbsence", M.format(attSummary.absenceRate));
        setStat("quickChildAbsentCount", `${attSummary.absent} غياب / ${attSummary.late} تأخر`);

        if (gradesBody) {
          if (grades.length === 0) {
            gradesBody.innerHTML = `<tr><td colspan="5" class="empty">لا توجد درجات مسجلة لهذا الابن حتى الآن.</td></tr>`;
          } else {
            gradesBody.innerHTML = "";
            grades.forEach((g) => {
              const rawSc = g.grade ?? g.score;
              const rawMx = g.maxGrade ?? g.maxScore;
              const isRec = rawSc !== undefined && rawSc !== null && String(rawSc).trim() !== "";
              const sc = isRec ? Number(rawSc) : null;
              const mx =
                rawMx !== undefined && rawMx !== null && Number(rawMx) > 0 ? Number(rawMx) : null;
              const pct = isRec && sc !== null && mx !== null ? (sc / mx) * 100 : null;
              const ev =
                pct !== null
                  ? getGradeEvaluation(pct, gradingPolicy)
                  : { text: "غير مرصود", badgeClass: "badge-neutral" };
              const tr = document.createElement("tr");
              tr.innerHTML = `
              <td><strong>${escapeHtml(g.subject || g.subjectName || "-")}</strong></td>
              <td>${escapeHtml(g.examType || g.assessmentType || g.type || "-")}</td>
              <td><strong>${isRec ? formatNumber(sc) : "غير مرصود"}</strong> / ${mx !== null ? formatNumber(mx) : "—"}</td>
              <td><strong>${pct !== null ? `${pct.toFixed(1)}%` : "—"}</strong></td>
              <td><span class="badge ${ev.badgeClass}">${escapeHtml(ev.text)}</span></td>
            `;
              gradesBody.appendChild(tr);
            });
          }
        }

        if (attBody) {
          if (attSummary.total === 0) {
            attBody.innerHTML = `<tr><td colspan="3" class="empty">لا توجد سجلات حضور مسجلة حتى الآن.</td></tr>`;
          } else {
            attBody.innerHTML = "";
            attSummary.records.slice(0, 15).forEach((r) => {
              let cls = "badge-success";
              if (r.status === "غائب") cls = "badge-error";
              else if (r.status === "متأخر") cls = "badge-warning";
              else if (r.status === "مبرر") cls = "badge-info";

              const tr = document.createElement("tr");
              tr.innerHTML = `
              <td><strong>${escapeHtml(r.date || "-")}</strong></td>
              <td><span class="badge ${cls}">${escapeHtml(r.status || "-")}</span></td>
              <td>${escapeHtml(r.notes || "—")}</td>
            `;
              attBody.appendChild(tr);
            });
          }
        }
      }
      paintChild();
    } catch (err) {
      if (epoch !== childEpoch) return;
      console.error("Quick Child View Error:", err);
      if (gradesBody)
        gradesBody.innerHTML = `<tr><td colspan="5" class="empty">تعذر تحميل الدرجات.</td></tr>`;
      if (attBody)
        attBody.innerHTML = `<tr><td colspan="3" class="empty">تعذر تحميل سجل الحضور.</td></tr>`;
    }
  }

  async function loadParentNotifications(childrenObjects, parentUid) {
    if (!notificationsContainer) return;
    notificationsContainer.innerHTML = "";

    if (!childrenObjects || childrenObjects.length === 0) {
      notificationsContainer.innerHTML = `<div class="empty">لا توجد إشعارات حاليًا.</div>`;
      return;
    }

    try {
      const allNotifs = await loadInbox("parent", parentUid, childrenObjects);

      const notifications = allNotifs.filter((n) => {
        if (n.childRef && !childrenObjects.some((c) => c.id === n.childRef)) return false;
        if (n.academicParentUid) return n.academicParentUid === parentUid;
        if (n.channel === "whatsapp") return false;
        if (n.audienceType === "service_owner") return n.serviceOwner === parentUid;
        if (
          n.audienceType === "all_parents" ||
          n.audienceType === "all_both" ||
          n.audienceType === "all"
        )
          return true;
        if (
          n.audienceType === "parent" &&
          Array.isArray(n.targetParentIds) &&
          n.targetParentIds.includes(parentUid)
        )
          return true;
        return childrenObjects.some((child) => isNotificationForStudent(n, child.id, child));
      });

      notifications.sort((a, b) => {
        const tA =
          a.createdAtIso || (a.createdAt?.toDate ? a.createdAt.toDate().toISOString() : "");
        const tB =
          b.createdAtIso || (b.createdAt?.toDate ? b.createdAt.toDate().toISOString() : "");
        return String(tB).localeCompare(String(tA));
      });

      if (notifications.length === 0) {
        notificationsContainer.innerHTML = `<div class="empty">لا توجد إشعارات جديدة خاصة بأبنائك حاليًا.</div>`;
        return;
      }

      notifications.forEach((notification) => {
        const isRead =
          Array.isArray(notification.readBy) && notification.readBy.includes(parentUid);

        const matchedChildrenNames = childrenObjects
          .filter((child) => isNotificationForStudent(notification, child.id, child))
          .map((child) => child.name)
          .filter(Boolean);

        const div = document.createElement("div");
        div.className = "card";
        div.style.cssText = `margin-bottom:12px;padding:16px;border-right:4px solid ${isRead ? "var(--border-color)" : "var(--color-secondary)"};background:${isRead ? "#FFFFFF" : "#F8FAFC"};`;

        div.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="color:var(--color-primary);font-size:1rem;">${escapeHtml(notification.title || "إشعار")}</strong>
              <span class="badge badge-info">${escapeHtml(notification.type || "عام")}</span>
              ${matchedChildrenNames.length > 0 ? `<span class="badge badge-teal">يخص: ${escapeHtml(matchedChildrenNames.join(" ، "))}</span>` : ""}
              ${!isRead ? `<span class="badge badge-warning">جديد</span>` : `<span class="badge badge-neutral">مقروء</span>`}
            </div>
            <small style="color:var(--text-secondary);">${escapeHtml(formatDate(notification.createdAtIso || notification.createdAt))}</small>
          </div>
          <div style="color:var(--text-primary);line-height:1.8;white-space:pre-wrap;">${escapeHtml(notification.message || "")}</div>
          ${!isRead ? `<div style="margin-top:10px;"><button type="button" class="btn btn-sm btn-outline mark-parent-read-btn" data-id="${notification.id}">تحديد كمقروء</button></div>` : ""}
        `;

        const markBtn = div.querySelector(".mark-parent-read-btn");
        if (markBtn) {
          markBtn.addEventListener("click", async () => {
            try {
              await updateDoc(doc(db, "notifications", notification.id), {
                readBy: arrayUnion(parentUid),
              });
              showToast("تم تحديد الإشعار كمقروء.", "success");
              await loadParentNotifications(childrenObjects, parentUid);
            } catch {
              showToast("تعذر تحديث حالة الإشعار.", "error");
            }
          });
        }

        notificationsContainer.appendChild(div);
      });
    } catch (error) {
      console.error("Parent Notifications Error:", error);
      notificationsContainer.innerHTML = `<div class="empty">لا توجد إشعارات متاحة للعرض حاليًا.</div>`;
    }
  }

  const parentPasswordForm = document.getElementById("parentPasswordForm");
  if (parentPasswordForm) {
    parentPasswordForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const curPass = document.getElementById("parentCurrentPass")?.value || "";
      const newPass = document.getElementById("parentNewPass")?.value || "";
      const btn = document.getElementById("parentSavePassBtn");
      if (btn) btn.disabled = true;
      try {
        await updateCurrentUserPassword(curPass, newPass);
        parentPasswordForm.reset();
        showToast("تم تحديث كلمة المرور بنجاح.", "success");
      } catch (err) {
        showToast(translateAuthError(err), "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }
}
