const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue } = require("firebase-admin/firestore");
const { createHash } = require("node:crypto");
const M = require("./metrics");
const readCalendar = require("./calendar");
const first = "الفصل الدراسي الأول";
const defaultTerms = [first, "الفصل الدراسي الثاني", "الفصل الدراسي الثالث"];
const key = (...v) => "v2_" + createHash("sha256").update(JSON.stringify(v)).digest("hex");
const fail = (ok, message = "تحقق من الحقول المطلوبة.", code = "invalid-argument") => {
  if (!ok) throw new HttpsError(code, message);
};
const allow = (ok) => fail(ok, "لا تملك صلاحية هذا الإجراء.", "permission-denied");
function text(v, n = 80, optional = false) {
  fail(typeof v === "string" && v.trim().length <= n && (optional || v.trim().length > 0));
  return v.trim();
}
function id(v) {
  v = text(v, 200);
  fail(!v.includes("/") && v !== "." && v !== "..");
  return v;
}
function day(v) {
  fail(M.validDay(v), "التاريخ غير صالح.");
  return v;
}
const pick = (x, keys) =>
  Object.fromEntries(keys.filter((k) => x[k] != null).map((k) => [k, x[k]]));
const flat = (s) => ({ ...s.data(), id: s.id });
const same = (a, b) => a.class === b.class && a.section === b.section;
const sameScope = (a, b) => same(a, b) && a.yearId === b.yearId && a.termId === b.termId;
const norm = (s) =>
  s
    .trim()
    .replace(/[\u064b-\u065f\u0670ـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/\s+/g, " ")
    .replace(/^ال/, "")
    .toLowerCase();
const scoped = (d) => ({
  yearId: text(d.yearId, 40),
  termId: text(d.termId, 60),
  class: text(d.class, 40),
  section: text(d.section, 40),
});
const scopeQuery = (q, s) =>
  q
    .where("yearId", "==", s.yearId)
    .where("termId", "==", s.termId)
    .where("class", "==", s.class)
    .where("section", "==", s.section);
function exam(s, d) {
  const subject = text(s.subject || d.subject),
    examType = text(d.examType),
    number = Number(d.number);
  fail(Number.isInteger(number) && number > 0 && number <= 9999, "رقم التقييم بين 1 و9999.");
  const maxGrade = Number(d.maxGrade);
  fail(Number.isFinite(maxGrade) && maxGrade > 0 && maxGrade <= 1000000);
  return {
    subject,
    examType,
    number,
    maxGrade,
    assessmentId: key(s.yearId, s.termId, s.class, s.section, norm(subject), examType, number),
  };
}
async function bounded(q, max = 500, tx) {
  const res = tx ? await tx.get(q.limit(max + 1)) : await q.limit(max + 1).get();
  fail(res.size <= max, "ضيّق نطاق البحث قبل المتابعة.", "resource-exhausted");
  return res.docs.map(flat);
}
module.exports = (db) => {
  const col = (n) => db.collection(n),
    ref = (n, v) => col(n).doc(id(v)),
    yr = (y) => ref("schoolYears", key(y));
  async function handler({ auth, data: d }) {
    fail(auth, "سجّل الدخول.", "unauthenticated");
    fail(d && typeof d.op === "string");
    const uid = auth.uid,
      uRef = ref("users", uid),
      who = (await uRef.get()).data() || {};
    const admin = auth.token.role === "admin" || who.role === "admin",
      teacher = who.role === "teacher" && who.active !== false;
    const now = new Date().toISOString(),
      today = new Date(Date.now() + 10800000).toISOString().slice(0, 10);
    const active = async () => {
      const general = (await db.doc("schoolSettings/general").get()).data() || {};
      return {
        legacyYear: general.legacyYear || general.academicYear || "2026 / 2027",
        yearId: general.academicYear || "2026 / 2027",
        termId: general.currentTerm || first,
      };
    };
    const validTeacher = async (tx, t) => {
      const v = (await tx.get(ref("users", t))).data();
      allow(v?.role === "teacher" && v.active !== false);
    };
    const audit = (tx, action, target, detail) =>
      tx.create(col("auditLogs").doc(), {
        performedByUid: uid,
        performedByEmail: auth.token.email || "",
        createdAtIso: now,
        createdAt: FieldValue.serverTimestamp(),
        actionType: action,
        targetType: "academics",
        targetId: target,
        description: detail,
        status: "success",
      });
    const transaction = (fn) =>
      db.runTransaction(async (tx) => {
        const user = (await tx.get(uRef)).data() || {};
        allow(
          admin
            ? auth.token.role === "admin" || user.role === "admin"
            : teacher && user.role === "teacher" && user.active !== false,
        );
        return fn(tx);
      });
    async function getScope(tx, write = false) {
      let s;
      if (admin) s = scoped(d);
      else {
        allow(teacher);
        const a = (await tx.get(ref("teachingAssignments", d.assignmentId))).data();
        allow(
          a &&
            a.teacherId === uid &&
            a.active &&
            (!a.ends || a.ends >= today) &&
            (!a.starts || a.starts <= today),
        );
        s = {
          ...scoped(a),
          subject: a.subject,
          canEdit: a.canEdit,
          canAttend: a.canAttend,
        };
      }
      const y = (await tx.get(yr(s.yearId))).data();
      s.holidays = y?.holidays || [];
      {
        const g = (await tx.get(db.doc("schoolSettings/general"))).data() || {};
        s.legacyYear = g.legacyYear || g.academicYear || "2026 / 2027";
        fail(
          s.yearId === (g.academicYear || "2026 / 2027") && !y?.archived,
          "السنة غير نشطة أو مؤرشفة.",
          "failed-precondition",
        );
        fail(
          (y?.terms || defaultTerms).includes(s.termId) && !y?.closed?.includes(s.termId),
          "الفصل مغلق أو غير معرّف.",
          "failed-precondition",
        );
        if (write && d.date) {
          day(d.date);
          fail(
            (!y?.starts || d.date >= y.starts) &&
              (!y?.ends || d.date <= y.ends) &&
              !y?.holidays?.includes(d.date),
            "اليوم خارج الدراسة أو إجازة.",
          );
        }
      }
      return s;
    }
    const parentMessage = (tx, st, title, message, docId) => {
      if (!st.parentId) return;
      tx.create(docId ? ref("notifications", docId) : col("notifications").doc(), {
        audienceType: "parent",
        academicParentUid: st.parentId,
        childRef: st.id,
        channel: "internal",
        title,
        message,
        createdBy: uid,
        createdAtIso: now,
        createdAt: FieldValue.serverTimestamp(),
        readBy: [],
        type: "أكاديمي",
      });
    };
    if (d.op === "home") {
      allow(admin || teacher);
      const school = await active();
      const assignments = await bounded(
        admin
          ? col("teachingAssignments")
          : col("teachingAssignments").where("teacherId", "==", uid),
      );
      const logs = await (
        admin ? col("auditLogs") : col("auditLogs").where("performedByUid", "==", uid)
      )
        .orderBy("createdAtIso", "desc")
        .limit(12)
        .get();
      const years = await bounded(col("schoolYears"), 100);
      const staff = admin
        ? await bounded(
            col("users").where("role", "==", "teacher").select("name", "email", "active"),
          )
        : [];
      return {
        school,
        staff,
        years,
        assignments: admin
          ? assignments
          : assignments.filter(
              (a) =>
                a.yearId === school.yearId &&
                !years.find((y) => y.yearId === a.yearId)?.closed?.includes(a.termId) &&
                a.active &&
                (!a.starts || a.starts <= today) &&
                (!a.ends || a.ends >= today),
            ),
        logs: logs.docs.map((x) => pick(x.data(), ["actionType", "description", "createdAtIso"])),
      };
    }
    if (d.op === "overview") {
      allow(admin);
      const school = await active();
      const count = async (q) => (await q.count().get()).data().count;
      const [students, parents, teachers, notifications, pending, latest, events, groups] =
        await Promise.all([
          count(col("students")),
          count(col("parents")),
          count(col("users").where("role", "==", "teacher")),
          count(col("notifications")),
          count(col("serviceRequests").where("status", "==", "new")),
          col("notifications")
            .orderBy("createdAtIso", "desc")
            .select("title", "createdAtIso")
            .limit(4)
            .get(),
          col("auditLogs")
            .orderBy("createdAtIso", "desc")
            .select("actionType", "description", "createdAtIso")
            .limit(5)
            .get(),
          bounded(
            col("academicRollups")
              .where("yearId", "==", school.yearId)
              .where("termId", "==", school.termId),
            5000,
          ),
        ]);
      const bucket = (rows, field) => {
        const values = new Map();
        for (const r of rows) {
          if (!values.has(r[field])) values.set(r[field], []);
          values.get(r[field]).push(r);
        }
        return [...values].map(([k, v]) => ({
          key: k,
          name: v[0].studentName,
          sections: [...new Set(v.map((i) => i.section))],
          students: new Set(v.map((i) => i.studentId)).size,
          ...M.rollup(v),
        }));
      };
      const threshold =
        (await db.doc("schoolSettings/general").get()).data()?.gradingPolicy?.passMin ?? 60;
      const support = bucket(groups, "studentId")
        .filter((v) => v.average !== null && v.average < threshold)
        .sort((a, b) => a.average - b.average);
      const assigned = await bounded(
        col("teachingAssignments")
          .where("active", "==", true)
          .select("class", "section", "yearId", "termId"),
        1000,
      );
      const sections = new Set(
        [
          ...groups,
          ...assigned.filter((x) => x.yearId === school.yearId && x.termId === school.termId),
        ].map((x) => JSON.stringify([x.class, x.section])),
      );
      return {
        school,
        students,
        parents,
        teachers,
        notifications,
        pending,
        sections: sections.size,
        threshold,
        latest: latest.docs.map(flat),
        events: events.docs.map(flat),
        monthly: bucket(groups, "month").sort((a, b) => a.key.localeCompare(b.key)),
        support: support.slice(0, 12),
        supportCount: support.length,
        classes: bucket(groups, "class"),
        ...M.rollup(groups),
      };
    }
    if (d.op === "roster") {
      allow(admin);
      const school = await active();
      const q = col("students")
        .where("class", "==", text(d.class, 40))
        .where("section", "==", text(d.section, 40))
        .select("name", "studentId", "yearId", "class", "section");
      const rows = await bounded(q, 150);
      return {
        roster: rows.filter((r) => (r.yearId || school.legacyYear) === school.yearId),
      };
    }
    if (d.op === "report") {
      allow(admin);
      const group = d.kind;
      fail(["grades", "attendance", "students", "teachers"].includes(group));
      if (group === "teachers")
        return {
          records: await bounded(
            col("users").where("role", "==", "teacher").select("name", "email", "active"),
          ),
        };
      let q = col(group);
      if (group === "students") q = q.select("name", "class", "section", "studentId", "yearId");
      if (d.yearId) q = q.where("yearId", "==", text(d.yearId, 40));
      if (d.termId && group !== "students") q = q.where("termId", "==", text(d.termId, 60));
      if (d.class) q = q.where("class", "==", text(d.class, 40));
      if (group === "attendance" && d.start && d.end) {
        fail(day(d.start) <= day(d.end));
        q = q.where("date", ">=", d.start).where("date", "<=", d.end);
      }
      const records = (await bounded(q, 2500)).filter((g) => !g.voided);
      if (group === "attendance" && records.length)
        return { records: M.withCalendar(records, await readCalendar(db)) };
      return { records };
    }
    if (d.op === "invite") {
      allow(admin);
      const email = text(d.email, 180),
        name = text(d.name);
      fail(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));
      // No password or reset link ever travels through the academic API.
      let account;
      try {
        account = await getAuth().createUser({ email, displayName: name });
      } catch (e) {
        throw new HttpsError(
          "failed-precondition",
          e.code === "auth/email-already-exists" ? "البريد مسجّل مسبقًا." : "تعذّر إنشاء حساب المعلم.",
        );
      }
      try {
        await transaction(async (tx) => {
          tx.create(ref("users", account.uid), {
            role: "teacher",
            active: true,
            name,
            email,
            uid: account.uid,
            createdAt: now,
          });
          audit(tx, "إنشاء حساب معلم", account.uid, name);
        });
      } catch (e) {
        await getAuth().deleteUser(account.uid);
        throw e;
      }
      return { id: account.uid };
    }
    if (d.op === "year") {
      allow(admin);
      const name = text(d.yearId, 40),
        terms = [...new Set(d.terms.map((t) => text(t, 60)))];
      fail(terms.length && terms.length <= 12 && Array.isArray(d.holidays));
      const starts = day(d.starts),
        ends = day(d.ends),
        holidays = [...new Set(d.holidays.map(day))];
      fail(starts < ends && holidays.every((x) => x >= starts && x <= ends));
      return transaction(async (tx) => {
        const doc = yr(name);
        fail(!(await tx.get(doc)).exists, "السنة موجودة مسبقًا.");
        tx.create(doc, {
          yearId: name,
          terms,
          starts,
          ends,
          holidays,
          archived: false,
          closed: [],
        });
        audit(tx, "إضافة عام دراسي", name, terms.join("، "));
        return { id: doc.id };
      });
    }
    if (["activate", "archive", "toggleTerm"].includes(d.op)) {
      allow(admin);
      const name = text(d.yearId, 40);
      return transaction(async (tx) => {
        const doc = yr(name),
          y = (await tx.get(doc)).data(),
          general = db.doc("schoolSettings/general"),
          g = (await tx.get(general)).data() || {};
        fail(y && !y.archived, "العام غير متاح.");
        if (d.op === "archive") {
          fail((g.academicYear || "2026 / 2027") !== name, "فعّل العام التالي قبل الأرشفة.");
          tx.update(doc, { archived: true });
        } else {
          const term = text(d.termId, 60);
          fail(y.terms.includes(term));
          if (d.op === "activate") {
            fail(!y.closed.includes(term));
            tx.set(
              general,
              {
                legacyYear: g.legacyYear || g.academicYear || "2026 / 2027",
                academicYear: name,
                currentTerm: term,
              },
              { merge: true },
            );
          } else
            tx.update(doc, {
              closed: y.closed.includes(term)
                ? FieldValue.arrayRemove(term)
                : FieldValue.arrayUnion(term),
            });
        }
        audit(tx, d.op, name, d.termId || name);
        return { ok: true };
      });
    }
    if (d.op === "assign") {
      allow(admin);
      const s = scoped(d),
        teacherId = id(d.teacherId),
        subject = text(d.subject);
      const a = ref("teachingAssignments", key(...Object.values(s), teacherId, norm(subject)));
      return transaction(async (tx) => {
        await validTeacher(tx, teacherId);
        const y = (await tx.get(yr(s.yearId))).data();
        s.holidays = y?.holidays || [];
        fail(!y?.archived && (y?.terms || defaultTerms).includes(s.termId));
        const starts = d.starts ? day(d.starts) : "",
          ends = d.ends ? day(d.ends) : "";
        fail(!starts || !ends || starts <= ends);
        tx.set(a, {
          ...s,
          teacherId,
          subject,
          active: true,
          starts,
          ends,
          canEdit: d.canEdit === true,
          canAttend: d.canAttend === true,
          updatedAt: now,
        });
        audit(tx, "إسناد تدريس", a.id, subject + " · " + s.class + "/" + s.section);
        return { id: a.id };
      });
    }
    if (d.op === "revoke") {
      allow(admin);
      const a = ref("teachingAssignments", d.assignmentId);
      return transaction(async (tx) => {
        tx.update(a, { active: false, updatedAt: now });
        audit(tx, "إنهاء تكليف", a.id, "إنهاء صلاحيات الشعبة");
        return { ok: true };
      });
    }
    if (d.op === "transfer") {
      allow(admin);
      const student = ref("students", d.studentId);
      return transaction(async (tx) => {
        const s = await getScope(tx, true),
          old = (await tx.get(student)).data();
        fail(old, "الطالب غير موجود.");
        fail(
          (old.class || "") === d.previousClass && (old.section || "") === d.previousSection,
          "أعد اختيار الطالب بعد تحديث سجله.",
          "aborted",
        );
        const changes = {
          class: s.class,
          section: s.section,
          yearId: s.yearId,
        };
        tx.create(col("enrollments").doc(), {
          studentId: student.id,
          from: {
            yearId: old.yearId || null,
            class: old.class,
            section: old.section,
          },
          to: changes,
          at: now,
          actor: uid,
        });
        tx.update(student, { ...changes, updatedAt: now });
        audit(tx, "نقل طالب", student.id, s.yearId + " · " + s.class + "/" + s.section);
        return { ok: true };
      });
    }
    if (d.op === "calendar") {
      allow(admin || teacher || ["student", "parent"].includes(who.role));
      return { calendar: await readCalendar(db) };
    }
    if (d.op === "family") {
      const st = await ref("students", d.studentId).get();
      allow(st.exists && (st.get("authUid") === uid || st.get("parentId") === uid));
      const school = await active(),
        s = { ...school, class: st.get("class"), section: st.get("section") };
      if ((st.get("yearId") || school.legacyYear) !== school.yearId) return { school, items: [] };
      const items = await bounded(scopeQuery(col("schoolActivities"), s), 250);
      return {
        school,
        items: items.map((v) =>
          pick(v, [
            "kind",
            "title",
            "date",
            "weekday",
            "time",
            "subject",
            "details",
            "teacherName",
          ]),
        ),
      };
    }
    allow(admin || teacher);
    if (d.op === "classroom") {
      return transaction(async (tx) => {
        const s = await getScope(tx),
          students = await bounded(
            col("students")
              .where("class", "==", s.class)
              .where("section", "==", s.section)
              .select("name", "studentId", "yearId"),
            150,
            tx,
          );
        let q = scopeQuery(col("grades"), s),
          tasks = scopeQuery(col("schoolActivities"), s);
        if (!admin) {
          q = q.where("subject", "==", s.subject);
          tasks = tasks.where("subject", "==", s.subject);
        }
        const roster = students.filter((st) => (st.yearId || s.legacyYear) === s.yearId);
        const memberSet = new Set(roster.map((v) => v.id));
        const scores = (await bounded(q, 3000, tx))
          .filter((g) => !g.voided && memberSet.has(g.studentId))
          .map((g) =>
            pick(g, [
              "studentId",
              "grade",
              "maxGrade",
              "subject",
              "examType",
              "number",
              "revision",
              "assessmentId",
              "id",
            ]),
          );
        const attendance =
          admin || s.canAttend
            ? (await bounded(scopeQuery(col("attendance"), s), 5000, tx))
                .filter(
                  (g) =>
                    memberSet.has(g.studentId) &&
                    !g.voided &&
                    !g.holiday &&
                    g.isSchoolDay !== false &&
                    !s.holidays.includes(g.date),
                )
                .map((g) => pick(g, ["studentId", "date", "status", "revision", "notes"]))
            : [];
        return {
          roster,
          scores,
          attendance,
          items: await bounded(tasks, 250, tx),
        };
      });
    }
    if (d.op === "activity") {
      return transaction(async (tx) => {
        const s = await getScope(tx, true),
          kind = d.kind;
        fail(["lesson", "homework", "exam"].includes(kind));
        const subject = s.subject || text(d.subject),
          title = text(d.title, 150),
          details = text(d.details || "", 900, true);
        const item = {
          ...scoped(s),
          subject,
          kind,
          title,
          details,
          teacherName: who.name || "",
          createdBy: uid,
          createdAt: now,
        };
        let doc = col("schoolActivities").doc();
        if (kind === "lesson") {
          fail(
            Number.isInteger(d.weekday) &&
              d.weekday >= 0 &&
              d.weekday < 7 &&
              /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time),
          );
          Object.assign(item, { weekday: d.weekday, time: d.time });
          doc = ref("schoolActivities", key(...Object.values(scoped(s)), d.weekday, d.time));
          fail(!(await tx.get(doc)).exists, "هذه الحصة مشغولة.");
        } else item.date = day(d.date);
        tx.create(doc, item);
        audit(tx, "إضافة نشاط", doc.id, title);
        return { id: doc.id };
      });
    }
    if (d.op === "note") {
      return transaction(async (tx) => {
        const s = await getScope(tx, true),
          student = await tx.get(ref("students", d.studentId));
        allow(
          student.exists &&
            same(student.data(), s) &&
            (student.get("yearId") || s.legacyYear) === s.yearId,
        );
        const st = flat(student);
        fail(st.parentId, "لا يوجد ولي أمر مرتبط.");
        parentMessage(
          tx,
          st,
          "ملاحظة عن " + st.name + " · " + (s.subject || "الإدارة"),
          text(d.message, 700),
        );
        audit(tx, "ملاحظة للأسرة", st.id, s.class + " / " + s.section);
        return { ok: true };
      });
    }
    if (["history", "void", "restore"].includes(d.op)) {
      allow(admin);
      const doc = ref("grades", d.id);
      if (d.op === "history")
        return {
          rows: (
            await doc.collection("revisions").orderBy("revision", "desc").limit(100).get()
          ).docs.map(flat),
        };
      return transaction(async (tx) => {
        const old = (await tx.get(doc)).data(),
          restore = d.op === "restore";
        fail(
          old?.schemaVersion === 2 && !!old.voided === restore,
          "لا يمكن تغيير هذا السجل من هنا.",
        );
        const reason = text(d.reason, 300),
          rev = (old.revision || 0) + 1;
        if (old.yearId) {
          const y = (await tx.get(yr(old.yearId))).data();
          fail(!y?.archived && !y?.closed?.includes(old.termId), "الفصل مغلق.");
        }
        fail((old.revision || 0) === d.revision, "تغيّرت الدرجة. أعد التحميل.", "aborted");
        const value = {
          ...old,
          voided: !restore,
          revision: rev,
          recordedBy: uid,
          updatedAt: now,
        };
        tx.create(doc.collection("revisions").doc(String(rev)), {
          revision: rev,
          before: old,
          after: value,
          actor: uid,
          at: now,
          reason,
        });
        if (old.rollupId) increment(tx, old.rollupId, old, restore ? 1 : -1, "grades");
        tx.set(doc, value);
        audit(tx, restore ? "استعادة درجة" : "إلغاء درجة مع الاحتفاظ بنسخة", doc.id, reason);
        return { ok: true };
      });
    }
    if (d.op === "save") {
      const group = d.kind;
      fail(["grades", "attendance"].includes(group));
      fail(
        Array.isArray(d.rows) && d.rows.length > 0 && d.rows.length <= 100,
        "اختر من 1 إلى 100 طالب لكل دفعة.",
      );
      fail(new Set(d.rows.map((r) => r.studentId)).size === d.rows.length, "طالب مكرر.");
      return transaction(async (tx) => {
        const s = await getScope(tx, true),
          marks = group === "grades";
        if (!marks) {
          allow(admin || s.canAttend);
          day(d.date);
        }
        const spec = marks ? exam(s, d) : null;
        const students = d.rows.map((r) => ref("students", r.studentId)),
          docs = students.map((st) =>
            ref(group, marks ? key(spec.assessmentId, st.id) : st.id + "_" + d.date),
          );
        const batch = await tx.getAll(...students, ...docs);
        const aes = marks ? ref("assessments", spec.assessmentId) : null,
          examData = marks ? (await tx.get(aes)).data() : null;
        if (examData)
          fail(examData.maxGrade === spec.maxGrade, "الدرجة العظمى لا تطابق الاختبار المحفوظ.");
        const changed = [];
        for (let i = 0; i < students.length; i++) {
          const row = d.rows[i],
            snap = batch[i],
            doc = docs[i],
            old = batch[i + students.length].data();
          allow(
            snap.exists &&
              same(snap.data(), s) &&
              (snap.get("yearId") || s.legacyYear) === s.yearId,
          );
          const st = flat(snap);
          if (old?.voided) fail(false, "أعد تفعيل الدرجة الملغاة أولاً من سجل الإدارة.");
          if (old)
            fail(
              old.schemaVersion === 2 && sameScope(old, s) && old.studentId === st.id,
              "سجل سابق أو مؤرشف. راجعه قبل التعديل.",
              "failed-precondition",
            );
          if (marks)
            fail(
              typeof row.grade === "number" &&
                Number.isFinite(row.grade) &&
                row.grade >= 0 &&
                row.grade <= spec.maxGrade,
              "درجة غير صالحة.",
            );
          else fail(["حاضر", "متأخر", "غائب", "مبرر"].includes(row.status));
          const notes = marks ? "" : text(row.notes || "", 300, true);
          if (
            old &&
            (marks ? old.grade === row.grade : old.status === row.status && old.notes === notes)
          )
            continue;
          if (old) {
            allow(admin || s.canEdit);
            fail(text(d.reason || "", 300, true).length >= 2, "اكتب سبب تعديل السجل.");
          }
          fail(
            row.revision === (old?.revision || 0),
            "السجل تغيّر منذ فتحه. أعد تحميل القائمة.",
            "aborted",
          );
          const revision = row.revision + 1;
          const value = {
            ...scoped(s),
            schemaVersion: 2,
            studentId: st.id,
            studentName: st.name || "",
            studentNumber: st.studentId || "",
            revision,
            recordedBy: uid,
            createdAt: old?.createdAt || now,
            updatedAt: now,
          };
          if (marks)
            Object.assign(value, spec, {
              grade: row.grade,
              score: row.grade,
              maxScore: spec.maxGrade,
              subjectName: spec.subject,
              percentage: M.ratio(row.grade, spec.maxGrade),
            });
          else Object.assign(value, { date: d.date, status: row.status, notes });
          value.month = (marks ? value.createdAt : d.date).slice(0, 7);
          value.rollupId = key(...Object.values(scoped(s)), value.month, st.id);
          changed.push({ doc, old, st, value, revision });
        }
        if (marks && !examData)
          tx.create(aes, {
            ...scoped(s),
            ...spec,
            createdBy: uid,
            createdAt: now,
          });
        for (const { doc, old, st, value, revision } of changed) {
          tx.set(doc, value);
          tx.create(doc.collection("revisions").doc(String(revision)), {
            revision,
            before: old || null,
            after: value,
            actor: uid,
            at: now,
            reason: old ? d.reason : "رصد أول",
          });
          if (old) increment(tx, old.rollupId, old, -1, group);
          increment(tx, value.rollupId, value, 1, group);
          if (
            !marks &&
            value.status !== old?.status &&
            (value.status === "غائب" || old?.status === "غائب")
          ) {
            parentMessage(
              tx,
              st,
              value.status === "غائب" ? "تنبيه غياب" : "تصحيح حالة الحضور",
              st.name + " · " + d.date + " · " + value.status,
              key(doc.id, revision, "notice"),
            );
          }
        }
        if (changed.length)
          audit(
            tx,
            marks ? "رصد درجات" : "رصد حضور",
            spec?.assessmentId || d.date,
            s.class + " / " + s.section + " · " + changed.length,
          );
        return {
          count: changed.length,
          assessmentId: spec?.assessmentId || null,
        };
      });
    }
    fail(false, "عملية غير معروفة.");
  }
  function increment(tx, k, v, f, group) {
    const inc = FieldValue.increment;
    const data = {
      ...scoped(v),
      month: v.month,
      studentId: v.studentId,
      studentName: v.studentName,
    };
    if (group === "grades")
      Object.assign(data, {
        points: inc(v.grade * f),
        maximum: inc(v.maxGrade * f),
        marks: inc(f),
      });
    else data[v.status] = inc(f);
    tx.set(ref("academicRollups", k), data, { merge: true });
  }
  return onCall({ region: "us-central1" }, handler);
};
