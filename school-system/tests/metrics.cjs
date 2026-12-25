const assert = require("node:assert/strict"),
  m = require("../portal-backend/metrics");
const r = [
  { studentId: "a", grade: 4, maxGrade: 5 },
  { studentId: "a", score: 5, maxScore: 10 },
];
assert.equal(m.grades(r).average, 60);
assert.equal(
  m.grades([...r, { grade: "", maxGrade: 30 }, { grade: 20, maxGrade: 10 }]).average,
  60,
);
assert.equal(m.grades([{ grade: 0, maxGrade: 100 }]).average, 0);
assert.equal(m.grades([]).average, null);
assert.equal(m.grades([...r, ...r.map((g) => ({ ...g, voided: true }))]).count, 2);
const one = { studentId: "a", date: "2026-12-15", status: "حاضر" },
  other = { ...one, date: "2026-12-16", status: "مبرر" };
assert.equal(m.attendance([one, other]).attendanceRate, 50);
assert.equal(m.attendance([one, one, other]).total, 2);
assert.equal(m.attendance([other]).attendanceRate, 0);
assert.equal(m.attendance([one, { ...one, status: "غائب" }]).conflicts, 1);
assert.equal(m.attendance([one, { ...other, status: "غائب" }], [other.date]).absenceRate, 0);
assert.equal(
  m.attendance([
    { ...one, status: "late" },
    { ...other, status: "absent" },
  ]).attendanceRate,
  50,
);
assert.equal(m.attendance([{ ...one, status: "absent" }]).absenceRate, 100);
assert.equal(m.attendance([{ ...one, isSchoolDay: false }]).total, 0);
assert.equal(m.attendance([{ ...one, date: "2026-02-30" }]).total, 0);
assert.equal(m.attendance([one, other]).excusedRate, 50);
assert.equal(m.attendance([one, other]).absenceRate, 0);
assert.equal(m.attendance([other]).excusedRate, 100);
assert.equal(m.attendance([]).attendanceRate, null);
assert.equal(m.rollup([{ حاضر: 1, مبرر: 1 }]).attendanceRate, 50);
assert.equal(m.rollup([{ حاضر: 1, مبرر: 1 }]).excusedRate, 50);
const calendar = [{ yearId: "2026", holidays: [other.date] }];
const dated = m.withCalendar([one, other], calendar);
assert.equal(m.attendance(dated).total, 1);
assert.equal(other.holiday, undefined);
assert.equal(m.attendance(m.withCalendar([{ ...other, yearId: "2025" }], calendar)).total, 1);
assert.equal(
  m.attendance([null, { ...one, status: "" }, { ...other, holiday: true }]).attendanceRate,
  null,
);
assert.equal(
  m.attendance([one, other, { ...one, date: "2026-12-17", status: "غائب" }]).absenceRate,
  33.3,
);
assert.equal(
  m.rollup([
    { marks: 1, points: 4, maximum: 5 },
    { marks: 1, points: 5, maximum: 10 },
  ]).average,
  60,
);
assert.equal(
  m.grades([
    { score: false, maxScore: 5 },
    { grade: 1, maxGrade: 0 },
  ]).average,
  null,
);
assert.equal(
  m.grades([
    { grade: "0", maxGrade: "5" },
    { grade: "5", maxGrade: 10 },
  ]).average,
  33.3,
);
assert.equal(
  m.grades([{ ...r[0], assessmentId: "1" }, { ...r[0], assessmentId: "1" }, r[1]]).average,
  60,
);
assert.equal(m.attendance([{ ...one, status: "late" }, other]).attendanceRate, 50);
console.log("PASS 30 academic assertions");
