import { assistant, displayReport } from "./assistant-api.js";
const button = document.querySelector("#aiInsights button");
button?.addEventListener("click", async () => {
  const target = document.getElementById("aiReport");
  button.disabled = true;
  target.textContent = "جارٍ حساب التقرير…";
  try {
    const question = document.getElementById("aiMetric").value;
    const r = await assistant({
      op: "ask",
      question,
      nonce: crypto.randomUUID(),
    });
    target.replaceChildren(displayReport(r.answer));
  } catch (e) {
    target.textContent = e.message || "تعذّر تحميل التقرير.";
  } finally {
    button.disabled = false;
  }
});
