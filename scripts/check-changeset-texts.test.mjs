// Run by `lint:changesets` with the test runner of Node.js: `node --test <this file>`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./check-changeset-texts.mjs", import.meta.url));

describe("check-changeset-texts", () => {
  let project;

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "changeset-texts-"));
  });

  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  const write = (path, text) => {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), text);
  };
  const check = () => spawnSync(process.execPath, [SCRIPT], { cwd: project, encoding: "utf8" });

  it("passes a stable release, which leaves no folder of prereleases", () => {
    write(".changeset/config.json", "{}");

    const { status, stderr } = check();

    assert.deepEqual({ status, stderr }, { status: 0, stderr: "" });
  });

  it("reads the changesets of the prereleases too", () => {
    write(".changeset/one.md", "A fix.\n");
    write(".changeset/pre/two.md", "See ADR-043.\n");

    const { status, stderr } = check();

    assert.equal(status, 1);
    assert.match(stderr, /two\.md:1: names an ADR/);
  });
});
