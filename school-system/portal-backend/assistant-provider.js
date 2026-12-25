// Only the current question and role-appropriate tool names leave the school backend.
// Database results are rendered by trusted code; they are never fed back into the model.
const { check } = require("./policy");
const shared = ["attendance", "grades", "requests", "announcements", "guide", "study", "unknown"];
const staff = ["statistics", "search", "draft"];
const available = (role) => (role === "admin" ? [...shared, ...staff] : shared);
const modes = [
  "overview",
  "repeat",
  "classes",
  "unmarked",
  "compare",
  "missing",
  "support",
  "subjects",
  "entries",
  "reply",
  "urgent",
  "history",
  "pending",
];
const normalize = (s) =>
  s
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/[\u064b-\u065f]/g, "")
    .replace(/ى/g, "ي");
function localPlan(q, context = {}) {
  const s = normalize(q);
  let tool = "unknown",
    mode = "overview",
    filter = "",
    draft = "";
  if (/غير مسموح|احذف|عد[ّل]ل درجات|وافق علي|ارفض الطلب|اعتمد الطلب/.test(s)) tool = "unknown";
  else if (/سياس|لائح|عقوب|نظام العقوبات/.test(s)) tool = "unknown";
  else if (/كيف.*(طلب|اقدم|استخدم)|ساعدني.*(طلب|مقابل)|اريد.*تقديم/.test(s)) tool = "guide";
  else if (/(?:مسود|صياغ|صغ|اكتب).*(?:رد|جواب).*طلب/.test(s)) {
    tool = "requests";
    mode = "reply";
  } else if (/(اكتب|اعداد|صغ|مسود|حسن|صيغ|تذكير|رسالة لاولياء).*(اعلان|رسال|تذكير)|مسوده/.test(s)) {
    tool = "draft";
    draft = q.includes("：") ? q.split("：").pop() : q.split(/[:：]/).slice(1).join(":").trim();
  } else if (/اعلان|تعميم|اشعار/.test(s)) tool = "announcements";
  else if (/طلب|طلبات|شكوي|شكاو|اقتراح|رد الاداره/.test(s)) {
    tool = "requests";
    mode = /مسود|صياغ|صغ/.test(s)
      ? "reply"
      : /عاجل|وقت|متاخر/.test(s)
        ? "urgent"
        : /مراجع|انتظار|جديد/.test(s)
          ? "pending"
          : /رد|سجل|تاريخ|لخص/.test(s)
            ? "history"
            : "overview";
  } else if (/حضور|حضوري|غياب|تغيب|غائب|تاخر|حاضر/.test(s)) {
    tool = "attendance";
    mode = /متكرر|تكرر/.test(s)
      ? "repeat"
      : /مقارن|قارن|فترتين/.test(s)
        ? "compare"
        : /لم يسجل|لم يرصد|لم يتم|غير مسجل/.test(s)
          ? "unmarked"
          : /صفوف|الفصول|اعلي/.test(s)
            ? "classes"
            : "overview";
  } else if (/درج|مواد|ماد[هة]|متوسط|اداء|التحصيل|الدعم/.test(s)) {
    tool = "grades";
    mode = /لم (?:تدخل|يدخل|ترصد|يرصد)|بلا درج|غير مرصود|ناقص|مفقود/.test(s)
      ? "missing"
      : /دعم|انتباه|ضعيف/.test(s)
        ? "support"
        : /صفوف|فصول|قارن/.test(s)
          ? "classes"
          : /متوسط|معدل/.test(s)
            ? "subjects"
            : /اعرض درجات|درجاتي|درجات ابني|درجات ابنتي/.test(s)
              ? "entries"
              : "subjects";
  } else if (/عدد (?:الطلاب|الطلبه|الطلبة)|احصا|المسجلين|تقرير اداري/.test(s)) tool = "statistics";
  else if (/ابحث|بحث عن|ابحث عن|اعرض الطالب|طلاب الصف/.test(s)) {
    tool = "search";
    filter = q.replace(/^.*?(?:عن|الطالب|الصف)\s*/, "").trim();
  } else if (/ذاكر|دراس|مذاكر|للمعلم|اسال/.test(s)) tool = "study";
  else if (/الفتره|بالامس|واليوم|وايضا/.test(s) && context.tool) tool = context.tool;
  return { tool, mode, filter, draft };
}
function redact(s) {
  return s
    .replace(/(?:Bearer\s+\S+|sk-[\w-]{12,}|AIza[\w-]{20,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/gi, "[محجوب]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, "[بريد محجوب]")
    .replace(/(?:\+?\d[ -]?){9,15}/g, "[رقم محجوب]");
}
function validatePlan(plan, allowed) {
  check(plan && allowed.includes(plan.tool), "الأداة غير متاحة لهذا الدور.", "permission-denied");
  check(!plan.mode || modes.includes(plan.mode), "نوع التقرير غير مدعوم.");
  for (const [key, max] of [
    ["filter", 100],
    ["draft", 1000],
  ])
    check(
      plan[key] === undefined || (typeof plan[key] === "string" && plan[key].length <= max),
      "رد مزوّد غير صالح.",
    );
  return {
    tool: plan.tool,
    mode: plan.mode || "overview",
    filter: plan.filter || "",
    draft: plan.draft || "",
  };
}
function enabled() {
  return !!(
    process.env.SCHOOL_AI_MODEL &&
    process.env.SCHOOL_AI_KEY &&
    process.env.SCHOOL_AI_ENDPOINT
  );
}
async function planQuestion(question, role, context, useProvider) {
  const allowed = available(role);
  if (useProvider) check(enabled(), "مزوّد اللغة غير مفعّل.", "failed-precondition");
  if (!useProvider)
    return {
      ...validatePlan(localPlan(question, context), allowed),
      source: "local",
    };
  const endpoint = new URL(process.env.SCHOOL_AI_ENDPOINT);
  check(endpoint.protocol === "https:", "عنوان مزوّد النموذج غير صالح.", "failed-precondition");
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      tool: { type: "string", enum: allowed },
      mode: { type: "string", enum: modes },
      filter: { type: "string" },
      draft: { type: "string" },
    },
    required: ["tool", "mode", "filter", "draft"],
  };
  const instruction =
    "أنت موجّه أسئلة لنظام مدرسة عربي. اختر أداة واحدة فقط. attendance للحضور وgrades للدرجات وrequests للخدمات وguide لخطوات الاستخدام. لا تنشئ أرقاماً أو حقائق أو سياسة مدرسية. اختر unknown للأسئلة غير المدعومة. لا تقرر صلاحيات أو تنفذ عمليات. filter نص بحث قصير أو رقم طلب مذكور. draft فقط لصياغة إعلان بناءً على معلومات السؤال، دون اختراع مواعيد أو ادعاء نشر. الردود الإدارية مسودات. الرد على السؤال السابق يتعلق بالأداة " +
    (allowed.includes(context.tool) ? context.tool : "unknown");
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.SCHOOL_AI_KEY,
    },
    body: JSON.stringify({
      model: process.env.SCHOOL_AI_MODEL,
      temperature: 0,
      max_tokens: 550,
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: redact(question) },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "choose_report",
            description: "Select an authorized report or draft",
            parameters: schema,
          },
        },
      ],
      tool_choice: { type: "function", function: { name: "choose_report" } },
    }),
  });
  check(response.ok, "تعذّر اتصال مزوّد النموذج. ألغِ خيار النموذج وأعد المحاولة.", "unavailable");
  const result = await response.json();
  const choice = result.choices?.[0]?.message?.tool_calls?.[0]?.function;
  check(choice?.name === "choose_report", "لم يُرجع المزود أداة صالحة.", "unavailable");
  return {
    ...validatePlan(JSON.parse(choice.arguments), allowed),
    source: "model",
  };
}
module.exports = {
  available,
  planQuestion,
  validatePlan,
  enabled,
  normalize,
  redact,
};
