const assert = require("node:assert/strict");
module.exports = async ({ db, tokens, uids, access }) => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw Error("local only");
  const call = async (role, data) => {
    const resp = await fetch(
      "http://127.0.0.1:5003/demo-school-services/us-central1/schoolAcademics",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + tokens[role],
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data }),
      },
    );
    const json = await resp.json();
    if (!resp.ok) throw Error(json.error.status + " " + json.error.message);
    return json.result;
  };
  const email = "teacher@example.test",
    password = "demo-local-123";
  const signup = await fetch(
    "http://" +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const teacher = await signup.json();
  tokens.teacher = teacher.idToken;
  uids.teacher = teacher.localId;
  await db
    .doc("users/" + uids.teacher)
    .set({ uid: uids.teacher, name: "معلّم الاختبار", email, role: "teacher" });
  const a = (d) => call("admin", d),
    t = (d) => call("teacher", d);
  const termId = "الفصل الدراسي الأول",
    yearId = "2026 / 2027",
    s = { class: "8", section: "أ", yearId, termId };
  await a({
    op: "year",
    yearId,
    terms: [termId, "الفصل الدراسي الثاني", "الفصل الدراسي الثالث"],
    starts: "2026-01-01",
    ends: "2027-06-30",
    holidays: ["2026-02-20"],
  });
  const assignment = {
    ...s,
    op: "assign",
    teacherId: uids.teacher,
    subject: "العلوم",
    canEdit: true,
    canAttend: true,
  };
  const assignmentId = (await a(assignment)).id;
  const invited = await a({ op: "invite", email: "invited@example.test", name: "معلم جديد" });
  assert.equal((await db.doc("users/" + invited.id).get()).get("role"), "teacher");
  const other = (await a({ ...assignment, teacherId: invited.id, class: "7" })).id;
  await assert.rejects(t({ op: "classroom", assignmentId: other }), /PERMISSION_DENIED/);
  await assert.rejects(call("parent", { op: "overview" }), /PERMISSION_DENIED/);
  await assert.rejects(call("alice", { op: "home" }), /PERMISSION_DENIED/);
  console.log("PASS: teacher provisioning, assigned classes, separate family and student roles");
  const got = await t({ op: "classroom", assignmentId });
  assert.equal(got.roster.length, 3);
  assert.equal(got.roster[0].parentId, undefined);
  const grade = {
    op: "save",
    assignmentId,
    kind: "grades",
    examType: "اختبار شهري",
    number: 1,
    maxGrade: 5,
    rows: [{ studentId: "sister", grade: 4, revision: 0 }],
  };
  await t(grade);
  await t({
    ...grade,
    number: 2,
    maxGrade: 10,
    rows: [{ studentId: "sister", grade: 5, revision: 0 }],
  });
  let c = await t({ op: "classroom", assignmentId });
  assert.equal(c.scores.length, 2);
  assert.equal(require("../portal-backend/metrics").grades(c.scores).average, 60);
  await assert.rejects(
    t({
      ...grade,
      reason: "تصحيح",
      rows: [{ studentId: "sister", grade: 1, revision: 0 }],
    }),
    /ABORTED/,
  );
  await t({
    ...grade,
    reason: "تصحيح موثّق",
    rows: [{ studentId: "sister", grade: 3, revision: 1 }],
  });
  const hist = await a({
    op: "history",
    id: c.scores.find((g) => g.number === 1).id,
  });
  assert.equal(hist.rows.length, 2);
  assert.equal(hist.rows[0].before.grade, 4);
  assert.equal(hist.rows[0].actor, uids.teacher);
  const changedId = c.scores.find((g) => g.number === 1).id;
  await a({ op: "void", id: changedId, revision: 2, reason: "اختبار إلغاء" });
  assert.equal((await db.doc("grades/" + changedId).get()).get("voided"), true);
  assert.equal((await t({ op: "classroom", assignmentId })).scores.length, 1);
  assert.equal((await a({ op: "overview" })).average, 50);
  await a({
    op: "restore",
    id: changedId,
    revision: 3,
    reason: "اختبار استرداد",
  });
  assert.equal((await a({ op: "overview" })).average, 53.3);
  assert.equal((await a({ op: "history", id: changedId })).rows.length, 4);
  await assert.rejects(a({ op: "void", id: "ai-test-1", revision: 0, reason: "أرشيف" }));
  const att = {
    op: "save",
    kind: "attendance",
    assignmentId,
    date: "2026-02-01",
    rows: [{ studentId: "sister", revision: 0, status: "غائب" }],
  };
  await t(att);
  assert.equal((await t(att)).count, 0);
  await assert.rejects(t({ ...att, date: "2026-02-20" }), /INVALID_ARGUMENT/);
  assert.equal(
    (await db.collection("notifications").where("childRef", "==", "sister").get()).size,
    1,
  );
  await t({
    op: "note",
    assignmentId,
    studentId: "sister",
    message: "متابعة المادة",
  });
  for (const kind of ["homework", "exam", "lesson"])
    await t({
      op: "activity",
      assignmentId,
      kind,
      title: "تجربة",
      date: "2026-12-24",
      weekday: 2,
      time: "08:00",
    });
  assert.equal((await call("parent", { op: "family", studentId: "alice" })).items.length, 3);
  assert.equal(await access("grades/" + c.scores[0].id, "teacher"), 403);
  await a({ op: "revoke", assignmentId });
  await assert.rejects(t({ op: "classroom", assignmentId }), /PERMISSION_DENIED/);
  await a(assignment);
  const next = "2027 / 2028";
  await a({
    op: "year",
    yearId: next,
    terms: [termId],
    starts: "2027-07-01",
    ends: "2028-06-30",
    holidays: [],
  });
  await a({ op: "activate", yearId: next, termId });
  assert.equal((await a({ op: "roster", class: "8", section: "أ" })).roster.length, 0);
  await a({
    ...s,
    op: "transfer",
    yearId: next,
    class: "9",
    previousClass: "8",
    previousSection: "أ",
    studentId: "sister",
  });
  await a({ ...grade, ...s, yearId: next, class: "9", subject: "العلوم" });
  assert.equal((await db.collection("grades").where("studentId", "==", "sister").get()).size, 3);
  await a({ op: "activate", yearId, termId });
  await a({ op: "archive", yearId: next });
  await assert.rejects(a({ op: "activate", yearId: next, termId }), /INVALID_ARGUMENT/);
  await a({
    ...s,
    op: "transfer",
    previousClass: "9",
    previousSection: "أ",
    studentId: "sister",
  });
  assert.equal((await db.doc("grades/ai-test-1").get()).get("grade"), 4);
  if (process.env.PORTAL_PARITY === "1") {
    await a({ op: "revoke", assignmentId });
    const current = "2028 / 2029",
      nextScope = { ...s, yearId: current, class: "9", section: "ب" };
    await a({
      op: "year",
      yearId: current,
      terms: [termId],
      starts: "2028-07-01",
      ends: "2029-06-30",
      holidays: ["2028-09-03"],
    });
    await a({ op: "activate", yearId: current, termId });
    await a({
      ...nextScope,
      op: "transfer",
      previousClass: "8",
      previousSection: "أ",
      studentId: "alice",
    });
    const id = (await a({ ...assignment, ...nextScope })).id;
    for (const [date, status] of [
      ["2028-09-01", "حاضر"],
      ["2028-09-02", "مبرر"],
    ])
      await t({
        ...att,
        assignmentId: id,
        date,
        rows: [{ studentId: "alice", revision: 0, status }],
      });
    // A historical record was imported without a holiday flag. The calendar wins.
    await db.doc("attendance/archived-holiday").set({
      ...nextScope,
      studentId: "alice",
      studentName: "alice",
      date: "2028-09-03",
      status: "غائب",
    });
    const math = require("../portal-backend/metrics");
    const report = await a({ op: "report", kind: "attendance", yearId: current, termId });
    const summary = math.attendance(report.records);
    assert.deepEqual(
      [summary.total, summary.attendanceRate, summary.absenceRate, summary.excusedRate],
      [2, 50, 0, 50],
    );
    assert.equal((await t({ op: "classroom", assignmentId: id })).attendance.length, 2);
    assert.equal((await a({ op: "overview" })).attendanceRate, 50);
    console.log("PASS: calendar excludes an old holiday record from teacher and school reports");
    await t({
      op: "activity",
      assignmentId: id,
      kind: "lesson",
      title: "مختبر العلوم",
      weekday: 1,
      time: "09:00",
    });
  }
  console.log(
    "PASS: assignments, scope, two exams, 60%, edit history, stale revision, absence deduplication, holiday, family, notes, activities, revocation, transfer, archive and legacy retention",
  );
};
