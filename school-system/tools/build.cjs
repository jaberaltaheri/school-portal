const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const web = path.join(root, "web");
const out = path.join(root, "hosting-dist");
const shared = "../../portal-backend/metrics.js";

if (fs.lstatSync(out, { throwIfNoEntry: false })?.isSymbolicLink())
  throw Error("Invalid output path");
fs.rmSync(out, { recursive: true, force: true });
function copy(source, target) {
  const dest = path.join(out, target);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(source, dest);
}
const assets = new Map([
  ["", /^(?:[\w-]+\.html|sw\.js)$/],
  ["js", /^[\w-]+\.js$/],
  ["css", /^[\w-]+\.css$/],
  ["fonts", /^[\w-]+\.woff2$/],
  ["images", /^[\w-]+\.svg$/],
  ["vendor", /^exceljs\.min\.js$/],
]);
for (const [dir, allowed] of assets) {
  for (const file of fs.readdirSync(path.join(web, dir), { withFileTypes: true })) {
    if (!file.isFile() || !allowed.test(file.name)) continue;
    const relative = path.join(dir, file.name);
    copy(path.join(web, relative), relative);
  }
}
// Serve the same calculations as the backend without exposing the backend directory.
const utils = path.join(out, "js", "utils.js");
const source = fs.readFileSync(utils, "utf8");
if (!source.includes(shared)) throw Error("Missing shared metrics import");
fs.writeFileSync(utils, source.replaceAll(shared, "./metrics.js"));
copy(path.join(root, "portal-backend", "metrics.js"), "js/metrics.js");
for (const name of ["Cairo-LICENSE", "ExcelJS-LICENSE"]) {
  copy(path.join(root, "licenses", name), "licenses/" + name + ".txt");
}
console.log("Built static frontend in hosting-dist");
