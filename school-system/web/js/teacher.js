import { M, escapeHtml as esc, getTodayIsoDate, showToast } from "./utils.js";
import { performSignOut } from "./auth.js";
import { call, days, opts, activities, table, excel, busy, printable } from "./academic-api.js";
const $ = (s) => document.querySelector(s);
export async function initTeacher(identity) {
  $("#teacherExit").onclick = () => performSignOut("login.html?role=teacher");
  $("#greeting").textContent = "مرحبًا، " + identity.name;
  const sel = $("#teaching"),
    root = $("#classWorkspace"),
    status = $("#academicStatus");
  let home,
    epoch = 0;
  async function load() {
    const current = sel.value;
    home = await call({ op: "home" });
    $("#myLog").innerHTML = table(
      ["الوقت", "الإجراء", "الوصف"],
      home.logs.map((l) => [l.createdAtIso, l.actionType, l.description]),
    );
    sel.innerHTML = opts(
      home.assignments.map((a) => [
        a.id,
        [a.subject, a.class + "/" + a.section, a.yearId, a.termId].join(" • "),
      ]),
      current,
    );
    await classroom();
  }
  async function classroom() {
    const myEpoch = ++epoch;
    root.replaceChildren();
    status.textContent = "";
    if (!sel.value) {
      status.textContent = "لا يوجد تكليف نشط. راجع مدير المدرسة.";
      return;
    }
    const assignmentId = sel.value,
      a = home.assignments.find((a) => a.id === assignmentId);
    const { roster, scores, attendance, items } = await call({
      op: "classroom",
      assignmentId,
    });
    if (myEpoch !== epoch) return;
    const headers = [
      "الطالب",
      "الرقم المدرسي",
      "التقييمات",
      "المعدل الموزون",
      ...(a.canAttend ? ["الحضور", "الغياب دون عذر", "الغياب بعذر"] : []),
    ];
    const summary = roster.map((st) => {
      const g = M.grades(scores.filter((r) => r.studentId === st.id)),
        at = M.attendance(attendance.filter((r) => r.studentId === st.id));
      return [
        st.name,
        st.studentId,
        g.count,
        M.format(g.average),
        ...(a.canAttend
          ? [M.format(at.attendanceRate), M.format(at.absenceRate), M.format(at.excusedRate)]
          : []),
      ];
    });
    const today = getTodayIsoDate();
    root.innerHTML = `<section class="card"><div class="ac-head"><h2>أداء الطلاب</h2><div class="ac-line"><button class="btn btn-outline" id="teacherExcel">Excel</button><button class="btn btn-outline" id="teacherPrint">PDF / طباعة</button></div></div><div id="performance">${table(headers, summary)}</div></section>
  <section class="card"><h2>رصد الشعبة</h2><form id="markForm">
  <div class="ac-line"><label>نوع السجل<select id="kind" class="form-control"><option value="grades">الدرجات</option>${a.canAttend ? '<option value="attendance">الحضور والغياب</option>' : ""}</select></label>
  <label data-grade>نوع التقييم<select class="form-control" id="exam">${opts(["اختبار قصير", "اختبار شهري", "اختبار نصفي", "اختبار نهائي", "واجب", "نشاط"])}</select></label>
  <label data-grade>رقم التقييم<input id="number" type="number" min="1" max="9999" value="1" class="form-control" required></label>
  <label data-grade>الدرجة العظمى<input id="max" class="form-control" type="number" step="any" min="0.01" value="100" required></label>
  <label id="dateWrap" hidden>التاريخ<input type="date" class="form-control" id="date" value="${today}"></label></div>
  <div id="entry"></div><div class="ac-line"><label>سبب التصحيح عند التعديل<input class="form-control" id="reason" maxlength="300"></label><button class="btn btn-primary" id="commit" type="submit">حفظ الرصد</button></div></form></section>
  <section class="card"><h2>إضافة نشاط دراسي</h2><form id="createWork" class="ac-line">
  <label>النوع<select name="kind" class="form-control"><option value="homework">واجب</option><option value="exam">اختبار</option><option value="lesson">حصة أسبوعية</option></select></label>
  <label>العنوان<input class="form-control" name="title" maxlength="150" required></label><label>التفاصيل<input class="form-control" name="details" maxlength="900"></label>
  <label data-due>التاريخ<input name="date" type="date" class="form-control" required value="${today}"></label>
  <label data-week hidden>اليوم<select name="weekday" class="form-control">${opts(days.map((d, i) => [i, d]))}</select></label><label data-week hidden>الوقت<input name="time" type="time" class="form-control" value="08:00"></label><button class="btn btn-primary">إضافة</button></form>${activities(items)}</section>
  <section class="card"><h2>ملاحظة لولي الأمر</h2><form id="note" class="ac-line"><label>الطالب<select name="studentId" class="form-control" required>${opts(roster.map((r) => [r.id, r.name]))}</select></label><label>الرسالة<input name="message" class="form-control" required maxlength="700"></label><button class="btn btn-primary">إرسال الملاحظة</button></form></section>`;
    $("#teacherExcel").onclick = busy($("#teacherExcel"), () =>
      excel("نتائج " + a.subject, headers, summary),
    );
    $("#teacherPrint").onclick = () =>
      printable($("#performance"), sel.selectedOptions[0].textContent);
    const marks = () => $("#kind").value === "grades";
    function draw() {
      const g = marks();
      root.querySelectorAll("[data-grade]").forEach((el) => (el.hidden = !g));
      $("#dateWrap").hidden = g;
      const rows = g
        ? scores.filter(
            (r) => r.examType === $("#exam").value && r.number === Number($("#number").value),
          )
        : attendance.filter((r) => r.date === $("#date").value);
      $("#max").readOnly = g && rows.length > 0;
      if (g && rows.length) $("#max").value = rows[0].maxGrade;
      $("#entry").innerHTML =
        '<div class="table-container"><table><thead><tr><th>الطالب</th><th>' +
        (g ? "الدرجة" : "الحالة") +
        "</th></tr></thead><tbody>" +
        roster
          .map((st, i) => {
            const prev = rows.find((r) => r.studentId === st.id),
              lock = prev && !a.canEdit ? "disabled" : "";
            const control = g
              ? `<input aria-label="درجة ${esc(st.name)}" type="number" min="0" step="any" max="${esc($("#max").value)}" value="${prev?.grade ?? ""}" ${lock} class="form-control">`
              : `<select class="form-control" ${lock}>${opts([["", "لم يُرصد"], "حاضر", "غائب", "متأخر", "مبرر"], prev?.status)}</select>`;
            return `<tr data-row="${i}" data-rev="${prev?.revision || 0}"><td>${esc(st.name)}</td><td>${control}</td></tr>`;
          })
          .join("") +
        "</tbody></table></div>";
    }
    ["kind", "exam", "number", "date"].forEach((id) => ($("#" + id).onchange = draw));
    $("#max").oninput = () =>
      root.querySelectorAll("#entry input").forEach((x) => (x.max = $("#max").value));
    draw();
    $("#markForm").onsubmit = busy($("#commit"), async () => {
      const rows = [];
      root.querySelectorAll("[data-row]").forEach((tr) => {
        const input = tr.querySelector("input,select"),
          studentId = roster[+tr.dataset.row].id;
        if (input.value !== "" && !input.disabled)
          rows.push({
            studentId,
            revision: +tr.dataset.rev,
            ...(marks()
              ? { grade: Number(input.value) }
              : {
                  status: input.value,
                  notes:
                    attendance.find((r) => r.studentId === studentId && r.date === $("#date").value)
                      ?.notes || "",
                }),
          });
      });
      if (!rows.length) throw Error("أدخل درجة أو حالة واحدة على الأقل.");
      const result = await call({
        op: "save",
        kind: $("#kind").value,
        assignmentId,
        rows,
        reason: $("#reason").value,
        ...(marks()
          ? {
              number: +$("#number").value,
              examType: $("#exam").value,
              maxGrade: +$("#max").value,
            }
          : { date: $("#date").value }),
      });
      await load();
      status.textContent = "تم حفظ " + result.count + " سجل";
    });
    const work = $("#createWork");
    work.elements.kind.onchange = () => {
      const lesson = work.elements.kind.value === "lesson";
      work.querySelectorAll("[data-week]").forEach((x) => (x.hidden = !lesson));
      work.querySelector("[data-due]").hidden = lesson;
      work.elements.date.disabled = lesson;
    };
    for (const [form, op] of [
      [work, "activity"],
      [$("#note"), "note"],
    ]) {
      form.onsubmit = busy(form.querySelector("button"), async () => {
        const data = Object.fromEntries(new FormData(form));
        if (op === "activity") data.weekday = Number(data.weekday);
        await call({ op, assignmentId, ...data });
        await load();
        showToast("تم الحفظ بنجاح", "success");
      });
    }
  }
  sel.onchange = busy($("#refreshTeaching"), classroom);
  $("#refreshTeaching").onclick = busy($("#refreshTeaching"), load);
  try {
    await load();
  } catch (e) {
    status.textContent = e.message;
  }
}
