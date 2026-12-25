// One source for Node and the browser. tools/build.cjs copies the file without transpilation.
(function (root) {
  "use strict";
  const asNumber = (n) =>
    (typeof n === "number" || (typeof n === "string" && n.trim() !== "")) &&
    Number.isFinite(Number(n))
      ? Number(n)
      : null;
  const ratio = (n, d) => (d > 0 ? Math.round((n * 1000) / d) / 10 : null);
  const format = (v, sign = "%") => (v == null ? "—" : String(v) + sign);
  function gradeKey(r) {
    if (r.id) return JSON.stringify(["record", r.id]);
    return r.assessmentId && r.studentId
      ? JSON.stringify(["assessment", r.studentId, r.yearId, r.assessmentId])
      : null;
  }
  function grades(rows) {
    let points = 0,
      maximum = 0,
      missing = 0,
      invalid = 0,
      highest = null;
    const valid = [],
      seen = new Set();
    for (const r of rows) {
      if (!r || r.voided) continue;
      const key = gradeKey(r);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      const score = asNumber(r.grade ?? r.score),
        max = asNumber(r.maxGrade ?? r.maxScore);
      if (score === null) {
        missing++;
        continue;
      }
      if (max === null || max <= 0 || score < 0 || score > max) {
        invalid++;
        continue;
      }
      valid.push(r);
      points += score;
      maximum += max;
      highest = Math.max(highest || 0, ratio(score, max));
    }
    return {
      points,
      maximum,
      valid,
      missing,
      invalid,
      count: valid.length,
      average: ratio(points, maximum),
      highest,
    };
  }
  const states = new Map(
    ["حاضر", "غائب", "متأخر", "مبرر", "present", "absent", "late", "excused"].map((x, i) => [
      x,
      ["حاضر", "غائب", "متأخر", "مبرر"][i % 4],
    ]),
  );
  // Apply only the matching school year's dates. Never assign an archive row to a year.
  function withCalendar(rows, calendar) {
    const byYear = new Map(calendar.map((y) => [y.yearId, new Set(y.holidays || [])]));
    const knownDays = new Set(calendar.flatMap((y) => y.holidays || []));
    return rows.map((r) => {
      const closed = r?.yearId ? byYear.get(r.yearId) : knownDays;
      return r && closed?.has(r.date) ? { ...r, holiday: true } : r;
    });
  }
  function attendance(rows, holidays = []) {
    const closed = new Set(holidays),
      days = new Map(),
      conflicts = new Set();
    let excluded = 0,
      duplicates = 0;
    for (const r of rows) {
      if (!r) {
        excluded++;
        continue;
      }
      const status = states.get(
        String(r.status || "")
          .trim()
          .toLowerCase(),
      );
      if (
        !status ||
        r.voided ||
        r.holiday === true ||
        r.isSchoolDay === false ||
        closed.has(r.date) ||
        !r.studentId ||
        !validDay(r.date)
      ) {
        excluded++;
        continue;
      }
      const k = JSON.stringify([r.studentId, r.date]);
      if (days.has(k)) {
        duplicates++;
        if (days.get(k).status !== status) conflicts.add(k);
      }
      days.set(k, { ...r, status });
    }
    conflicts.forEach((k) => days.delete(k));
    const records = [...days.values()],
      count = (s) => records.filter((r) => r.status === s).length;
    const present = count("حاضر"),
      late = count("متأخر"),
      absent = count("غائب"),
      excused = count("مبرر"),
      total = records.length;
    const effectiveDays = total;
    return {
      records,
      conflicts: conflicts.size,
      excluded,
      duplicates,
      present,
      late,
      absent,
      excused,
      total,
      effectiveDays,
      attendanceRate: ratio(present + late, effectiveDays),
      absenceRate: ratio(absent, effectiveDays),
      excusedRate: ratio(excused, effectiveDays),
      punctualityRate: ratio(present, effectiveDays),
    };
  }
  function validDay(s) {
    return (
      typeof s === "string" &&
      /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s
    );
  }
  function rollup(rows) {
    const sum = (k) => rows.reduce((total, x) => total + Number(x[k] || 0), 0);
    const present = sum("حاضر"),
      absent = sum("غائب"),
      late = sum("متأخر"),
      excused = sum("مبرر");
    const days = present + absent + late + excused;
    return {
      marks: sum("marks"),
      points: sum("points"),
      maximum: sum("maximum"),
      average: ratio(sum("points"), sum("maximum")),
      total: days,
      present,
      absent,
      late,
      excused,
      attendanceRate: ratio(present + late, days),
      absenceRate: ratio(absent, days),
      excusedRate: ratio(excused, days),
    };
  }
  const api = Object.freeze({
    grades,
    asNumber,
    gradeKey,
    withCalendar,
    attendance,
    rollup,
    format,
    ratio,
    validDay,
  });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SchoolMetrics = api;
})(globalThis);
