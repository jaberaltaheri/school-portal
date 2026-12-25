import { app } from "./firebase-config.js";
import {
  getFunctions,
  httpsCallable,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-functions.js";
const call = httpsCallable(getFunctions(app, "us-central1"), "schoolAssistant", { timeout: 45000 });
export const assistant = async (data) => (await call(data)).data;
export function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export function displayReport(answer) {
  const box = element("article", undefined, "ai-reply");
  box.append(element("h3", answer.title), element("p", answer.description));
  if (answer.headers.length) {
    if (!answer.rows.length) {
      box.append(element("p", "لا توجد سجلات تطابق هذا النطاق."));
      return box;
    }
    const wrap = element("div", undefined, "ai-table"),
      table = element("table"),
      tr = table.createTHead().insertRow();
    for (const h of answer.headers) {
      const th = element("th", h);
      th.scope = "col";
      tr.append(th);
    }
    const body = table.createTBody();
    for (const row of answer.rows) {
      const tr = body.insertRow();
      for (const cell of row) tr.append(element("td", cell));
    }
    wrap.append(table);
    box.append(wrap);
    if (answer.totalRows > answer.rows.length)
      box.append(
        element(
          "small",
          "المعروض " +
            answer.rows.length +
            " من " +
            answer.totalRows +
            " نتيجة. ضيّق نطاق التقرير لعرض نتائج أخرى.",
        ),
      );
  }
  return box;
}
