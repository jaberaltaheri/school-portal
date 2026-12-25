// Only the school year and its non-instructional dates are needed by attendance views.
const { HttpsError } = require("firebase-functions/v2/https");
module.exports = async function readCalendar(db) {
  const snap = await db.collection("schoolYears").select("yearId", "holidays").limit(101).get();
  if (snap.size > 100)
    throw new HttpsError("resource-exhausted", "تعذّر تحميل تقويم المدرسة كاملًا.");
  return snap.docs.map((doc) => ({
    yearId: doc.get("yearId"),
    holidays: doc.get("holidays") || [],
  }));
};
