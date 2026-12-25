const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { getStorage } = require("firebase-admin/storage");
const { randomUUID } = require("node:crypto");
const P = require("./policy");
initializeApp();
const db = getFirestore();
const requests = db.collection("serviceRequests");
const now = () => FieldValue.serverTimestamp();
const bucketName = process.env.PORTAL_PRIVATE_BUCKET;
const whatsapp = process.env.PORTAL_WHATSAPP_ENABLED === "true";
const requiredFiles = (process.env.PORTAL_REQUIRED_FILES || "").split(",").filter(Boolean);
function id(value) {
  P.check(typeof value === "string" && /^[\w-]{1,128}$/.test(value), "معرّف غير صالح.");
  return value;
}
function serial(snap) {
  const data = snap.data();
  for (const [key, v] of Object.entries(data)) if (v?.toDate) data[key] = v.toDate().toISOString();
  return { id: snap.id, ...data };
}
async function identity(auth, read) {
  const [user, parent] = await Promise.all(
    ["users", "parents"].map((c) => read(db.collection(c).doc(auth.uid))),
  );
  let role =
    auth.token.role === "admin" ? "admin" : user.get("role") || (parent.exists ? "parent" : "");
  const fallback = !role;
  if (fallback) role = "student";
  P.check(["admin", "student", "parent"].includes(role), "لا توجد صلاحية.", "permission-denied");
  const children = [];
  if (role !== "admin") {
    const linked = await read(
      db.collection("students").where(role === "student" ? "authUid" : "parentId", "==", auth.uid),
    );
    for (const doc of linked.docs)
      children.push({
        id: doc.id,
        name: doc.get("name") || "",
        number: doc.get("studentId") || "",
        grade: doc.get("class") || "",
        section: doc.get("section") || "",
      });
  }
  P.check(!fallback || children.length > 0, "الحساب غير مرتبط.", "permission-denied");
  P.check(
    role !== "student" || children.length <= 1,
    "راجع الإدارة لتصحيح ارتباط الحساب بأكثر من طالب.",
  );
  return {
    uid: auth.uid,
    role,
    name: user.get("name") || parent.get("name") || "",
    children,
  };
}
function summary(s) {
  const { formData, files, ...rest } = serial(s);
  return rest;
}
async function list(actor, after) {
  if (actor.role === "admin") {
    let q = requests.orderBy("createdAt", "desc");
    if (after) {
      const cursor = await requests.doc(id(after)).get();
      P.check(cursor.exists, "حدّث قائمة الطلبات.");
      q = q.startAfter(cursor);
    }
    const page = await q.limit(51).get();
    const rows = page.docs.slice(0, 50).map(summary);
    return { rows, after: page.size > 50 ? rows[49].id : null };
  }
  const field = actor.role === "student" ? "requesterUid" : "studentId";
  const values = actor.role === "student" ? [actor.uid] : actor.children.map((c) => c.id);
  const results = [];
  for (let i = 0; i < values.length; i += 30) {
    const matching = await requests.where(field, "in", values.slice(i, i + 30)).get();
    results.push(...matching.docs.filter((s) => P.canRead(actor, s.data())).map(summary));
  }
  return { rows: results, after: null };
}
async function authorized(ref, actor) {
  const snap = await ref.get();
  P.check(snap.exists && P.canRead(actor, snap.data()), "تعذر فتح الطلب.", "permission-denied");
  return snap.data();
}
async function storeFile(requestId, operation, input) {
  if (!input) return null;
  P.check(bucketName, "تخزين المرفقات غير مفعّل.", "failed-precondition");
  const { bytes, type, name } = P.attachment(input);
  // An upload attempt has its own object, so competing attempts can safely discard their unused copies.
  const path = "serviceRequests/" + requestId + "/" + operation + "-" + randomUUID();
  await getStorage()
    .bucket(bucketName)
    .file(path)
    .save(bytes, {
      resumable: false,
      contentType: type,
      metadata: { cacheControl: "private, no-store" },
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  return { path, name, type };
}
function notification(tx, ref, r, actor, status, note, creating) {
  const notice = db.collection("notifications").doc();
  tx.create(notice, {
    title: creating ? "طلب خدمة جديد" : P.catalog[r.requestType].label + " • " + P.labels[status],
    message: creating ? "يوجد طلب جديد للمراجعة." : note || "يمكنك فتح الطلب للاطلاع على التحديث.",
    audienceType: creating ? "service_admin" : "service_owner",
    serviceOwner: creating ? "" : r.requesterUid,
    channel: "internal",
    serviceStudent: r.studentId,
    requestId: ref.id,
    link: "#serviceCenter",
    createdByUid: actor.uid,
    createdAtIso: new Date().toISOString(),
    createdAt: now(),
    readBy: [],
  });
  return notice.id;
}
async function mutate(auth, actor, ref, d) {
  const create = d.op === "create";
  const operation = id(d.operation);
  const note = d.note ? P.clean(d.note) : "";
  const input = create ? P.form(d.type, d.formData) : null;
  if (create)
    P.check(
      actor.role !== "admin" && actor.children.some((c) => c.id === d.studentId),
      "الطالب غير مرتبط بالحساب.",
      "permission-denied",
    );
  else {
    const before = await authorized(ref, actor);
    if (!(await ref.collection("operations").doc(operation).get()).exists)
      P.decide(actor, before, d.action, note);
    P.check(
      !d.file ||
        (actor.role === "admin" && before.requestType === "document" && d.action === "completed"),
      "لا يمكن إرفاق وثيقة بهذا الإجراء.",
    );
  }
  P.check(!create || !requiredFiles.includes(d.type) || d.file, "هذه الخدمة تتطلب مرفقًا.");
  const file = await storeFile(ref.id, operation, d.file);
  const opRef = ref.collection("operations").doc(operation);
  async function discardUnusedFile() {
    if (file)
      await getStorage()
        .bucket(bucketName)
        .file(file.path)
        .delete({ ignoreNotFound: true })
        .catch(() => console.warn("Private attachment cleanup pending"));
  }
  try {
    const result = await db.runTransaction(async (tx) => {
      const current = await identity(auth, (q) => tx.get(q));

      const [record, receipt] = await Promise.all([tx.get(ref), tx.get(opRef)]);
      if (receipt.exists) {
        P.check(receipt.get("uid") === current.uid, "عملية غير صالحة.");
        return {
          id: ref.id,
          deliveryId: receipt.get("deliveryId") || null,
          reused: true,
        };
      }
      // Verify both current account consent and the Auth-verified phone, even when called outside the UI.
      let phone = null;
      if (!create && d.sendWhatsapp === true) {
        const recordData = record.data();
        P.check(
          whatsapp &&
            current.role === "admin" &&
            recordData?.whatsappConsent &&
            ["approved", "rejected", "info", "completed"].includes(d.action),
          "إشعار واتساب غير متاح لهذا الإجراء.",
        );
        const profile = await tx.get(db.collection("users").doc(recordData.requesterUid));
        const account = await getAuth().getUser(recordData.requesterUid);
        P.check(
          profile.get("whatsappOptIn") === true &&
            account.phoneNumber &&
            profile.get("phoneE164") === account.phoneNumber,
          "لم تُتحقق موافقة المستلم ورقمه. ألغِ تحديد واتساب لحفظ القرار.",
        );
        phone = account.phoneNumber;
      }
      let r, status;
      if (create) {
        const child = current.children.find((c) => c.id === d.studentId);
        P.check(child && !record.exists, "تعذر إنشاء الطلب.", "failed-precondition");
        status = "new";
        r = {
          requestType: d.type,
          studentId: child.id,
          studentName: child.name,
          studentNumber: child.number,
          grade: child.grade,
          section: child.section,
          whatsappConsent: whatsapp && d.whatsappConsent === true,
          requesterUid: current.uid,
          requesterRole: current.role,
          requesterName: current.name,
          requestedDate: input.date || "",
          formData: input,
          files: file ? [file] : [],
          status,
          version: 1,
          createdAt: now(),
          updatedAt: now(),
        };
        tx.create(ref, r);
      } else {
        P.check(record.exists, "الطلب غير موجود.");
        r = record.data();
        status = P.decide(current, r, d.action, note);
        if (d.slot) {
          P.check(
            current.role === "admin" && r.requestType === "meeting" && d.action === "response",
            "اقتراح الموعد متاح في رد الإدارة على طلب اللقاء.",
          );
          P.check(
            typeof d.slot.date === "string" &&
              /^\d{4}-\d{2}-\d{2}$/.test(d.slot.date) &&
              !isNaN(Date.parse(d.slot.date)) &&
              new Date(d.slot.date).toISOString().slice(0, 10) === d.slot.date &&
              /^([01]\d|2[0-3]):[0-5]\d$/.test(d.slot.time),
            "اختر يومًا وساعة صالحين.",
          );
        }
        P.check(r.version === d.version, "تغيّر الطلب. أعد فتحه للاطلاع على آخر تحديث.", "aborted");
        P.check(
          !(d.action === "completed" && r.requestType === "document") || file,
          "أرفق الوثيقة الصادرة لإكمال الطلب.",
        );
        const updates = { status, updatedAt: now(), version: r.version + 1 };
        if (file) updates.files = [...r.files, { ...file, issued: true }];
        if (current.role === "admin") {
          updates.reviewedBy = current.uid;
          updates.reviewedAt = now();
        }
        if (status === "completed") updates.completedAt = now();
        if (status === "rejected") updates.rejectionReason = note;
        tx.update(ref, updates);
      }
      tx.create(
        ref.collection(d.action === "note" && !create ? "notes" : "history").doc(operation),
        {
          status,
          action: create ? "create" : d.action,
          ...(!create && d.slot ? { slot: { date: d.slot.date, time: d.slot.time } } : {}),
          note,
          role: current.role,
          uid: current.uid,
          createdAt: now(),
        },
      );
      let deliveryId = null;
      if (create || (current.role === "admin" && d.action !== "note")) {
        const notificationId = notification(tx, ref, r, current, status, note, create);
        if (phone) {
          const delivery = db.collection("notificationDeliveries").doc();
          deliveryId = delivery.id;
          tx.create(delivery, {
            notificationId,
            createdByUid: current.uid,
            recipientUid: r.requesterUid,
            recipientRole: r.requesterRole,
            phone,
            channel: "whatsapp",
            status: "pending",
            idempotencyKey: deliveryId,
            templateName: "school_general_notice_ar",
            notificationTitle: "تحديث طلب مدرسي",
            renderedMessage: "طرأ تحديث على طلبك. يرجى مراجعة بوابة المدرسة.",
            createdAt: now(),
            createdAtIso: new Date().toISOString(),
          });
        }
      }
      tx.create(opRef, { uid: current.uid, deliveryId });
      return { id: ref.id, deliveryId };
    });
    if (result.reused) await discardUnusedFile();
    return { id: result.id, deliveryId: result.deliveryId };
  } catch (error) {
    // A policy error aborts the transaction. A transport error can have an indeterminate commit outcome.
    if (error.portalCode) await discardUnusedFile();
    throw error;
  }
}
exports.schoolServices = onCall({ region: "us-central1" }, async ({ auth, data: d }) => {
  try {
    P.check(auth, "سجّل الدخول أولًا.", "unauthenticated");
    const actor = await identity(auth, (q) => q.get());
    if (d.op === "home") {
      const alerts = await db
        .collection("notifications")
        .where(
          actor.role === "admin" ? "audienceType" : "serviceOwner",
          "==",
          actor.role === "admin" ? "service_admin" : actor.uid,
        )
        .orderBy("createdAtIso", "desc")
        .limit(25)
        .get();
      return {
        role: actor.role,
        uid: actor.uid,
        children: actor.children,
        catalog: P.catalog,
        labels: P.labels,
        upload: !!bucketName,
        whatsapp,
        requiredFiles,
        ...(await list(actor, d.after)),
        alerts: alerts.docs
          .filter(
            (s) =>
              actor.role !== "parent" ||
              actor.children.some((c) => c.id === s.get("serviceStudent")),
          )
          .map(serial)
          .sort((a, b) => String(b.createdAt).localeCompare(a.createdAt))
          .slice(0, 15),
      };
    }
    const ref = requests.doc(id(d.id));
    if (["create", "act"].includes(d.op)) return await mutate(auth, actor, ref, d);
    const r = await authorized(ref, actor);
    if (d.op === "download") {
      P.check(
        actor.role === "admin" || actor.uid === r.requesterUid,
        "المرفقات خاصة بمقدم الطلب.",
        "permission-denied",
      );
      const file = r.files[d.index];
      P.check(file && Number.isInteger(d.index), "المرفق غير موجود.");
      const [bytes] = await getStorage().bucket(bucketName).file(file.path).download();
      return {
        name: file.name,
        type: file.type,
        data: bytes.toString("base64"),
      };
    }
    P.check(d.op === "detail", "عملية غير صالحة.");
    const history = await ref.collection("history").orderBy("createdAt").get();
    const notes =
      actor.role === "admin" ? await ref.collection("notes").orderBy("createdAt").get() : null;
    return {
      summary: {
        id: ref.id,
        requestType: r.requestType,
        requesterUid: r.requesterUid,
        studentName: r.studentName || "",
        status: r.status,
        version: r.version,
      },
      formData: r.formData,
      version: r.version,
      status: r.status,
      files: r.files.map(({ name, issued }) => ({ name, issued: !!issued })),
      history: history.docs.map(serial),
      notes: notes?.docs.map(serial) || [],
    };
  } catch (e) {
    if (e.portalCode) throw new HttpsError(e.portalCode, e.message);
    console.error("School service failure", e.code || e.name);
    throw new HttpsError("internal", "تعذر تنفيذ العملية. تحقق من إعدادات الخدمة ثم حاول مجددًا.");
  }
});

exports.schoolAssistant = require("./assistant")({ db, identity });
exports.schoolAcademics = require("./academics")(db);
