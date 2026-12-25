import { protectPage } from "./auth-guard.js";
import { auth } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { assistant, element, displayReport } from "./assistant-api.js";
const $ = (id) => document.getElementById(id);
const dashboards = {
  student: "student-dashboard.html",
  parent: "parent-dashboard.html",
  admin: "admin.html",
};
const audiences = {
  all_students: "جميع الطلاب",
  all_parents: "جميع أولياء الأمور",
  all_both: "الطلاب وأولياء الأمور",
};
let session,
  busy = false,
  epoch = 0,
  lastTool = "";
function clearChat() {
  epoch++;
  lastTool = "";
  $("messages").replaceChildren();
  $("info").textContent = "";
  $("question").value = "";
}
function reportError(e) {
  $("info").textContent = e?.message || "تعذّر الاتصال بالخادم.";
}
function append(node) {
  $("messages").append(node);
  node.scrollIntoView({ block: "nearest" });
}
function label(title, control) {
  const l = element("label", title);
  l.append(control);
  return l;
}
function editor(container, body) {
  const form = element("form", undefined, "ai-compose"),
    title = element("input"),
    message = element("textarea"),
    audience = element("select"),
    preview = element("button", "معاينة الإعلان");
  title.required = true;
  title.maxLength = 120;
  message.required = true;
  message.maxLength = 1000;
  message.value = body;
  message.rows = 4;
  for (const [key, name] of Object.entries(audiences)) audience.add(new Option(name, key));
  form.append(
    label("عنوان الإعلان", title),
    label("النص المقترح", message),
    label("المستلمون", audience),
    preview,
  );
  container.append(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (preview.disabled) return;
    preview.disabled = true;
    try {
      const draft = await assistant({
        op: "preview",
        title: title.value,
        body: message.value,
        audience: audience.value,
        nonce: crypto.randomUUID(),
      });
      const block = element("div", undefined, "ai-preview"),
        confirm = element("button", "تأكيد نشر الإعلان"),
        cancel = element("button", "العودة للتعديل");
      block.append(
        element("h4", draft.title),
        element("p", draft.body),
        element("p", "الجمهور: " + audiences[draft.audience]),
        confirm,
        cancel,
      );
      form.hidden = true;
      container.append(block);
      cancel.onclick = () => {
        block.remove();
        form.hidden = false;
      };
      confirm.onclick = async () => {
        confirm.disabled = cancel.disabled = true;
        try {
          const r = await assistant({
            op: "publish",
            draftId: draft.draftId,
            confirm: true,
          });
          if (r.published)
            block.replaceChildren(element("p", "تم نشر الإعلان. رقم الإشعار: " + r.id));
        } catch (e) {
          reportError(e);
          confirm.disabled = cancel.disabled = false;
        }
      };
    } catch (e) {
      reportError(e);
    } finally {
      preview.disabled = false;
    }
  };
}
async function ask(e) {
  e.preventDefault();
  if (busy || !session) return;
  const question = $("question").value.trim();
  if (!question) return;
  const token = epoch;
  busy = true;
  $("send").disabled = true;
  $("info").textContent = "جارٍ تحضير الإجابة…";
  append(element("p", "أنت · " + question, "ai-user"));
  try {
    const reply = await assistant({
      op: "ask",
      question,
      childId: $("child").value,
      grade: $("grade").value,
      studentSearch: $("studentSearch").value,
      term: $("term").value,
      yearId: $("yearId").value.trim(),
      start: $("start").value,
      end: $("end").value,
      previousTool: lastTool,
      model: $("model").checked,
      nonce: crypto.randomUUID(),
    });
    if (token !== epoch) return;
    lastTool = reply.tool;
    const box = displayReport(reply.answer);
    box.prepend(element("small", session.name));
    const copy = element("button", "نسخ الإجابة");
    const content = box.innerText || box.textContent;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(content);
        copy.textContent = "تم النسخ";
      } catch {
        $("info").textContent = "تعذر النسخ التلقائي.";
      }
    };
    box.append(copy);
    if (reply.tool === "draft" && session.role === "admin") editor(box, reply.draft);
    if (reply.tool === "guide" || reply.tool === "requests") {
      const a = element("a", " متابعة في مركز الخدمات");
      a.href = $("services").href;
      box.append(a);
    }
    append(box);
    $("info").textContent = "";
    $("question").value = "";
  } catch (e) {
    if (token === epoch) reportError(e);
  } finally {
    busy = false;
    $("send").disabled = !session;
  }
}
$("ask").onsubmit = ask;
$("newChat").onclick = clearChat;
for (const id of ["child", "yearId", "grade", "studentSearch", "term", "start", "end"])
  $(id).onchange = clearChat;
protectPage(["admin", "student", "parent"], async (identity) => {
  try {
    session = await assistant({ op: "session" });
    $("assistantName").textContent = document.title = session.name;
    $("back").href = dashboards[session.role];
    $("services").href = dashboards[session.role] + "#serviceCenter";
    $("childLabel").hidden = session.role === "admin";
    $("classLabel").hidden = $("studentSearchLabel").hidden = session.role !== "admin";
    for (const c of session.children) $("child").add(new Option(c.name + " · " + c.number, c.id));
    $("child").disabled = session.role === "student";
    $("modelLabel").hidden = !session.modelAvailable;
    $("mode").textContent = session.modelAvailable
      ? "التقارير تُحسب داخل المدرسة."
      : "وضع التقارير المحلية · مزوّد اللغة غير مفعّل";
    $("end").value = session.today;
    $("start").value = new Date(Date.parse(session.today) - 29 * 86400000)
      .toISOString()
      .slice(0, 10);
    const questions =
      session.role === "admin"
        ? [
            "كم عدد الطلاب المسجلين؟",
            "ما نسبة الحضور اليوم؟",
            "من لديه غياب متكرر؟",
            "ما المواد التي لم تُدخل درجاتها؟",
            "هل توجد طلبات جديدة؟",
            "ساعدني في إعداد إعلان للمدرسة",
          ]
        : [
            "ما نسبة حضوري؟",
            "ما متوسط الدرجات؟",
            "هل يوجد رد على طلبي؟",
            "كيف أقدم طلب شهادة قيد؟",
          ];
    for (const q of questions) {
      const b = element("button", q);
      b.onclick = () => {
        $("question").value = q;
        $("ask").requestSubmit();
      };
      $("suggestions").append(b);
    }
    $("info").textContent = "";
    $("send").disabled = false;
    onAuthStateChanged(auth, (u) => {
      if (!u || u.uid !== identity.uid) {
        clearChat();
        session = null;
        location.replace("index.html");
      }
    });
  } catch (e) {
    reportError(e);
  }
});
