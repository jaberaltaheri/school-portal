const { spawn } = require("node:child_process");
const path = require("node:path");
async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, "local-callable.cjs")], {
    stdio: "inherit",
  });
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 100));
      try {
        await fetch("http://127.0.0.1:5003");
        ready = true;
      } catch {}
    }
    if (!ready) throw Error("Local callable did not start");
    const run = (cmd, args) =>
      new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { stdio: "inherit" });
        child.on("error", reject);
        child.on("exit", (n) => (n === 0 ? resolve() : reject(Error("Test exited " + n))));
      });
    await run(process.execPath, [path.join(__dirname, "acceptance.cjs")]);
    if (process.env.PORTAL_BROWSER_TEST) await run("python", [process.env.PORTAL_BROWSER_TEST]);
  } finally {
    server.kill();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
