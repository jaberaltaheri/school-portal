const catalog = require("./catalog.json");
const labels = {
  new: "جديد",
  pending: "قيد الانتظار",
  review: "قيد المراجعة",
  info: "بانتظار معلومات",
  approved: "مقبول",
  rejected: "مرفوض",
  completed: "مكتمل",
  cancelled: "ملغى",
};
const transitions = {
  new: ["pending", "review"],
  pending: ["review"],
  review: ["info", "approved", "rejected"],
  info: ["review"],
  approved: ["completed"],
};
function check(condition, message, code = "invalid-argument") {
  if (!condition) throw Object.assign(new Error(message), { portalCode: code });
}
function clean(value, max = 2000) {
  check(
    typeof value === "string" && value.trim().length > 0 && value.length <= max,
    "تحقق من الحقول المطلوبة وطول النص.",
  );
  return value.trim();
}
function validDate(v) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !isNaN(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
function form(type, input) {
  check(Object.hasOwn(catalog, type) && input && typeof input === "object", "خدمة غير صالحة.");
  const result = {};
  for (const [key, label, kind, required = true] of catalog[type].fields) {
    if (!required && !input[key]) continue;
    const v = clean(input[key], kind === "textarea" ? 2000 : 200);
    check(
      !(Array.isArray(kind) && !kind.includes(v)) &&
        (kind !== "date" || validDate(v)) &&
        (kind !== "time" || /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) &&
        (kind !== "tel" || /^[+()\d\s٠-٩-]{6,24}$/.test(v)),
      "تحقق من " + label,
    );
    result[key] = v;
  }
  check(!result.until || result.until >= result.date, "نهاية الغياب تسبق بدايته.");
  return result;
}
function canRead(actor, r) {
  return (
    actor.role === "admin" ||
    (actor.role === "student" && r.requesterUid === actor.uid) ||
    (actor.role === "parent" &&
      actor.children.some((c) => c.id === r.studentId) &&
      (r.requestType !== "contact" || r.requesterUid === actor.uid))
  );
}
function decide(actor, r, action, note) {
  check(canRead(actor, r), "لا توجد صلاحية.", "permission-denied");
  const admin = actor.role === "admin" && actor.uid !== r.requesterUid;
  const owner = actor.uid === r.requesterUid;
  if (action === "cancelled")
    check(owner && ["new", "pending"].includes(r.status), "يتعذر إلغاء الطلب.");
  else if (action === "supply") check(owner && r.status === "info", "الطلب لا ينتظر ردك.");
  else {
    check(admin, "القرار متاح للإدارة فقط.", "permission-denied");
    if (!["note", "response"].includes(action))
      check(transitions[r.status]?.includes(action), "تغيّرت حالة الطلب أو لا يسمح بهذا الإجراء.");
  }
  if (["info", "rejected", "supply", "note", "response"].includes(action)) clean(note);
  return action === "supply" ? "review" : ["note", "response"].includes(action) ? r.status : action;
}
function attachment(input) {
  check(
    input && typeof input.data === "string" && input.data.length <= 2796204,
    "الحد الأقصى للمرفق ٢ ميغابايت.",
  );
  const bytes = Buffer.from(input.data, "base64");
  const ext = clean(input.name, 160).split(".").pop().toLowerCase();
  const types = {
    pdf: ["application/pdf", "255044462d"],
    jpg: ["image/jpeg", "ffd8ff"],
    jpeg: ["image/jpeg", "ffd8ff"],
    png: ["image/png", "89504e470d0a1a0a"],
  };
  check(
    Object.hasOwn(types, ext) &&
      bytes.length <= 2097152 &&
      types[ext][0] === input.type &&
      bytes.subarray(0, 8).toString("hex").startsWith(types[ext][1]),
    "حجم الملف أو نوعه أو محتواه غير مسموح.",
  );
  return {
    bytes,
    type: types[ext][0],
    name: input.name.replace(/[/\\\x00-\x1f]/g, "_"),
  };
}
module.exports = {
  catalog,
  labels,
  check,
  clean,
  form,
  canRead,
  decide,
  attachment,
};
