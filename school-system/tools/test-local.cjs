// Run from the project root with Node 22, Python, Java 21 and firebase-tools on PATH.
// No live project is supported here.
const path = require("node:path"),
  fs = require("node:fs"),
  os = require("node:os");
const { spawnSync } = require("node:child_process");
const cwd = path.resolve(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "school-qa-"));
function run(cmd, args, extra = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32" && cmd === "firebase",
    env: { ...process.env, CI: "true", FIREBASE_CLI_DISABLE_USAGE: "true", ...extra },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error("Local check failed: " + args.join(" "));
}
try {
  for (const f of [
    "tools/build",
    "tests/structure",
    "tests/metrics",
    "tests/legacy",
    "tests/assistant-provider",
  ])
    run(process.execPath, [f + ".cjs"]);
  for (const [test, flag] of [
    ["browser.py", "0"],
    ["browser-academic.py", "1"],
  ]) {
    const env = {
      PORTAL_BROWSER_DIR: path.join(temp, "web-" + flag),
      PORTAL_WEB_ROOT: path.join(cwd, "hosting-dist"),
      PORTAL_BROWSER_TEST: path.join(cwd, "tests", test),
      PORTAL_PARITY: flag,
    };
    run(process.execPath, ["tests/build-browser.cjs"], env);
    const script = process.platform === "win32" ? '"node tests/run.cjs"' : "node tests/run.cjs";
    run(
      "firebase",
      [
        "emulators:exec",
        "--config",
        "firebase.test.json",
        "--project",
        "demo-school-services",
        "--only",
        "firestore,auth,storage",
        script,
      ],
      env,
    );
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
