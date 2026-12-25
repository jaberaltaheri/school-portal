const backend = require("node:module").createRequire(
  require("node:path").resolve(__dirname, "../portal-backend/index.js"),
);
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { initializeApp } = backend("firebase-admin/app");
const { getFirestore } = backend("firebase-admin/firestore");
const project = "demo-school-services";
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)
  throw Error("Run with the local emulators.");
const db = getFirestore(initializeApp({ projectId: project }));
const base = "http://127.0.0.1:5003/" + project + "/us-central1/schoolServices";
const tokens = {},
  uids = {};
async function call(who, data) {
  const res = await fetch(base, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(who ? { Authorization: "Bearer " + tokens[who] } : {}),
    },
    body: JSON.stringify({ data }),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error?.status + " " + result.error?.message);
  return result.result;
}
const input = { date: "2026-12-11", reason: "سبب طبي", detail: "توضيح تجريبي" };
function create(studentId, extra = {}) {
  const id = randomUUID();
  return {
    op: "create",
    id,
    operation: id,
    studentId,
    type: "absence",
    formData: input,
    ...extra,
  };
}
async function main() {
  for (const [who, role] of Object.entries({
    alice: "student",
    bob: "student",
    parent: "parent",
    admin: "admin",
  })) {
    const res = await fetch(
      "http://" +
        process.env.FIREBASE_AUTH_EMULATOR_HOST +
        "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: who + "@example.test",
          password: "demo-local-123",
          returnSecureToken: true,
        }),
      },
    );
    const u = await res.json();
    uids[who] = u.localId;
    tokens[who] = u.idToken;
    await db.doc("users/" + u.localId).set({
      uid: u.localId,
      name: who,
      role,
      ...(role === "student" ? { studentId: who } : {}),
    });
  }
  for (const kid of ["alice", "bob", "sister"])
    await db.doc("students/" + kid).set({
      name: kid,
      studentId: kid,
      authUid: uids[kid] || "",
      parentId: kid === "bob" ? "" : uids.parent,
      class: "8",
      section: "أ",
    });
  await db.doc("parents/" + uids.parent).set({ uid: uids.parent, studentIds: ["alice", "sister"] });
  await assert.rejects(call(null, { op: "home" }), /UNAUTHENTICATED/);
  const pdf = {
    name: "proof.pdf",
    type: "application/pdf",
    data: Buffer.from("%PDF-1.4\n%%EOF").toString("base64"),
  };
  const a = create("alice", { file: pdf }),
    p = create("sister");
  await call("alice", a);
  await call("alice", a);
  await call("parent", p);
  await assert.rejects(call("parent", create("bob")), /PERMISSION_DENIED/);
  await assert.rejects(call("bob", { op: "detail", id: a.id }), /PERMISSION_DENIED/);
  assert.equal((await call("parent", { op: "home" })).rows.length, 2);
  assert.equal((await call("admin", { op: "home" })).rows.length, 2);
  const act = (who, id, version, action, note = "", extra = {}) =>
    call(who, {
      op: "act",
      id,
      version,
      action,
      note,
      operation: randomUUID(),
      ...extra,
    });
  await assert.rejects(act("alice", a.id, 1, "approved"), /PERMISSION_DENIED/);
  await act("admin", a.id, 1, "review");
  await assert.rejects(act("admin", a.id, 1, "approved"), /ABORTED/);
  await assert.rejects(act("alice", a.id, 2, "cancelled"));
  await assert.rejects(act("admin", a.id, 2, "info", ""));
  await act("admin", a.id, 2, "info", "أرسل التوضيح");
  await act("alice", a.id, 3, "supply", "تم التوضيح");
  await act("admin", a.id, 4, "note", "داخلية");
  await act("admin", a.id, 5, "approved");
  await act("admin", a.id, 6, "completed");
  let d = await call("alice", { op: "detail", id: a.id });
  assert.equal(d.status, "completed");
  assert.equal(d.history.length, 6);
  assert.equal(d.notes.length, 0);
  assert.equal((await call("admin", { op: "detail", id: a.id })).notes.length, 1);
  assert((await call("alice", { op: "home" })).alerts.some((n) => n.message === "أرسل التوضيح"));
  assert.equal((await call("alice", { op: "download", id: a.id, index: 0 })).data, pdf.data);
  assert.equal((await call("admin", { op: "download", id: a.id, index: 0 })).data, pdf.data);
  await assert.rejects(call("parent", { op: "download", id: a.id, index: 0 }), /PERMISSION_DENIED/);
  await assert.rejects(call("alice", create("alice", { file: { ...pdf, name: "bad.png" } })));
  await assert.rejects(
    call("alice", create("alice", { file: { ...pdf, data: "A".repeat(2796208) } })),
  );
  await act("admin", p.id, 1, "review");
  await assert.rejects(act("admin", p.id, 2, "rejected"));
  await act("admin", p.id, 2, "rejected", "تعذر التحقق");
  assert((await call("parent", { op: "home" })).alerts.some((n) => n.message === "تعذر التحقق"));
  const b = create("bob");
  await call("bob", b);
  await act("bob", b.id, 1, "cancelled");
  await assert.rejects(call("parent", { op: "detail", id: b.id }));
  const contact = create("alice", {
    type: "contact",
    formData: { kind: "شكوى", subject: "خاص", detail: "خاص" },
  });
  await call("alice", contact);
  await assert.rejects(call("parent", { op: "detail", id: contact.id }));
  const doc = create("sister", {
    type: "document",
    formData: { document: "شهادة قيد", reason: "تقديم" },
  });
  await call("parent", doc);
  await act("admin", doc.id, 1, "review");
  await act("admin", doc.id, 2, "approved");
  await assert.rejects(act("admin", doc.id, 3, "completed"));
  await act("admin", doc.id, 3, "completed", "", { file: pdf });
  for (const [type, formData] of Object.entries({
    meeting: {
      department: "إدارة المدرسة",
      subject: "لقاء",
      detail: "مراجعة المستوى",
      date: "2026-12-12",
      time: "09:15",
      phone: "777000000",
    },
    leave: {
      date: "2026-12-12",
      time: "11:00",
      reason: "موعد",
      collector: "ولي الأمر",
      relation: "الأب",
      phone: "777000000",
    },
    late: { date: "2026-12-12", time: "08:45", reason: "سبب اختباري" },
    correction: {
      field: "الاسم",
      current: "alice",
      desired: "اختبار",
      reason: "تصحيح",
    },
  })) {
    const request = create("alice", { type, formData });
    await call("alice", request);
    await act("admin", request.id, 1, "review");
    if (type === "meeting") {
      await act("admin", request.id, 2, "response", "الموعد البديل 13 ديسمبر الساعة 10:00", {
        slot: { date: "2026-12-13", time: "10:00" },
      });
      const details = await call("alice", { op: "detail", id: request.id });
      assert.equal(details.history.at(-1).slot.time, "10:00");
    } else await act("admin", request.id, 2, "approved");
  }
  const wa = create("alice", { whatsappConsent: true });
  await call("alice", wa);
  await act("admin", wa.id, 1, "review");
  await assert.rejects(act("admin", wa.id, 2, "approved", "", { sendWhatsapp: true }));
  await backend("firebase-admin/auth")
    .getAuth()
    .updateUser(uids.alice, { phoneNumber: "+12025550123" });
  await db.doc("users/" + uids.alice).update({ whatsappOptIn: true, phoneE164: "+12025550123" });
  const queued = await act("admin", wa.id, 2, "approved", "", {
    sendWhatsapp: true,
  });
  assert(queued.deliveryId);
  assert.equal(
    (await db.doc("notificationDeliveries/" + queued.deliveryId).get()).get("status"),
    "pending",
  );
  const fileRecord = (await db.doc("serviceRequests/" + a.id).get()).get("files")[0];
  const privateUrl =
    "http://" +
    process.env.FIREBASE_STORAGE_EMULATOR_HOST +
    "/v0/b/demo-school-services.appspot.com/o/" +
    encodeURIComponent(fileRecord.path) +
    "?alt=media";
  assert([401, 403].includes((await fetch(privateUrl)).status));
  assert(
    [401, 403].includes(
      (
        await fetch(privateUrl, {
          headers: { Authorization: "Bearer " + tokens.bob },
        })
      ).status,
    ),
  );
  const rulesUrl =
    "http://" +
    process.env.FIRESTORE_EMULATOR_HOST +
    "/v1/projects/" +
    project +
    "/databases/(default)/documents/";
  async function access(path, who, method = "GET", data) {
    return (
      await fetch(rulesUrl + path, {
        method,
        headers: {
          Authorization: "Bearer " + tokens[who],
          "Content-Type": "application/json",
        },
        body: data ? JSON.stringify(data) : undefined,
      })
    ).status;
  }
  assert.equal(await access("serviceRequests/" + a.id, "alice"), 403);
  assert.equal(
    await access("serviceRequests/" + a.id, "admin", "PATCH", {
      fields: { status: { stringValue: "rejected" } },
    }),
    403,
  );
  assert.equal(await access("students/alice", "parent"), 200);
  assert.equal(await access("students/bob", "parent"), 403);
  for (const group of ["grades", "attendance"]) {
    await db.doc(group + "/example").set({ studentId: "alice", grade: 85, status: "present" });
    assert.equal(await access(group + "/example", "alice"), 200);
    assert.equal(await access(group + "/example", "parent"), 200);
    assert.equal(await access(group + "/example", "bob"), 403);
  }
  const target = (
    await db.collection("notifications").where("serviceOwner", "==", uids.alice).get()
  ).docs[0];
  assert.equal(await access("notifications/" + target.id, "alice"), 200);
  assert.equal(await access("notifications/" + target.id, "bob"), 403);
  const student = await db.doc("students/alice").get();
  assert.equal(student.get("name"), "alice");
  console.log(
    "PASS: submission, membership, privacy, administration, concurrent version, history, replies, alerts, attachments, document issuance, cancellation and legacy records.",
  );
  await require("./assistant-acceptance.cjs")({ db, tokens, uids, access });
  await require("./academics.cjs")({ db, tokens, uids, access });
  const synthetic = Array.from({ length: 55 }, () => db.collection("serviceRequests").doc());
  const seed = db.batch(),
    clean = db.batch();
  for (const [i, doc] of synthetic.entries()) {
    seed.set(doc, {
      requestType: "contact",
      studentId: "synthetic",
      status: "new",
      requesterUid: "synthetic",
      createdAt: new Date(2025, 0, i + 1),
      version: 1,
    });
    clean.delete(doc);
  }
  await seed.commit();
  const page1 = await call("admin", { op: "home" });
  assert.equal(page1.rows.length, 50);
  assert(page1.after);
  const page2 = await call("admin", { op: "home", after: page1.after });
  const ids = new Set([...page1.rows, ...page2.rows].map((r) => r.id));
  assert.equal(ids.size, 50 + page2.rows.length);
  assert(synthetic.every((ref) => ids.has(ref.id)));
  await clean.commit();
  console.log("PASS: admin requests pagination across 50 records, unique cursor");
  if (process.env.PORTAL_BROWSER_FIXTURE)
    require("fs").writeFileSync(
      process.env.PORTAL_BROWSER_FIXTURE,
      JSON.stringify({ tokens, uids, base }),
    );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
