// Offline only. Record ambiguous dates, never guess school years or write to Firebase.
const fs = require("node:fs");
function plan(rows) {
  const ids = new Set(),
    report = { total: rows.length, unchanged: 0, review: [], indexed: [] };
  for (const row of rows) {
    if (typeof row.id !== "string" || !row.id || ids.has(row.id))
      throw Error("Missing or duplicate document ID");
    ids.add(row.id);
    if (row.schemaVersion === 2) {
      report.unchanged++;
      continue;
    }
    const absent = ["studentId", "yearId", "termId", "assessmentId"].filter((k) => !row[k]);
    if (absent.length) report.review.push({ id: row.id, absent });
    else
      report.indexed.push({
        id: row.id,
        studentId: row.studentId,
        yearId: row.yearId,
        assessmentId: row.assessmentId,
      });
  }
  return report;
}
if (require.main === module)
  console.log(JSON.stringify(plan(JSON.parse(fs.readFileSync(process.argv[2], "utf8"))), null, 2));
module.exports = plan;
