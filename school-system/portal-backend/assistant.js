const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { randomUUID } = require("node:crypto");
const policy = require("./policy");
const provider = require("./assistant-provider");
const reports = require("./assistant-reports");
const uidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const allowedAudience = ["all_students", "all_parents", "all_both"];
function validateText(value, max = 100) {
  if (value == null || value === "") return "";
  return policy.clean(value, max);
}
function studentFor(actor, id) {
  if (actor.role === "admin") return null;
  const child = actor.children.find((c) => c.id === (id || actor.children[0]?.id));
  policy.check(child, "الطالب غير مرتبط بالحساب.", "permission-denied");
  return child;
}
async function reserve(db, uid, nonce) {
  policy.check(uidPattern.test(nonce), "معرّف الرسالة غير صالح.");
  const ref = db.collection("aiUsage").doc(uid),
    minute = Math.floor(Date.now() / 60000),
    day = reports.today();
  await db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data() || {};
    const recent = old.minute === minute ? old.recent || [] : [];
    const daily = old.day === day ? old.daily || 0 : 0;
    policy.check(!recent.includes(nonce), "تم استلام هذه الرسالة سابقًا.", "already-exists");
    policy.check(
      recent.length < (Number(process.env.AI_PER_MINUTE) || 12) &&
        daily < (Number(process.env.AI_PER_DAY) || 100),
      "اكتمل حد استخدام المساعد. حاول لاحقًا.",
      "resource-exhausted",
    );
    tx.set(ref, { minute, day, daily: daily + 1, recent: [...recent, nonce] });
  });
}
module.exports = function buildAssistant({ db, identity }) {
  const settings = {
    region: "us-central1",
    timeoutSeconds: 45,
    secrets: process.env.SCHOOL_AI_USE_SECRET === "true" ? ["SCHOOL_AI_KEY"] : [],
  };
  return onCall(settings, async ({ auth, data }) => {
    try {
      policy.check(auth, "سجّل الدخول أولًا.", "unauthenticated");
      const d = data || {},
        actor = await identity(auth, (q) => q.get());
      if (d.op === "session")
        return {
          name: process.env.SCHOOL_AI_NAME || "المساعد الذكي للمدرسة",
          role: actor.role,
          children: actor.children,
          modelAvailable: provider.enabled(),
          today: reports.today(),
        };
      if (d.op === "publish") {
        policy.check(
          actor.role === "admin" && d.confirm === true,
          "يتطلب النشر تأكيد المدير.",
          "permission-denied",
        );
        policy.check(uidPattern.test(d.draftId), "مسودة غير صالحة.");
        const ref = db.doc("aiDrafts/" + d.draftId);
        return await db.runTransaction(async (tx) => {
          const current = await identity(auth, (q) => tx.get(q));
          const draft = (await tx.get(ref)).data();
          policy.check(
            current.role === "admin" && draft?.owner === auth.uid,
            "المسودة غير متاحة.",
            "permission-denied",
          );
          if (draft.published) return { published: true, id: draft.published };
          policy.check(
            draft.expires.toMillis() > Date.now(),
            "انتهت صلاحية المسودة.",
            "failed-precondition",
          );
          const notice = db.collection("notifications").doc();
          tx.create(notice, {
            title: draft.title,
            message: draft.body,
            audienceType: draft.audience,
            channel: "internal",
            type: "إعلان مدرسي",
            createdByUid: auth.uid,
            createdAt: FieldValue.serverTimestamp(),
            createdAtIso: new Date().toISOString(),
            readBy: [],
          });
          tx.update(ref, { published: notice.id, body: FieldValue.delete() });
          tx.create(db.collection("auditLogs").doc(), {
            actionType: "نشر إعلان بعد معاينة المساعد",
            targetType: "notifications",
            targetId: notice.id,
            actorUid: auth.uid,
            createdAt: FieldValue.serverTimestamp(),
          });
          return { published: true, id: notice.id };
        });
      }
      policy.check(["ask", "preview"].includes(d.op), "عملية غير مدعومة.");
      await reserve(db, actor.uid, d.nonce);
      if (d.op === "preview") {
        policy.check(actor.role === "admin", "للإدارة فقط.", "permission-denied");
        const title = policy.clean(d.title, 120),
          body = policy.clean(d.body, 1000);
        policy.check(allowedAudience.includes(d.audience), "اختر جمهور الإعلان.");
        const draftId = randomUUID();
        await db.doc("aiDrafts/" + draftId).create({
          owner: actor.uid,
          title,
          body,
          audience: d.audience,
          expires: Timestamp.fromMillis(Date.now() + 15 * 60000),
        });
        return { draftId, title, body, audience: d.audience };
      }
      const question = policy.clean(d.question, 1000);
      let child = studentFor(actor, validateText(d.childId, 128));
      let grade = validateText(d.grade, 80),
        term = validateText(d.term, 100);
      if (actor.role !== "admin") grade = "";
      const namedTerm = question.match(/الفصل (?:الدراسي )?(الأول|الاول|الثاني|الثالث)/)?.[1];
      if (namedTerm) term = "الفصل الدراسي " + (namedTerm === "الاول" ? "الأول" : namedTerm);
      if (!term && /الفصل الحالي|الفصل الدراسي الحالي/.test(question)) {
        term = (await db.doc("schoolSettings/general").get()).get("currentTerm");
        if (!term)
          return {
            answer: reports.result(
              "الفصل الحالي غير محدد",
              "لم تُسجّل الإدارة الفصل الحالي في إعدادات المدرسة.",
            ),
            tool: "grades",
          };
      }
      const plan = await provider.planQuestion(
        question,
        actor.role,
        { tool: validateText(d.previousTool, 24) },
        d.model === true,
      );
      if (actor.role === "admin" && ["grades", "attendance", "requests"].includes(plan.tool)) {
        const queryName = question
          .match(
            /(?:درجات|درجة|حضور|غياب|طلبات|متوسط)\s+(?:الطالب|الطالبة)\s+([^؟?،:]{1,80})/u,
          )?.[1]
          ?.split(/\s+(?:في|من|خلال|اليوم)(?:\s|$)/u)[0]
          ?.trim();
        const target = validateText(d.studentSearch, 100) || queryName;
        if (target) {
          const collection = db.collection("students");
          const lookups = await Promise.all(
            ["name", "studentId"].map((k) => collection.where(k, "==", target).limit(2).get()),
          );
          const matches = new Map(lookups.flatMap((q) => q.docs).map((s) => [s.id, s]));
          if (matches.size !== 1)
            return {
              tool: plan.tool,
              answer: reports.result(
                "تحديد الطالب",
                matches.size
                  ? "تكرر اسم الطالب. أدخل رقمه المدرسي لتحديد الملف."
                  : "لم يُعثر على طالب مطابق. استخدم الاسم المسجّل أو الرقم المدرسي.",
              ),
            };
          const [record] = matches.values();
          child = {
            id: record.id,
            name: record.get("name"),
            grade: record.get("class"),
            section: record.get("section"),
          };
        }
      }
      const dates = reports.period(d, question);
      const answer = await reports.report({
        yearId: validateText(d.yearId, 40),
        db,
        actor,
        child,
        grade,
        term,
        plan,
        dates,
        question,
      });
      if (
        actor.role === "admin" &&
        ["search", "requests", "attendance", "grades"].includes(plan.tool)
      ) {
        await db.collection("auditLogs").add({
          actionType: "قراءة تقرير المساعد",
          tool: plan.tool,
          actorUid: actor.uid,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      return {
        tool: plan.tool,
        source: plan.source,
        answer,
        ...(plan.tool === "draft"
          ? {
              draft:
                plan.draft ||
                "يسرّ إدارة المدرسة إحاطتكم بـ[موضوع الإعلان]. يرجى [الإجراء المطلوب]. للاستفسار يمكنكم التواصل مع الإدارة عبر بوابة الخدمات.",
            }
          : {}),
      };
    } catch (e) {
      if (e.portalCode) throw new HttpsError(e.portalCode, e.message);
      console.warn("School assistant error", e.name || "Error");
      throw new HttpsError(
        "unavailable",
        "لم يمكن استرجاع الإجابة. تحقّق من الإعدادات وأعد المحاولة.",
      );
    }
  });
};
