const M = require("./metrics");
const readCalendar = require("./calendar");
const P = require("./policy");
const { normalize, redact } = require("./assistant-provider");

const DAY = 86400000;
const today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
const shift = (v, n) => new Date(Date.parse(v) + DAY * n).toISOString().slice(0, 10);
function period(d, q) {
  q = q.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c)));
  let end = d.end || today();
  P.check(
    typeof end === "string" && /^\d{4}-\d{2}-\d{2}$/.test(end) && !isNaN(Date.parse(end)),
    "تحقق من نهاية الفترة.",
  );
  let start = d.start || shift(end, -29);
  if (/اليوم/.test(q)) start = end = today();
  if (/الأمس|امس|أمس/.test(q)) start = end = shift(today(), -1);
  const dates = q.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (dates?.length) {
    start = dates[0];
    end = dates[1] || start;
  }
  for (const v of [start, end])
    P.check(
      typeof v === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(v) &&
        !isNaN(Date.parse(v)) &&
        shift(v, 0) === v,
      "تحقق من التاريخ.",
    );
  P.check(
    start <= end && Date.parse(end) - Date.parse(start) < 366 * DAY,
    "اختر فترة لا تتجاوز سنة.",
  );
  if (dates?.length > 2) {
    P.check(dates.length === 4, "أدخل بداية ونهاية كل فترة.");
    const other = period({ start: dates[2], end: dates[3] }, "");
    return { start, end, other };
  }
  return { start, end };
}
// Stop rather than returning incomplete statistics. Query only authorized rows for families.
async function rows(query, fields) {
  const snap = await query
    .select(...fields)
    .limit(5001)
    .get();
  P.check(snap.size <= 5000, "نطاق القراءة كبير. حدّد صفًا أو فترة أقصر.", "resource-exhausted");
  return snap.docs.map((s) => ({ ...s.data(), id: s.id }));
}
const safe = (v) => redact(String(v ?? "")).slice(0, 650);
function result(title, description, headers = [], data = []) {
  const output = {
    title,
    description,
    headers,
    rows: [],
    totalRows: data.length,
  };
  const budget = Math.min(64000, Math.max(4000, Number(process.env.AI_OUTPUT_BYTES) || 24000));
  let used = Buffer.byteLength(JSON.stringify(output));
  for (const row of data.slice(0, 60)) {
    const cells = row.map(safe);
    used += Buffer.byteLength(JSON.stringify(cells)) + 1;
    if (used > budget) break;
    output.rows.push(cells);
  }
  return output;
}
function scope(db, group, actor, child, grade) {
  let query = db.collection(group);
  if (actor.role !== "admin" || child) query = query.where("studentId", "==", child.id);
  else if (grade) query = query.where("class", "==", grade);
  return query;
}
async function roster(db, grade) {
  const base = db.collection("students");
  return rows(grade ? base.where("class", "==", grade) : base, [
    "name",
    "studentId",
    "class",
    "section",
  ]);
}
function counts(items, fn) {
  const m = new Map();
  for (const x of items) {
    const k = fn(x);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}
function groupBy(items, fn) {
  const m = new Map();
  for (const x of items) {
    const k = fn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return [...m];
}
async function attendance(ctx) {
  const { db, actor, child, grade, dates, plan } = ctx;
  const { start, end } = dates;
  const span = Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1;
  const other = dates.other || {
    start: shift(start, -span),
    end: shift(start, -1),
  };
  const lower = plan.mode === "compare" && other.start < start ? other.start : start;
  const upper = plan.mode === "compare" && other.end > end ? other.end : end;
  let q = scope(db, "attendance", actor, child, grade);
  // Avoid composite-index requirements for child/class filters. The scoped read is capped.
  if (!child && !grade) q = q.where("date", ">=", lower).where("date", "<=", upper);
  if (ctx.yearId) q = q.where("yearId", "==", ctx.yearId);
  const records = await rows(q, [
    "studentId",
    "studentName",
    "class",
    "date",
    "status",
    "isSchoolDay",
    "holiday",
    "voided",
    "yearId",
    "termId",
  ]);
  const calendar = await readCalendar(db);
  const relevant = records.filter(
    (r) => r.date >= lower && r.date <= upper && (!ctx.term || r.termId === ctx.term),
  );
  const cleaned = M.attendance(M.withCalendar(relevant, calendar));
  const all = cleaned.records,
    current = all.filter((r) => r.date >= start && r.date <= end);
  const summary = (rs) => {
    const a = M.attendance(rs);
    return [
      a.present,
      a.absent,
      a.late,
      a.excused,
      M.format(a.absenceRate, "٪"),
      M.format(a.excusedRate, "٪"),
      M.format(a.attendanceRate, "٪"),
    ];
  };
  const caption =
    start +
    " — " +
    end +
    " · الحضور يشمل المتأخر. مقام النسب جميع الأيام المرصودة عدا الإجازات. الغياب بعذر " +
    M.format(M.attendance(current).excusedRate, "٪") +
    " · دون عذر " +
    M.format(M.attendance(current).absenceRate, "٪") +
    (cleaned.conflicts ? " · تعارضات مستبعدة " + cleaned.conflicts : "");
  if (plan.mode === "unmarked") {
    P.check(start === end, "اختر يومًا واحدًا لمعرفة من لم يُرصد حضوره.");
    if (
      calendar.some((y) => (!ctx.yearId || y.yearId === ctx.yearId) && y.holidays.includes(start))
    )
      return result("إجازة مدرسية", "لا يلزم رصد الحضور في هذا التاريخ.");
    const marked = new Set(current.map((r) => r.studentId));
    const school = child
      ? [{ id: child.id, name: child.name, class: child.grade }]
      : await roster(db, grade);
    return result(
      "لم يُرصد الحضور",
      caption,
      ["الطالب", "الصف"],
      school.filter((s) => !marked.has(s.id)).map((s) => [s.name, s.class]),
    );
  }
  if (plan.mode === "repeat") {
    const threshold = Math.max(2, Number(process.env.AI_ABSENCE_THRESHOLD) || 3);
    return result(
      "الغياب المتكرر",
      caption + " حد التنبيه " + threshold + " أيام غياب.",
      ["الطالب", "أيام الغياب"],
      groupBy(
        current.filter((r) => r.status === "غائب"),
        (r) => r.studentId,
      )
        .filter(([, v]) => v.length >= threshold)
        .sort((a, b) => b[1].length - a[1].length)
        .map(([id, v]) => [v[0].studentName || id, v.length]),
    );
  }
  const headers = [
    "النطاق",
    "حاضر",
    "غائب دون عذر",
    "متأخر",
    "غائب بعذر",
    "نسبة الغياب دون عذر",
    "نسبة الغياب بعذر",
    "نسبة الحضور",
  ];
  if (plan.mode === "compare")
    return result("مقارنة الحضور", caption, headers, [
      [
        other.start + " — " + other.end,
        ...summary(all.filter((r) => r.date >= other.start && r.date <= other.end)),
      ],
      [start + " — " + end, ...summary(current)],
    ]);
  if (plan.mode === "classes")
    return result(
      "الحضور والغياب حسب الصف",
      caption,
      headers,
      groupBy(current, (r) => r.class || "غير محدد")
        .map(([k, v]) => [k, ...summary(v)])
        .sort((a, b) => parseFloat(b[5]) - parseFloat(a[5])),
    );
  return result("سجل الحضور", caption, headers, [
    [child?.name || grade || "المدرسة", ...summary(current)],
  ]);
}
async function grades(ctx) {
  const { db, actor, child, grade, plan, term } = ctx;
  let source = scope(db, "grades", actor, child, grade);
  if (ctx.yearId) source = source.where("yearId", "==", ctx.yearId);
  const entries = await rows(source, [
    "studentId",
    "studentName",
    "class",
    "termId",
    "subject",
    "subjectName",
    "grade",
    "score",
    "maxGrade",
    "maxScore",
    "examType",
    "yearId",
    "assessmentId",
    "voided",
  ]);
  const records = M.grades(
    entries.filter(
      (r) =>
        (!ctx.yearId || r.yearId === ctx.yearId) &&
        (!term || (r.termId || "الفصل الدراسي الأول") === term),
    ),
  ).valid.map((r) => ({
    ...r,
    mark: Number(r.grade ?? r.score),
    max: Number(r.maxGrade ?? r.maxScore),
    name: r.subject || r.subjectName || "غير محدد",
  }));
  const totals = (rs) => {
    const x = M.grades(rs);
    return [x.points, x.maximum];
  };
  const caption =
    (term || "جميع الفصول الدراسية") +
    " · متوسط مرجّح = مجموع الدرجات ÷ مجموع النهايات العظمى. " +
    records.length +
    " تقييم مسجّل صالح. المتوسط: " +
    M.format(M.grades(records).average, "٪") +
    ".";
  if (plan.mode === "entries")
    return result(
      "الدرجات المسجّلة",
      caption,
      ["المادة", "التقييم", "الفصل", "الدرجة", "النهاية العظمى"],
      records.map((r) => [r.name, r.examType, r.termId || "الفصل الدراسي الأول", r.mark, r.max]),
    );
  if (plan.mode === "missing") {
    const subjects = (await db.doc("schoolSettings/catalog").get()).get("subjects");
    if (!Array.isArray(subjects))
      return result("المواد غير المرصودة", "لا يتوفر دليل مواد معتمد للمقارنة.");
    const recorded = new Set(records.map((r) => normalize(r.name)));
    return result(
      "مواد الدليل بلا درجة مسجلة في النطاق",
      caption + " لا يحدد الدليل وحده المواد المفروضة على كل طالب.",
      ["المادة"],
      subjects.filter((s) => typeof s === "string" && !recorded.has(normalize(s))).map((s) => [s]),
    );
  }
  const groups = groupBy(records, (r) =>
    plan.mode === "classes" ? r.class : plan.mode === "support" && !child ? r.studentId : r.name,
  );
  const limit = Number(process.env.AI_SUPPORT_PERCENT) || 60;
  const data = groups
    .map(([key, v]) => {
      const [score, max] = totals(v);
      return [
        plan.mode === "support" && !child ? v[0].studentName || key : key,
        v.length,
        score,
        max,
        M.format(M.grades(v).average, "٪"),
      ];
    })
    .sort((a, b) => parseFloat(a[4]) - parseFloat(b[4]));
  return result(
    "الأداء الأكاديمي" + (child ? " · " + child.name : ""),
    caption + (plan.mode === "support" ? " مؤشر دعم قابل للضبط: أقل من " + limit + "٪." : ""),
    [
      plan.mode === "classes" ? "الصف" : plan.mode === "support" && !child ? "الطالب" : "المادة",
      "التقييمات",
      "المجموع",
      "النهاية العظمى",
      "المتوسط",
    ],
    data.filter((r) => plan.mode !== "support" || parseFloat(r[4]) < limit),
  );
}
// Extract complete sentences from the supplied text, keeping the source wording.
function excerpt(text) {
  const parts = String(text || "")
    .split(/(?<=[.!؟؛])\s+|\n+/)
    .map((v) => v.trim())
    .filter(Boolean);
  return safe(parts.slice(0, 2).join(" "));
}
async function requests(ctx) {
  const { actor, db, child, plan, question } = ctx;
  let q = db.collection("serviceRequests");
  if (child) q = q.where("studentId", "==", child.id);
  const items = (
    await rows(q, [
      "requestType",
      "requesterUid",
      "studentId",
      "studentName",
      "status",
      "createdAt",
      "requestedDate",
      "updatedAt",
    ])
  ).filter((r) => P.canRead(actor, r));
  const key = question.match(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i)?.[0] || plan.filter;
  let selected = items.filter((r) => !key || r.id === key || r.studentName?.includes(key));
  const kind = Object.keys(P.catalog).find((k) =>
    ({
      absence: /غياب/,
      leave: /استئذان|خروج/,
      meeting: /موعد|لقاء/,
      late: /تأخر/,
      document: /شهادة|وثيقة/,
      contact: /شكاوى|شكوى|اقتراح/,
      correction: /تصحيح/,
    })[k]?.test(question),
  );
  if (kind) selected = selected.filter((r) => r.requestType === kind);
  if (plan.mode === "pending")
    selected = selected.filter((r) => ["new", "pending", "review"].includes(r.status));
  if (plan.mode === "urgent")
    selected = selected.filter(
      (r) =>
        ["new", "pending", "review"].includes(r.status) &&
        ((r.requestedDate &&
          r.requestedDate <= shift(today(), Math.max(0, Number(process.env.AI_DUE_DAYS ?? 2)))) ||
          r.createdAt.toMillis() <
            Date.now() - Math.max(1, Number(process.env.AI_WAIT_DAYS) || 3) * DAY),
    );
  selected.sort((a, b) => b.updatedAt.toMillis() - a.updatedAt.toMillis());
  if (["history", "reply"].includes(plan.mode) && selected.length) {
    if (selected.length > 1 && !key)
      return result(
        "اختر رقم طلب للاطلاع على سجلّه",
        "اذكر رقم الطلب في السؤال التالي.",
        ["الرقم", "الخدمة", "الحالة"],
        selected.map((r) => [r.id, P.catalog[r.requestType].label, P.labels[r.status]]),
      );
    const r = selected[0],
      ref = db.doc("serviceRequests/" + r.id),
      latest = await ref.get();
    P.check(
      latest.exists && P.canRead(actor, latest.data()),
      "الطلب غير متاح.",
      "permission-denied",
    );
    if (plan.mode === "reply") {
      P.check(actor.role === "admin", "مسودة الرد الإداري متاحة للإدارة.", "permission-denied");
      return result(
        "مسودة رد للإدارة",
        "بخصوص طلب «" +
          P.catalog[r.requestType].label +
          "»، يظهر في السجل أن حالته «" +
          P.labels[r.status] +
          "». يمكنكم متابعة الردود من تفاصيل الطلب. · راجع الصياغة وانسخها إلى خانة الرد في مركز الخدمات.",
      );
    }
    const hist = await rows(ref.collection("history").orderBy("createdAt", "desc"), [
      "status",
      "createdAt",
      "note",
      "slot",
    ]);
    const form = latest.get("formData") || {};
    return result(
      "سجل الطلب " + r.id,
      "من نص الطلب: " +
        safe(form.subject || form.reason || "") +
        " " +
        excerpt(form.detail || "") +
        " · الحالة: " +
        P.labels[r.status],
      ["التاريخ", "الحالة", "الرد", "الموعد المقترح"],
      hist.map((h) => [
        h.createdAt.toDate().toISOString().slice(0, 10),
        P.labels[h.status],
        h.note,
        h.slot ? h.slot.date + " " + h.slot.time : "",
      ]),
    );
  }
  return result(
    "طلبات الخدمات",
    "الحالة الحالية · " + selected.length + " طلب في النطاق.",
    ["رقم الطلب", "الطالب", "الخدمة", "الحالة", "التاريخ المطلوب"],
    selected.map((r) => [
      r.id,
      r.studentName,
      P.catalog[r.requestType]?.label,
      P.labels[r.status],
      r.requestedDate,
    ]),
  );
}
async function announcements({ db, actor, child, question }) {
  const audiences =
    actor.role === "admin"
      ? null
      : [
          "all",
          "all_both",
          actor.role === "parent" ? "all_parents" : "all_students",
          "class",
          "section",
        ];
  let q = db.collection("notifications");
  if (audiences) q = q.where("audienceType", "in", audiences);
  const items = await rows(q, [
    "audienceType",
    "targetClass",
    "targetSection",
    "title",
    "message",
    "channel",
    "createdAt",
  ]);
  const visible = items.filter(
    (r) =>
      r.channel !== "whatsapp" &&
      (actor.role === "admin"
        ? ["all", "all_both", "all_students", "all_parents", "class", "section"].includes(
            r.audienceType,
          )
        : !["class", "section"].includes(r.audienceType) ||
          (child.grade &&
            r.targetClass === child.grade &&
            (r.audienceType === "class" || r.targetSection === child.section))),
  );
  visible.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  return result(
    "الإعلانات المدرسية",
    "التعاميم المنشورة للجمهور المحدد؛ الرسائل الفردية في صندوق الإشعارات.",
    ["العنوان", "النص"],
    visible.map((r) => [r.title, /لخص|ملخص/.test(question) ? excerpt(r.message) : r.message]),
  );
}
async function report(ctx) {
  const { db, actor, grade, plan } = ctx;
  if (plan.tool === "attendance") return attendance(ctx);
  if (plan.tool === "grades") return grades(ctx);
  if (plan.tool === "requests") return requests(ctx);
  if (plan.tool === "announcements") return announcements(ctx);
  if (plan.tool === "statistics" || plan.tool === "search") {
    P.check(actor.role === "admin", "للإدارة فقط.", "permission-denied");
    const school = await roster(db, grade);
    if (plan.tool === "search") {
      const f = normalize(plan.filter || grade || "");
      return result(
        "دليل الطلاب",
        "نتائج الاسم أو الرقم أو الصف.",
        ["الطالب", "الرقم المدرسي", "الصف", "الشعبة"],
        school
          .filter((s) =>
            [s.id, s.name, s.studentId, s.class].some((v) =>
              normalize(String(v || "")).includes(f),
            ),
          )
          .map((s) => [s.name, s.studentId, s.class, s.section]),
      );
    }
    const requests = await rows(db.collection("serviceRequests"), ["status", "grade"]);
    const byStatus = counts(
      requests.filter((r) => !grade || r.grade === grade),
      (r) => r.status,
    );
    return result(
      "إحصاءات المدرسة",
      "لقطة حالية · " +
        school.length +
        " طالبًا · " +
        [...byStatus.values()].reduce((a, b) => a + b, 0) +
        " طلب.",
      ["الفئة", "العدد"],
      [
        ...[...counts(school, (r) => "طلاب الصف " + (r.class || "غير محدد"))],
        ...Object.entries(P.labels).map(([k, v]) => ["طلبات: " + v, byStatus.get(k) || 0]),
      ],
    );
  }
  if (plan.tool === "guide")
    return result(
      "دليل الخدمات",
      "افتح مركز الخدمات في لوحتك، واختر الطالب والخدمة. أدخل الحقول ثم راجع الطلب وأكّد إرساله. من «طلباتي» يمكنك قراءة الرد أو تقديم المعلومات المطلوبة.",
      ["الخدمة"],
      Object.values(P.catalog).map((x) => [x.label]),
    );
  if (plan.tool === "study")
    return result(
      "إرشاد دراسي عام",
      "اختر موضوعًا تعثّرت فيه، وحل تمرينًا دون الرجوع للحل. اكتب الخطوة التي توقفت عندها واسأل معلمك: كيف أتحقق من صحة هذه الخطوة؟",
    );
  if (plan.tool === "draft")
    return result("مسودة إعلان", "راجع النص والجمهور قبل النشر. لم يُرسل الإعلان.");
  return result(
    "معلومة غير متحققة",
    "لم أجد تقريرًا أو سياسة معتمدة تجيب عن هذا السؤال. يمكنك تحديد الطالب أو الفترة أو التواصل مع الإدارة.",
  );
}
module.exports = { report, period, today, shift, result };
