const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { hosting } = require("../firebase.json");
const root = path.resolve(__dirname, "..");
const out = path.join(root, hosting.public);
const files = new Set(
  fs
    .readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) =>
      path.relative(out, path.join(item.parentPath, item.name)).split(path.sep).join("/"),
    ),
);
const redirects = new Map(hosting.redirects.map((r) => [r.source.slice(1), r.destination]));
const errors = [];
let refs = 0;
function check(file, ref) {
  if (!ref || /^(?:[a-z][\w+.-]*:|\/\/|#|\?)/i.test(ref)) return;
  const target = ref.split(/[?#]/)[0];
  const local = target.startsWith("/")
    ? target.slice(1)
    : path.posix.join(path.posix.dirname(file), target);
  if (!files.has(local || "index.html") && !redirects.has(local)) errors.push(file + " -> " + ref);
  refs++;
}
for (const file of files) {
  assert.match(
    file,
    /^(?:[\w-]+\.html|sw\.js|js\/[\w-]+\.js|css\/[\w-]+\.css|fonts\/[\w-]+\.woff2|images\/[\w-]+\.svg|vendor\/exceljs\.min\.js|licenses\/[\w-]+\.txt)$/,
  );
  if (!/\.(?:js|html|css)$/.test(file) || file.startsWith("vendor/")) continue;
  const text = fs.readFileSync(path.join(out, file), "utf8");
  if (file.endsWith(".html")) {
    const markup = text
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, "$1");
    const ids = new Set();
    for (const [, id] of markup.matchAll(/\sid\s*=\s*["']([^"']+)["']/gi)) {
      if (ids.has(id)) errors.push(file + " duplicate id: " + id);
      ids.add(id);
    }
    for (const [, ref] of markup.matchAll(/\s(?:src|href)\s*=\s*["']([^"']+)["']/gi))
      check(file, ref);
  }
  for (const [, ref] of text.matchAll(/\b(?:from\s*|import\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g))
    check(file, ref);
  if (!file.endsWith(".js"))
    for (const [, ref] of text.matchAll(/url\(\s*["']?([^"')\s]+)/gi)) check(file, ref);
}
for (const role of ["student", "parent"]) {
  const legacy = role + "-login.html";
  assert(!files.has(legacy));
  assert.equal(redirects.get(legacy), "/login.html?role=" + role);
  check(legacy, redirects.get(legacy));
}
assert.deepEqual(
  fs.readFileSync(path.join(out, "js/metrics.js")),
  fs.readFileSync(path.join(root, "portal-backend/metrics.js")),
);
assert(files.has("index.html") && files.has("404.html"));
assert.deepEqual(errors, []);
console.log("PASS build structure, static IDs and " + refs + " local references");
