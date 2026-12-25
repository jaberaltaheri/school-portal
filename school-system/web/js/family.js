import { call, activities } from "./academic-api.js";
import { escapeHtml as esc } from "./utils.js";
let requestId = 0;
export function scopeYears(id, rows, current, change) {
  const el = document.getElementById(id);
  if (!el) return;
  el.replaceChildren();
  const years = [...new Set(rows.map((g) => g.yearId || "أرشيف بلا سنة"))].sort().reverse();
  if (!years.length) years.push(current || "أرشيف بلا سنة");
  years.forEach((y) => el.add(new Option(y, y)));
  el.value = years.includes(current) ? current : years[0];
  el.onchange = change;
}
export async function showFamily(studentId) {
  const root = document.querySelector("#familyStudy");
  if (!root) return;
  const epoch = ++requestId;
  root.textContent = "جارٍ تحديث الجدول…";
  try {
    const { items, school } = await call({ op: "family", studentId });
    if (requestId !== epoch) return;
    root.innerHTML =
      '<p class="eyebrow">' +
      esc(school.yearId) +
      " • " +
      esc(school.termId) +
      "</p>" +
      activities(items);
  } catch (e) {
    if (requestId === epoch) root.textContent = "تعذّر تحميل الأنشطة. " + e.message;
  }
}
