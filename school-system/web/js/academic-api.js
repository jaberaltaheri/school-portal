import {
  collection,
  getDocs,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { app, db } from "./firebase-config.js";
import {
  getFunctions,
  httpsCallable,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-functions.js";
import { M, escapeHtml as esc, showToast } from "./utils.js";
const api = httpsCallable(getFunctions(app, "us-central1"), "schoolAcademics", {
  timeout: 45000,
});
export const call = async (data) => (await api(data)).data;
// One calendar request per page, shared when switching between children.
let calendarRequest;
export async function schoolDays(rows) {
  if (!rows.length) return rows;
  calendarRequest ??= call({ op: "calendar" }).catch((error) => {
    calendarRequest = undefined;
    throw error;
  });
  return M.withCalendar(rows, (await calendarRequest).calendar);
}
export const days = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
export const opts = (arr, select) =>
  arr
    .map((item) => {
      const [id, name] = Array.isArray(item) ? item : [item, item];
      return `<option value="${esc(id)}" ${id === select ? "selected" : ""}>${esc(name)}</option>`;
    })
    .join("");
export const table = (headers, rows) =>
  `<div class="table-container"><table><thead><tr>${headers.map((h) => "<th>" + esc(h) + "</th>").join("")}</tr></thead><tbody>${rows.map((row) => "<tr>" + row.map((cell) => "<td>" + esc(cell ?? "—") + "</td>").join("") + "</tr>").join("") || '<tr><td colspan="' + headers.length + '">لا توجد بيانات لهذه الفترة.</td></tr>'}</tbody></table></div>`;
export function activities(items) {
  const schedule = items
    .filter((i) => i.kind === "lesson")
    .sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
  const work = items
    .filter((i) => i.kind !== "lesson")
    .sort((a, b) => a.date.localeCompare(b.date));
  return (
    "<h3>جدول الحصص الأسبوعي</h3>" +
    table(
      ["اليوم", "الوقت", "المادة", "الحصة", "المعلم"],
      schedule.map((i) => [days[i.weekday], i.time, i.subject, i.title, i.teacherName]),
    ) +
    "<h3>الواجبات والاختبارات</h3>" +
    table(
      ["التاريخ", "النوع", "المادة", "العنوان", "التفاصيل"],
      work.map((i) => [
        i.date,
        i.kind === "exam" ? "اختبار" : "واجب",
        i.subject,
        i.title,
        i.details,
      ]),
    )
  );
}
export function busy(button, fn) {
  return async (ev) => {
    ev?.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try {
      await fn(ev);
    } catch (e) {
      showToast(e.message || "تعذر إتمام الإجراء", "error");
      const status = document.querySelector("#academicStatus");
      if (status) status.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
}
export function printable(root, title) {
  const container = document.createElement("div");
  container.className = "ac-print";
  const h = document.createElement("h1");
  h.textContent = title;
  container.append(h, root.cloneNode(true));
  document.body.append(container);
  document.body.classList.add("ac-printing");
  try {
    window.print();
  } finally {
    container.remove();
    document.body.classList.remove("ac-printing");
  }
}
let library;
export async function excel(title, headers, rows) {
  if (!rows.length) throw new Error("لا توجد صفوف للتصدير.");
  library ??= new Promise((ok, fail) => {
    const tag = document.createElement("script");
    tag.src = "vendor/exceljs.min.js";
    tag.onload = ok;
    tag.onerror = () => {
      library = null;
      fail(Error("تعذر فتح أداة Excel"));
    };
    document.head.append(tag);
  });
  await library;
  const wb = new window.ExcelJS.Workbook(),
    sheet = wb.addWorksheet("School", {
      views: [
        {
          rightToLeft: document.documentElement.dir === "rtl",
          state: "frozen",
          ySplit: 1,
        },
      ],
    });
  sheet.addRow(headers);
  sheet.addRows(rows);
  sheet.columns.forEach((c, i) => {
    c.width = Math.min(
      48,
      Math.max(17, ...[headers, ...rows.slice(0, 200)].map((r) => String(r[i] ?? "").length + 4)),
    );
  });
  sheet.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF17395F" },
    };
  });
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: rows.length + 1, column: headers.length },
  };
  const a = document.createElement("a");
  a.download = title.replace(/[\\/:*?"<>|]/g, "-") + ".xlsx";
  a.href = URL.createObjectURL(
    new Blob([await wb.xlsx.writeBuffer()], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// Use the configured classes and sections. Older schools may only have a student directory.
export async function setupClassSelectors(catalog, classSelect, sectionSelect, filter) {
  let directory = [];
  const configured = catalog.classes?.length && catalog.sections?.length;
  if (!configured) {
    const snapshot = await getDocs(collection(db, "students"));
    directory = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
  }
  function options(select, label, values) {
    if (!select) return;
    const unique = [...new Set(values.filter(Boolean).map(String))].sort((a, b) =>
      a.localeCompare(b, "ar"),
    );
    select.replaceChildren(
      new Option(label, ""),
      ...unique.map((value) => new Option(value, value)),
    );
  }
  const classes = configured ? catalog.classes : directory.map((student) => student.class);
  options(classSelect, "اختر الصف", classes);
  options(filter, "جميع الصفوف", classes);
  classSelect?.addEventListener("change", () => {
    const selected = classSelect.value;
    const sections = configured
      ? catalog.sections
      : directory.filter((s) => String(s.class) === selected).map((s) => s.section);
    options(sectionSelect, "اختر الشعبة", selected ? sections : []);
  });
  return Object.fromEntries(directory.map((student) => [student.id, student]));
}

// Discard an in-flight response when the teacher changes the selected date, exam or class.
export async function loadRoster(scope, button, studentsMap) {
  const selection = scope();
  button.disabled = true;
  try {
    const { roster } = await call({
      op: "roster",
      class: selection.class,
      section: selection.section,
    });
    if (JSON.stringify(selection) !== JSON.stringify(scope()))
      throw Error("تغيّر الاختيار. أعد التحميل.");
    for (const student of roster) studentsMap[student.id] = student;
    return roster.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"));
  } finally {
    button.disabled = false;
  }
}
