#!/usr/bin/env node
/**
 * Copies core URDT-PD v2.2 repository assets into `vscode-extension/bundled/`
 * so the packaged `.vsix` is 100% self-contained when installed from the VS Code Marketplace.
 */
const fs = require("fs");
const path = require("path");

const extRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(extRoot, "..");
const bundledRoot = path.join(extRoot, "bundled");

const ITEMS_TO_BUNDLE = [
  { src: "mcp-server", dest: "mcp-server" },
  { src: "skills", dest: "skills" },
  { src: "packs", dest: "packs" },
  { src: "verifiers", dest: "verifiers" },
  { src: "evals/run_evals.py", dest: "evals/run_evals.py" },
  { src: "evals/accuracy", dest: "evals/accuracy" },
  { src: "evals/test_engcalc.py", dest: "evals/test_engcalc.py" },
  { src: "evals/skill_tests.json", dest: "evals/skill_tests.json" },
  { src: "scripts/urdt_install.py", dest: "scripts/urdt_install.py" },
  { src: "CLAUDE.md", dest: "CLAUDE.md" },
  { src: ".github/copilot-instructions.md", dest: ".github/copilot-instructions.md" },
  { src: ".urdt/project_state.json", dest: ".urdt/project_state.json" },
  { src: "docs/comms_log.md", dest: "docs/comms_log.md" },
  { src: "docs/decision_log.md", dest: "docs/decision_log.md" },
  { src: "docs/inter_dept_vv_communication_flowchart.html", dest: "docs/inter_dept_vv_communication_flowchart.html" },
  { src: "datasheets/README.md", dest: "datasheets/README.md" },
];

function shouldSkip(name) {
  return (
    name === "__pycache__" ||
    name.endsWith(".pyc") ||
    name.endsWith(".pyo") ||
    name === ".DS_Store"
  );
}

function copyRecursive(srcPath, destPath) {
  if (!fs.existsSync(srcPath)) {
    return;
  }
  const stat = fs.statSync(srcPath);
  if (stat.isDirectory()) {
    fs.mkdirSync(destPath, { recursive: true });
    for (const entry of fs.readdirSync(srcPath)) {
      if (shouldSkip(entry)) {
        continue;
      }
      copyRecursive(path.join(srcPath, entry), path.join(destPath, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
  }
}

function main() {
  if (fs.existsSync(bundledRoot)) {
    fs.rmSync(bundledRoot, { recursive: true, force: true });
  }
  fs.mkdirSync(bundledRoot, { recursive: true });

  let copiedCount = 0;
  for (const item of ITEMS_TO_BUNDLE) {
    const src = path.join(repoRoot, item.src);
    const dest = path.join(bundledRoot, item.dest);
    if (fs.existsSync(src)) {
      copyRecursive(src, dest);
      copiedCount += 1;
    }
  }

  // Also copy root LICENSE and README.md into vscode-extension/ if not present for vsce packaging
  const rootLicense = path.join(repoRoot, "LICENSE");
  if (fs.existsSync(rootLicense)) {
    fs.copyFileSync(rootLicense, path.join(extRoot, "LICENSE"));
  }

  console.log(`[bundle-assets] Bundled ${copiedCount} URDT-PD asset trees into ${bundledRoot}`);
}

main();
