const escape = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const date = (v) =>
  v
    ? new Intl.DateTimeFormat("ar-YE", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(v))
    : "—";
const options = (items) =>
  Object.entries(items)
    .map(([v, t]) => `<option value="${escape(v)}">${escape(t)}</option>`)
    .join("");
const actions = {
  pending: "وضع في الانتظار",
  review: "بدء المراجعة",
  info: "طلب معلومات إضافية",
  approved: "قبول الطلب",
  rejected: "رفض الطلب",
  completed: "إكمال الخدمة",
  cancelled: "إلغاء الطلب",
  supply: "إرسال المعلومات المطلوبة",
  note: "ملاحظة داخلية",
  response: "إرسال رد",
  create: "تقديم الطلب",
};
const next = {
  new: ["pending", "review"],
  pending: ["review"],
  review: ["info", "approved", "rejected"],
  info: ["review"],
  approved: ["completed"],
};
function field([key, title, type, required = true]) {
  const attrs = `name="${key}" ${required ? "required" : ""}`;
  let control;
  if (Array.isArray(type))
    control = `<select ${attrs}><option value="">اختر</option>${options(Object.fromEntries(type.map((v) => [v, v])))}</select>`;
  else if (type === "textarea")
    control = `<textarea ${attrs} maxlength="2000" rows="3"></textarea>`;
  else control = `<input type="${type}" ${attrs} maxlength="200">`;
  return `<label>${escape(title)}${required ? "" : " (اختياري)"}${control}</label>`;
}
function fileInput(required = false) {
  return `<label>المرفق ${required ? "(مطلوب)" : "(اختياري)"}<input name="attachment" type="file" accept=".pdf,.jpg,.jpeg,.png" ${required ? "required" : ""}><small>PDF أو صورة JPG أو PNG حتى ٢ ميغابايت.</small></label>`;
}
async function readFile(file) {
  if (!file?.size) return null;
  if (file.size > 2097152) throw Error("حجم المرفق يتجاوز ٢ ميغابايت.");
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  return { name: file.name, type: file.type, data };
}
export function mountPortal(root, api, sendWhatsapp) {
  let home,
    page = 0,
    busy = false,
    activeId,
    operation,
    detail,
    type,
    opening = false;
  const $ = (s) => root.querySelector(s);
  const stage = $(".sp-stage"),
    dialog = $("dialog"),
    body = $(".sp-body"),
    notice = $(".sp-message");
  const admin = () => home.role === "admin";
  const status = (s) =>
    `<span class="sp-status" data-state="${escape(s)}">${escape(home.labels[s])}</span>`;
  const message = (s) => {
    notice.textContent = s;
  };
  const show = (title, html) => {
    $(".sp-title").textContent = title;
    body.innerHTML = html;
    $(".sp-error").textContent = "";
    if (!dialog.open) dialog.showModal();
  };
  const groups = () =>
    Object.fromEntries(Object.entries(home.catalog).map(([k, v]) => [k, v.label]));
  function overview() {
    if (!admin()) return "";
    const counts = { total: home.rows.length };
    for (const r of home.rows) counts[r.status] = (counts[r.status] || 0) + 1;
    const bars = (labels, key) =>
      Object.entries(labels)
        .map(([v, l]) => {
          const count = home.rows.filter((r) => r[key] === v).length;
          return `<div class="sp-bar"><span>${escape(l)}</span><meter min="0" max="${home.rows.length || 1}" value="${count}"></meter><b>${count}</b></div>`;
        })
        .join("");
    return `<div class="sp-stats">${Object.entries({
      total: "إجمالي الطلبات",
      ...home.labels,
    })
      .map(([k, v]) => `<div><strong>${counts[k] || 0}</strong>${v}</div>`)
      .join(
        "",
      )}</div><details><summary>توزيع الطلبات حسب الخدمة والحالة</summary><div class="sp-charts"><div>${bars(groups(), "requestType")}</div><div>${bars(home.labels, "status")}</div></div></details>`;
  }
  function render() {
    stage.innerHTML = `${overview()}${
      admin()
        ? ""
        : `<div class="sp-cards">${Object.entries(home.catalog)
            .map(
              ([k, s]) =>
                `<button data-service="${k}"><i aria-hidden="true">${s.icon}</i><strong>${escape(s.label)}</strong><small>${escape(s.intro)}</small></button>`,
            )
            .join("")}</div>`
    }
    <details><summary>إشعارات الخدمات (${home.alerts.length})</summary>${home.alerts.map((a) => `<p><button data-open="${escape(a.requestId)}">${escape(a.title)}</button> ${escape(a.message)} · ${date(a.createdAt)}</p>`).join("") || "<p>لا توجد إشعارات.</p>"}</details>
    <h3>${admin() ? "سجل الطلبات" : home.role === "parent" ? "طلباتي وطلبات أبنائي" : "طلباتي"}</h3>
    ${home.after ? '<p>البحث والإحصاءات للطلبات المحمّلة. <button type="button" data-more-requests>تحميل 50 طلبًا أقدم</button></p>' : ""}<form class="sp-filters"><label>بحث<input name="search" placeholder="اسم الطالب أو رقمه أو رقم الطلب"></label><label>الخدمة<select name="type"><option value="">الكل</option>${options(groups())}</select></label>
    <label>الحالة<select name="status"><option value="">الكل</option>${options(home.labels)}</select></label><label>تاريخ التقديم<input type="date" name="day"></label>
    <label>الترتيب<select name="sort"><option value="desc">الأحدث</option><option value="asc">الأقدم</option></select></label><button type="reset">مسح الفلاتر</button></form><div class="sp-results"></div>`;
    table();
  }
  function table() {
    const f = new FormData($(".sp-filters"));
    const rows = home.rows
      .filter((r) => {
        const local = new Date(r.createdAt);
        const day = [
          local.getFullYear(),
          String(local.getMonth() + 1).padStart(2, "0"),
          String(local.getDate()).padStart(2, "0"),
        ].join("-");
        return (
          (!f.get("type") || r.requestType === f.get("type")) &&
          (!f.get("day") || day === f.get("day")) &&
          (!f.get("status") || r.status === f.get("status")) &&
          [r.id, r.studentNumber, r.studentName, r.studentId]
            .join(" ")
            .toLowerCase()
            .includes(f.get("search").trim().toLowerCase())
        );
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) * (f.get("sort") === "desc" ? -1 : 1));
    const pages = Math.max(1, Math.ceil(rows.length / 10));
    page = Math.min(page, pages - 1);
    $(".sp-results").innerHTML = rows.length
      ? `<div class="sp-scroll"><table><thead><tr>${["رقم الطلب", "الخدمة", "الطالب", "الرقم المدرسي", "مقدّم الطلب", "تاريخ التقديم", "التاريخ المطلوب", "الحالة", "آخر تحديث", ""].map((t) => `<th>${t}</th>`).join("")}</tr></thead><tbody>${rows
          .slice(page * 10, page * 10 + 10)
          .map(
            (r) =>
              `<tr><td><small>${escape(r.id)}</small></td><td>${escape(groups()[r.requestType])}</td><td>${escape(r.studentName)}</td><td>${escape(r.studentNumber)}</td><td>${r.requesterRole === "parent" ? "ولي أمر" : "طالب"}</td><td>${date(r.createdAt)}</td><td>${escape(r.requestedDate) || "—"}</td><td>${status(r.status)}</td><td>${date(r.updatedAt)}</td><td><button data-open="${escape(r.id)}">التفاصيل</button></td></tr>`,
          )
          .join(
            "",
          )}</tbody></table></div><div class="sp-pages"><button data-page="-1" ${page ? "" : "disabled"}>السابق</button> ${page + 1} / ${pages} <button data-page="1" ${page + 1 < pages ? "" : "disabled"}>التالي</button></div>`
      : '<p class="sp-empty">لا توجد طلبات تطابق اختيارك.</p>';
  }
  async function refresh(more = false) {
    const previous = $(".sp-filters") ? Object.fromEntries(new FormData($(".sp-filters"))) : {};
    const data = await api({ op: "home", ...(more ? { after: home.after } : {}) });
    if (more) data.rows = [...new Map([...home.rows, ...data.rows].map((r) => [r.id, r])).values()];
    home = data;
    render();
    for (const [key, v] of Object.entries(previous)) $(".sp-filters").elements[key].value = v;
    table();
  }
  function createForm(k) {
    type = k;
    activeId = crypto.randomUUID();
    operation = activeId;
    const required = home.requiredFiles.includes(k);
    if (!home.children.length)
      return show(
        "الطالب المرتبط",
        "<p>لم يُعثر على ملف طالب مرتبط. راجع إدارة المدرسة للتحقق من ربط الحساب.</p>",
      );
    if (required && !home.upload)
      return show(home.catalog[k].label, "تحتاج الخدمة إلى مرفق. تواصل مع الإدارة لتفعيل التخزين.");
    const children = Object.fromEntries(
      home.children.map((c) => [
        c.id,
        [c.name, c.number, c.grade, c.section].filter(Boolean).join(" • "),
      ]),
    );
    show(
      home.catalog[k].label,
      `<form data-create><label>الطالب • الرقم • الصف • الشعبة<select name="child" ${home.role === "student" ? "disabled" : ""}>${options(children)}</select></label>${home.catalog[k].fields.map(field).join("")}${home.upload ? fileInput(required) : "<small>المرفقات غير مفعّلة في المدرسة حاليًا.</small>"}${home.whatsapp ? '<label><input type="checkbox" name="whatsappConsent"> أوافق على تلقي تنبيه عام عبر واتساب لهذا الطلب.</label>' : ""}<button class="sp-primary">تقديم الطلب</button></form>`,
    );
  }
  async function openRequest(id) {
    detail = await api({ op: "detail", id });
    const r = home.rows.find((r) => r.id === id) || detail.summary;
    if (!r) throw Error("هذا الطلب غير متاح للحساب.");
    if (!home.rows.some((item) => item.id === id)) home.rows.push(r);
    activeId = id;
    operation = crypto.randomUUID();
    const owner = home.uid === r.requesterUid,
      s = detail.status;
    let allowed = [];
    if (admin() && !owner) allowed = [...(next[s] || []), "response", "note"];
    if (owner)
      allowed = s === "info" ? ["supply"] : ["new", "pending"].includes(s) ? ["cancelled"] : [];
    const history = (events) =>
      events
        .map(
          (e) =>
            `<li><b>${escape(actions[e.action])}</b> · ${date(e.createdAt)} · ${escape(home.labels[e.status])}<p>${escape(e.note)}</p>${e.slot ? "موعد مقترح: " + escape(e.slot.date) + " " + escape(e.slot.time) : ""}</li>`,
        )
        .join("");
    show(
      groups()[r.requestType],
      `<div>${status(s)} <small>${escape(id)}</small></div><p>${escape([r.studentName, r.studentNumber, r.grade, r.section].join(" • "))}</p><p>مقدم الطلب: ${escape(r.requesterName)} (${r.requesterRole === "parent" ? "ولي أمر" : "طالب"}) · ${date(r.createdAt)}</p>
    <dl>${home.catalog[r.requestType].fields
      .filter(([key]) => detail.formData[key])
      .map(([key, label]) => `<dt>${escape(label)}</dt><dd>${escape(detail.formData[key])}</dd>`)
      .join("")}</dl>
    ${admin() || owner ? detail.files.map((f, i) => `<button data-download="${i}">تنزيل ${f.issued ? "الوثيقة الصادرة" : "المرفق"} · ${escape(f.name)}</button>`).join("") : ""}
    <h4>سجل الطلب والردود</h4><ol>${history(detail.history)}</ol>${admin() && detail.notes.length ? `<h4>ملاحظات الإدارة الخاصة</h4><ol>${history(detail.notes)}</ol>` : ""}
    ${allowed.length ? `<form data-act><label>الإجراء<select required name="action"><option value="">اختر إجراء</option>${options(Object.fromEntries(allowed.map((a) => [a, actions[a]])))}</select></label><label>التوضيح أو الرد<textarea name="note" maxlength="2000"></textarea></label>${r.requestType === "meeting" && admin() ? "<fieldset class='meeting-slot' hidden disabled><legend>موعد مقترح (اختياري)</legend><label>اليوم<input type='date' name='slotDate'></label><label>الساعة<input type='time' name='slotTime'></label></fieldset>" : ""}<div class="sp-issued"></div><div class="sp-wa"></div><button class="sp-primary">تأكيد الإجراء</button></form>` : ""}`,
    );
  }
  root.addEventListener("input", (e) => {
    if (e.target.closest(".sp-filters")) {
      page = 0;
      table();
    }
  });
  root.addEventListener("reset", () =>
    setTimeout(() => {
      page = 0;
      table();
    }),
  );
  root.addEventListener("change", (e) => {
    if (e.target.name !== "action") return;
    const a = e.target.value;
    const slot = body.querySelector(".meeting-slot");
    if (slot) slot.disabled = slot.hidden = a !== "response";
    body.querySelector("[name=note]").required = [
      "rejected",
      "info",
      "response",
      "note",
      "supply",
    ].includes(a);
    const row = home.rows.find((r) => r.id === activeId);
    $(".sp-wa").innerHTML =
      admin() &&
      home.whatsapp &&
      row?.whatsappConsent &&
      ["approved", "rejected", "info", "completed"].includes(a)
        ? '<label><input type="checkbox" name="sendWhatsapp"> إرسال تنبيه عام عبر واتساب إلى صاحب الطلب</label>'
        : "";
    const doc =
      home.rows.find((r) => r.id === activeId)?.requestType === "document" && a === "completed";
    $(".sp-issued").innerHTML = doc
      ? home.upload
        ? fileInput(true)
        : "يجب تفعيل التخزين لإرفاق الوثيقة الصادرة."
      : "";
    body.querySelector("[data-act] button").disabled = doc && !home.upload;
  });
  async function run(fn) {
    if (busy) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (e) {
      (dialog.open ? $(".sp-error") : notice).textContent = e.message || "تعذر الاتصال.";
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  }
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || busy) return;
    if (b.hasAttribute("data-close")) {
      if (!busy) dialog.close();
      return;
    }
    if (b.hasAttribute("data-more-requests")) return run(() => refresh(true));
    if (b.hasAttribute("data-refresh"))
      return run(async () => {
        message("جارٍ تحميل الطلبات…");
        await refresh();
        message("");
      });
    if (b.dataset.service) return createForm(b.dataset.service);
    if (b.dataset.page) {
      page += Number(b.dataset.page);
      table();
    }
    if (b.dataset.open) return run(() => openRequest(b.dataset.open));
    if (b.dataset.download !== undefined)
      return run(async () => {
        const f = await api({
          op: "download",
          id: activeId,
          index: Number(b.dataset.download),
        });
        const url = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], {
            type: f.type,
          }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = f.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 15000);
      });
  });
  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });
  root.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target;
    if (!form.matches("[data-create],[data-act]") || busy) return;
    run(async () => {
      const data = new FormData(form);
      const create = form.hasAttribute("data-create");
      if (!window.confirm(create ? "هل تؤكد تقديم الطلب؟" : actions[data.get("action")] + "؟"))
        return;
      const file = await readFile(data.get("attachment"));
      const payload = create
        ? {
            op: "create",
            type,
            studentId: form.elements.child.value,
            formData: Object.fromEntries(home.catalog[type].fields.map(([k]) => [k, data.get(k)])),
          }
        : {
            op: "act",
            action: data.get("action"),
            note: data.get("note"),
            slot:
              data.get("slotDate") || data.get("slotTime")
                ? { date: data.get("slotDate"), time: data.get("slotTime") }
                : null,
            version: detail.version,
          };
      const result = await api({
        ...payload,
        id: activeId,
        operation,
        file,
        whatsappConsent: data.has("whatsappConsent"),
        sendWhatsapp: data.has("sendWhatsapp"),
      });
      dialog.close();
      message("تم حفظ الطلب وتحديث السجل.");
      if (result.deliveryId) {
        try {
          const sent = await sendWhatsapp([result.deliveryId]);
          message("تم حفظ القرار. حالة واتساب: " + (sent[0]?.status || "راجع سجل التسليم"));
        } catch {
          message("تم حفظ القرار والإشعار الداخلي. تعذر تأكيد إرسال واتساب، راجع سجل التسليم.");
        }
      }
      await refresh();
    });
  });
  const start = () => {
    if (opening || home) return;
    opening = true;
    run(async () => {
      try {
        message("جارٍ تحميل الخدمات…");
        await refresh();
        message("");
      } finally {
        opening = false;
      }
    });
  };
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((x) => x.isIntersecting)) {
      observer.disconnect();
      start();
    }
  });
  observer.observe(root);
}
