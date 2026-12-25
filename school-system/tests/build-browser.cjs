const fs = require("fs"),
  path = require("path");
const esbuild = require("esbuild");
const root = path.resolve(process.env.PORTAL_WEB_ROOT || "hosting-dist"),
  copy = process.env.PORTAL_BROWSER_DIR;
fs.cpSync(root, copy, { recursive: true });
const version = "12.19.0";
for (const f of fs.readdirSync(copy + "/js")) {
  const p = copy + "/js/" + f;
  let s = fs
    .readFileSync(p, "utf8")
    .replaceAll("https://www.gstatic.com/firebasejs/" + version + "/firebase-", "/sdk/firebase-");
  if (f === "firebase-config.js") {
    const demoConfig = s.replace(
      /const firebaseConfig = \{[\s\S]*?\};/,
      'const firebaseConfig={apiKey:"demo",projectId:"demo-school-services",authDomain:"localhost",appId:"demo",storageBucket:"demo-school-services.appspot.com"};',
    );
    if (s === demoConfig) throw Error("Could not switch to demo Firebase config");
    s = demoConfig;
    s +=
      "\nimport {connectAuthEmulator} from '/sdk/firebase-auth.js';import {connectFirestoreEmulator} from '/sdk/firebase-firestore.js';connectAuthEmulator(auth,'http://127.0.0.1:9098',{disableWarnings:true});connectFirestoreEmulator(db,'127.0.0.1',8086);";
  }
  if (f === "service-portal.js" || f === "assistant-api.js" || f === "academic-api.js") {
    s +=
      "\nimport {connectFunctionsEmulator} from '/sdk/firebase-functions.js';connectFunctionsEmulator(getFunctions(app,'us-central1'),'127.0.0.1',5003);";
  }
  fs.writeFileSync(p, s);
}
const entries = {};
for (const mod of ["app", "auth", "firestore", "functions"]) {
  const p = path.join(__dirname, "node_modules", "sdk-" + mod + ".mjs");
  fs.writeFileSync(p, 'export * from "firebase/' + mod + '";');
  entries["firebase-" + mod] = p;
}
esbuild.buildSync({
  entryPoints: entries,
  outdir: copy + "/sdk",
  bundle: true,
  format: "esm",
  splitting: true,
  platform: "browser",
  logLevel: "silent",
});
fs.writeFileSync(
  copy + "/fixture.html",
  '<!doctype html><html lang="ar"><body>اختبار محلي</body></html>',
);
