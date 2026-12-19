// Runs the native updater host's Python unit tests (tools/unit/updater/) under
// the Node test runner, so the existing test_command and CI pick them up (K49).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("updater host: python unittest suite passes", () => {
  const r = spawnSync(
    "python3",
    ["-I", "-m", "unittest", "discover", "-s", "tools/unit/updater", "-p", "test_*.py", "-v"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
