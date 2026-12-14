// Builds test/unit.test.ts with the `vscode` module replaced by a stub, then runs it under Node.
const path = require("path");
const { spawnSync } = require("child_process");
const esbuild = require("esbuild");

const outfile = path.join(__dirname, ".out", "unit.js");
esbuild.buildSync({
  entryPoints: [path.join(__dirname, "unit.test.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile,
  alias: { vscode: path.join(__dirname, "vscode-stub.js") },
  logLevel: "error",
});
const r = spawnSync(process.execPath, [outfile], { stdio: "inherit" });
process.exit(r.status ?? 1);
