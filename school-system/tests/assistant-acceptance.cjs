const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
module.exports = async function ({ db, tokens, uids, access }) {
  const base = "http://127.0.0.1:5003/demo-school-services/us-central1/schoolAssistant";
  async function call(role, d) {
    const res = await fetch(base, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(role ? { Authorization: "Bearer " + tokens[role] } : {}),
      },
      body: JSON.stringify({ data: d }),
    });
    const body = await res.json();
    if (!res.ok) throw Error(body.error.status);
    return body.result;
  }
  const ask = (role, question, extra = {}) =>
    call(role, { op: "ask", question, nonce: randomUUID(), ...extra });
  await assert.rejects(call(null, { op: "session" }), /UNAUTHENTICATED/);
  assert.equal((await call("parent", { op: "session" })).children.length, 2);
  await assert.rejects(ask("parent", "ما نسبة حضوره؟", { childId: "bob" }), /PERMISSION_DENIED/);
  await assert.rejects(ask("alice", "اعرض الدرجات", { childId: "bob" }), /PERMISSION_DENIED/);
  await assert.rejects(
    ask("alice", "كم عدد الطلاب المسجلين؟", { role: "admin" }),
    /PERMISSION_DENIED/,
  );
  assert.match((await ask("admin", "كم عدد الطلاب المسجلين؟")).answer.description, /3 طالب/);
  assert.equal((await ask("admin", "ابحث عن bob")).answer.rows[0][0], "bob");
  await db.doc("attendance/ai-test-1").set({
    studentId: "alice",
    studentName: "Alice",
    class: "8",
    date: "2026-01-01",
    status: "متأخر",
  });
  await db.doc("attendance/ai-test-2").set({
    studentId: "alice",
    class: "8",
    date: "2026-01-02",
    status: "غائب",
  });
  const at = await ask("parent", "ما نسبة الحضور؟", {
    childId: "alice",
    start: "2026-01-01",
    end: "2026-01-02",
  });
  assert.equal(at.answer.rows[0].at(-1), "50٪");
  await db.doc("grades/ai-test-1").set({
    studentId: "alice",
    class: "8",
    subject: "رياضيات",
    grade: 4,
    maxGrade: 5,
  });
  await db.doc("grades/ai-test-2").set({
    studentId: "alice",
    class: "8",
    subject: "رياضيات",
    grade: 5,
    maxGrade: 10,
  });
  const grade = await ask("alice", "ما متوسط درجاتي؟");
  assert.equal(grade.answer.rows.find((r) => r[0] === "رياضيات").at(-1), "60٪");
  assert.equal(
    (await ask("parent", "ما متوسط الدرجات؟", { childId: "sister" })).answer.rows.length,
    0,
  );
  const req = await ask("parent", "حالة طلباتي", { childId: "alice" });
  assert(req.answer.rows.every((r) => r[1] === "alice" && r[2] !== "تواصل مع الإدارة"));
  assert.match((await ask("alice", "ما سياسة المدرسة؟")).answer.title, /غير متحققة/);
  const compared = await ask(
    "parent",
    "قارن الحضور بين 2026-01-02 و2026-01-02 و2026-01-01 و2026-01-01",
    { childId: "alice" },
  );
  assert.deepEqual(
    compared.answer.rows.map((r) => r.at(-1)),
    ["100٪", "0٪"],
  );
  const nonce = randomUUID();
  await ask("bob", "كيف أقدم طلب؟", { nonce });
  await assert.rejects(ask("bob", "كيف أقدم طلب؟", { nonce }), /ALREADY_EXISTS/);
  const proposal = {
    op: "preview",
    title: "تنبيه اختباري",
    body: "نص للمراجعة",
    audience: "all_parents",
    nonce: randomUUID(),
  };
  await assert.rejects(call("alice", proposal), /PERMISSION_DENIED/);
  const before = await db.collection("notifications").count().get();
  const draft = await call("admin", proposal);
  assert.equal(
    (await db.collection("notifications").count().get()).data().count,
    before.data().count,
  );
  await assert.rejects(
    call("admin", { op: "publish", draftId: draft.draftId }),
    /PERMISSION_DENIED/,
  );
  await assert.rejects(
    call("bob", { op: "publish", confirm: true, draftId: draft.draftId }),
    /PERMISSION_DENIED/,
  );
  const pub = { op: "publish", confirm: true, draftId: draft.draftId };
  const result = await call("admin", pub);
  assert(result.published);
  assert.equal((await call("admin", pub)).id, result.id);
  assert.equal((await db.doc("notifications/" + result.id).get()).get("message"), proposal.body);
  assert.equal(await access("aiDrafts/" + draft.draftId, "admin"), 403);
  assert.equal(await access("aiUsage/" + uids.alice, "alice"), 403);
  assert.equal(
    (await ask("parent", "ما الإعلانات؟", { childId: "alice" })).answer.rows[0][1],
    proposal.body,
  );
  assert(!(await ask("alice", "ما الإعلانات؟")).answer.rows.some((r) => r[1] === proposal.body));
  await assert.rejects(ask("alice", "ما درجاتي؟", { model: true }), /FAILED_PRECONDITION/);
  assert.match((await ask("admin", "ما متوسط درجات الطالب alice؟")).answer.title, /alice/);
  await assert.rejects(ask("alice", "مسودة رد على طلب", { childId: "bob" }), /PERMISSION_DENIED/);
  const quota = db.doc("aiUsage/" + uids.bob),
    current = (await quota.get()).data();
  await quota.update({ daily: 100 });
  await assert.rejects(ask("bob", "ما درجاتي؟"), /RESOURCE_EXHAUSTED/);
  await quota.set(current);
  console.log(
    "PASS: assistant role boundary, school metrics, student search, attendance, weighted grades, child scope, complaints, missing policy, draft approval, notices, idempotency and private rules.",
  );
};
