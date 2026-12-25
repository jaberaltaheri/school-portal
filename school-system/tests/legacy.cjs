const assert = require("node:assert/strict"),
  plan = require("../tools/legacy-review.cjs");
const sample = [
  { id: "v1", studentId: "a", termId: "First", grade: 45 },
  { id: "v2", schemaVersion: 2 },
];
const before = JSON.stringify(sample),
  out = plan(sample);
assert.deepEqual(plan(sample), out);
assert.equal(out.review.length, 1);
assert.equal(out.unchanged, 1);
assert.equal(JSON.stringify(sample), before);
assert.throws(() => plan(sample.concat(sample)));
console.log("PASS legacy preview twice, unchanged input, duplicate rejected");
