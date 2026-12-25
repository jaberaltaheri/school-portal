import { call, table, opts, printable, busy, excel } from "./academic-api.js";
import { M, escapeHtml as esc, showToast, loadSchoolCatalog, getTodayIsoDate } from "./utils.js";
import { auth } from "./firebase-config.js";
import { sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
const $ = (s) => document.querySelector(s),
  data = (form) => Object.fromEntries(new FormData(form));
const field = (k, label, type = "text", value = "", required = true) =>
  `<label>${esc(label)}<input name="${k}" class="form-control" type="${type}" value="${esc(value)}" ${required ? "required" : ""}></label>`;
const select = (k, label, options, selected) =>
  `<label>${esc(label)}<select required name="${k}" class="form-control">${opts(options, selected)}</select></label>`;
const button = (label) => `<button class="btn btn-primary">${esc(label)}</button>`;
const form = (id, content, submit) =>
  `<form id="${id}" class="ac-line">${content}${button(submit)}</form>`;
const split = (s) =>
  s
    .split(/[,،\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
export async function initAcademics() {
  const root = $("#academy"),
    status = $("#academicStatus");
  async function render() {
    const [home, catalog] = await Promise.all([call({ op: "home" }), loadSchoolCatalog()]);
    const { staff, years, assignments, school } = home;
    const current = years.find((y) => y.yearId === school.yearId);
    const terms = current?.terms || [
      "الفصل الدراسي الأول",
      "الفصل الدراسي الثاني",
      "الفصل الدراسي الثالث",
    ];
    $("#sessionLabel").textContent = school.yearId + " • " + school.termId;
    const teacher = (id) => staff.find((t) => t.id === id)?.name || "—";
    root.innerHTML = `<section id="years" class="card"><h2>السنوات والفصول</h2>
 <p>أضف السنة بالتسمية نفسها المستخدمة في الإعدادات. يتطلب إغلاق الفصل أو أرشفة السنة تأكيدًا.</p>
 ${form("yearForm", field("yearId", "العام الدراسي", "text", school.yearId) + field("starts", "البداية", "date") + field("ends", "النهاية", "date") + field("terms", "الفصول مفصولة بفاصلة", "text", terms.join("، ")) + field("holidays", "تواريخ الإجازات YYYY-MM-DD", "text", "", false), "إضافة سنة")}
 ${years.map((y, i) => `<div class="ac-line term" data-year="${i}"><b>${esc(y.yearId)}</b><span dir="ltr">${esc(y.starts)} — ${esc(y.ends)}</span>${y.archived ? "مؤرشفة" : `<select class="form-control" aria-label="الفصل">${opts(y.terms, school.termId)}</select><button class="btn btn-outline" data-op="activate">تفعيل</button><button class="btn btn-outline" data-op="toggleTerm">إغلاق / فتح الفصل</button>${y.yearId !== school.yearId ? '<button class="btn btn-outline" data-op="archive">أرشفة</button>' : ""}<small>فصول مغلقة • ${esc(y.closed.join("، ") || "—")}</small>`}</div>`).join("")}</section>
 <section class="card" id="staff"><h2>المعلمون والتكليفات</h2>
 <p>يُنشأ الحساب دون كلمة مرور مشتركة. أرسل للمعلم رابط تعيين كلمة المرور من القائمة بعد تأكيد البريد.</p>
 ${form("teacherForm", field("name", "اسم المعلم") + field("email", "البريد الإلكتروني", "email"), "إنشاء حساب معلم")}
 ${staff.map((t, i) => `<div class="ac-line term"><strong>${esc(t.name)}</strong><span>${esc(t.email)}</span><button class="btn btn-outline" data-reset="${i}">إرسال رابط تعيين كلمة المرور</button></div>`).join("")}
 <h3>تكليف جديد أو تحديث تكليف</h3>
 ${form(
   "assignForm",
   select(
     "teacherId",
     "المعلم",
     staff.map((t) => [t.id, t.name]),
   ) +
     select("termId", "الفصل", terms, school.termId) +
     field("class", "الصف") +
     field("section", "الشعبة") +
     select("subject", "المادة", catalog.subjects) +
     field("starts", "من", "date", "", false) +
     field("ends", "إلى", "date", "", false) +
     '<label><input type="checkbox" name="canAttend"> رصد الحضور</label><label><input type="checkbox" name="canEdit"> تصحيح الرصد</label>',
   "حفظ التكليف",
 )}
 ${assignments.map((a, i) => `<div class="ac-line term"><b>${esc(teacher(a.teacherId))}</b><span>${esc([a.yearId, a.termId, a.class + "/" + a.section, a.subject].join(" • "))}</span>${a.active ? `<button class="btn btn-outline" data-revoke="${i}">إنهاء التكليف</button>` : "منتهي"}</div>`).join("")}</section>
 <section class="card" id="transfer"><h2>نقل طالب إلى العام النشط</h2><p>يُحفظ القيد السابق مع تاريخ النقل، وتظل درجاته في عامها الأصلي.</p>
 ${form("searchRoster", field("class", "الصف الحالي"), "تحميل الطلاب")}<div id="transferFields"></div></section>
 <section class="card" id="reports"><h2>التقارير</h2>
 <form id="reportFilters" class="ac-line">
 ${select("kind", "نوع التقرير", [
   ["grades", "الأداء الأكاديمي"],
   ["attendance", "الحضور والغياب"],
   ["students", "الطلاب"],
   ["teachers", "المعلمون"],
 ])}
 <label>العام الدراسي<select class="form-control" name="yearId">${opts([...new Set([school.yearId, ...years.map((y) => y.yearId)])])}<option value="">كل السنوات والأرشيف</option></select></label>
 <label>الفصل<select class="form-control" name="termId"><option value="">جميع الفصول</option>${opts([...new Set([...terms, ...years.flatMap((y) => y.terms)])])}</select></label>
 ${field("class", "الصف", "text", "", false)}<label hidden id="spanField">فترة الحضور<select name="period" class="form-control">${opts(
   [
     ["all", "كامل الفترة"],
     ["1", "يومي"],
     ["7", "آخر 7 أيام"],
     ["30", "آخر 30 يومًا"],
     ["month", "شهر تقويمي"],
   ],
 )}</select></label>
 <label hidden id="dateField">تاريخ التقرير<input class="form-control" type="date" name="asOf" value="${getTodayIsoDate()}"></label>${button("إعداد التقرير")}</form>
 <div class="ac-line"><button id="exportReport" disabled class="btn btn-outline">Excel</button><button id="printReport" disabled class="btn btn-outline">PDF / طباعة</button></div>
 <div id="reportContents"></div></section>`;
    const submit = (selector, fn) => {
      const f = $(selector);
      f.onsubmit = busy(f.querySelector("button"), () => fn(data(f)));
    };
    async function mutate(d) {
      await call(d);
      status.textContent = "تم الحفظ بنجاح";
      showToast(status.textContent, "success");
      await render();
    }
    submit("#yearForm", (d) =>
      mutate({
        ...d,
        op: "year",
        terms: split(d.terms),
        holidays: split(d.holidays),
      }),
    );
    submit("#teacherForm", (d) => mutate({ ...d, op: "invite" }));
    submit("#assignForm", (d) =>
      mutate({
        ...d,
        op: "assign",
        yearId: school.yearId,
        canEdit: !!d.canEdit,
        canAttend: !!d.canAttend,
      }),
    );
    root.querySelectorAll("[data-op]").forEach(
      (b) =>
        (b.onclick = busy(b, async () => {
          const block = b.closest("[data-year]"),
            y = years[block.dataset.year],
            termId = block.querySelector("select").value;
          if (confirm([b.textContent, y.yearId, termId, "؟"].join(" • ")))
            await mutate({ op: b.dataset.op, yearId: y.yearId, termId });
        })),
    );
    root.querySelectorAll("[data-reset]").forEach(
      (b) =>
        (b.onclick = busy(b, async () => {
          const t = staff[b.dataset.reset];
          if (confirm("إرسال رابط إلى " + t.email + "؟")) {
            await sendPasswordResetEmail(auth, t.email);
            showToast("تم إرسال طلب تعيين كلمة المرور.", "success");
          }
        })),
    );
    root.querySelectorAll("[data-revoke]").forEach(
      (b) =>
        (b.onclick = busy(b, async () => {
          if (confirm("إنهاء هذا التكليف؟"))
            await mutate({
              op: "revoke",
              assignmentId: assignments[b.dataset.revoke].id,
            });
        })),
    );
    submit("#searchRoster", async (d) => {
      const { records } = await call({
        op: "report",
        kind: "students",
        class: d.class,
      });
      $("#transferFields").innerHTML = form(
        "transferForm",
        select(
          "studentId",
          "اختر الطالب",
          records.map((r) => [r.id, [r.name, r.studentId, r.section].join(" • ")]),
        ) +
          field("class", "الصف الجديد") +
          field("section", "الشعبة الجديدة"),
        "نقل الطالب",
      );
      submit("#transferForm", async (v) => {
        const prior = records.find((r) => r.id === v.studentId);
        if (confirm("نقل " + prior.name + " إلى " + v.class + "/" + v.section + "؟"))
          await mutate({
            ...v,
            ...school,
            op: "transfer",
            previousClass: prior.class,
            previousSection: prior.section,
          });
      });
    });
    const f = $("#reportFilters"),
      report = $("#reportContents"),
      exp = $("#exportReport"),
      print = $("#printReport");
    function resetReport() {
      const k = f.elements.kind.value;
      for (const name of ["class", "termId", "yearId"]) {
        const el = f.elements[name];
        el.disabled = k === "teachers" || (k === "students" && name === "termId");
        el.closest("label").hidden = el.disabled;
      }
      $("#spanField").hidden = k !== "attendance";
      $("#dateField").hidden = k !== "attendance" || f.elements.period.value === "all";
      report.replaceChildren();
      exp.disabled = print.disabled = true;
    }
    f.oninput = resetReport;
    resetReport();
    submit("#reportFilters", async (d) => {
      if (d.kind === "attendance" && d.period !== "all") {
        const point = new Date(d.asOf + "T00:00:00Z");
        d.end = d.asOf;
        if (d.period === "month") {
          point.setUTCDate(1);
          d.end = new Date(Date.UTC(point.getUTCFullYear(), point.getUTCMonth() + 1, 0))
            .toISOString()
            .slice(0, 10);
        } else point.setUTCDate(point.getUTCDate() - Number(d.period) + 1);
        d.start = point.toISOString().slice(0, 10);
      }
      const title = [
        f.elements.kind.selectedOptions[0].textContent,
        d.yearId,
        d.termId,
        d.class,
        d.start,
        d.end,
      ]
        .filter(Boolean)
        .join(" • ");
      const { records } = await call({ ...d, op: "report" });
      let headers, rows;
      if (d.kind === "students") {
        headers = ["الاسم", "الرقم", "الصف", "الشعبة", "سنة القيد"];
        rows = records.map((r) => [
          r.name,
          r.studentId,
          r.class,
          r.section,
          r.yearId || "قيد قديم",
        ]);
      } else if (d.kind === "teachers") {
        headers = ["المعلم", "البريد", "التكليفات النشطة", "المواد"];
        rows = records.map((r) => {
          const a = assignments.filter((v) => v.teacherId === r.id && v.active);
          return [r.name, r.email, a.length, [...new Set(a.map((v) => v.subject))].join("، ")];
        });
      } else {
        const grouped = new Map();
        for (const r of records) {
          const key = JSON.stringify([r.yearId, r.termId, r.class, r.section, r.studentId]);
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(r);
        }
        const grades = d.kind === "grades";
        headers = [
          "العام",
          "الفصل",
          "الطالب",
          "الرقم",
          "الصف",
          "الشعبة",
          ...(grades
            ? ["التقييمات", "المجموع", "العظمى", "النسبة %"]
            : ["حاضر", "غائب دون عذر", "متأخر", "غائب بعذر", "الحضور %", "دون عذر %", "بعذر %"]),
        ];
        rows = Array.from(grouped.values(), (items) => {
          const r = items[0],
            g = M.grades(items),
            a = M.attendance(items);
          return [
            r.yearId || "أرشيف",
            r.termId || "—",
            r.studentName || r.studentId,
            r.studentNumber || "",
            r.class,
            r.section,
            ...(grades
              ? [g.count, g.points, g.maximum, g.average]
              : [
                  a.present,
                  a.absent,
                  a.late,
                  a.excused,
                  a.attendanceRate,
                  a.absenceRate,
                  a.excusedRate,
                ]),
          ];
        });
      }
      report.innerHTML = "<h3>" + esc(title) + "</h3>" + table(headers, rows);
      exp.disabled = print.disabled = !rows.length;
      exp.onclick = busy(exp, () => excel(title, headers, rows));
      print.onclick = () => printable(report, catalog.schoolName);
    });
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
  try {
    await render();
  } catch (e) {
    status.textContent = "تعذر تحميل الإدارة الأكاديمية. " + e.message;
  }
}
