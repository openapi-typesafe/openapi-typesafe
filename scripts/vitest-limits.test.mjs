// Run by `lint:test-limits` with the test runner of Node.js: `node --test <this file>`.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseCLI, resolveConfig } from "vitest/node";
import { HANG_STOPS } from "../vitest.limits.ts";
import { ownLimitsOf } from "./test-own-limits.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORKSPACE_FOLDERS = ["packages", "tools"];
const VITEST_CALL = /^vitest\b/;
const TEST_FILE = /\.test\.[cm]?tsx?$/;
const INSTALLED = `${sep}node_modules${sep}`;

/** The commands of the workspace's scripts that run Vitest. */
function vitestCommands(workspace) {
  const path = `${ROOT}/${workspace}/package.json`;
  const scripts = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).scripts ?? {}) : {};
  return Object.values(scripts)
    .flatMap((script) => script.split("&&"))
    .map((command) => command.trim())
    .filter((command) => VITEST_CALL.test(command));
}

/** The limits that Vitest itself reads for a command: its config file and its own options. */
async function limitsOf(workspace, command) {
  const { options } = parseCLI(command);
  const root = `${ROOT}/${workspace}`;
  const { test } = await resolveConfig({ ...options, root });
  return { testTimeout: test.testTimeout, hookTimeout: test.hookTimeout };
}

/** The test files of a workspace, from its folder. */
function testFiles(workspace) {
  const folder = `${ROOT}/${workspace}/test`;
  return existsSync(folder)
    ? readdirSync(folder, { recursive: true })
        .filter((path) => TEST_FILE.test(path) && !`${sep}${path}`.includes(INSTALLED))
        .map((path) => `${workspace}/test/${path}`)
    : [];
}

describe("the time limits of tests", () => {
  const workspaces = WORKSPACE_FOLDERS.flatMap((folder) =>
    readdirSync(`${ROOT}/${folder}`).map((name) => `${folder}/${name}`),
  );
  const runs = workspaces.flatMap((workspace) =>
    [...new Set(vitestCommands(workspace))].map((command) => ({ workspace, command })),
  );

  it("reads the Vitest commands of the workspaces", () => {
    assert.notEqual(runs.length, 0);
  });

  // Without them a package keeps the defaults of Vitest, which a busy CI machine exceeds.
  for (const { workspace, command } of runs) {
    it(`${workspace}: ${command} takes them from vitest.limits.ts`, async () => {
      assert.deepEqual(await limitsOf(workspace, command), { ...HANG_STOPS });
    });
  }

  // A shorter limit of its own fails a test on a busy machine, and one of the same length would
  // hold the test back when the shared limit grows.
  it("a test sets its own limit only above the shared one", () => {
    const needless = workspaces.flatMap(testFiles).flatMap((path) =>
      ownLimitsOf(path, readFileSync(`${ROOT}/${path}`, "utf8"))
        .filter(({ milliseconds }) => milliseconds <= HANG_STOPS.testTimeout)
        .map(({ line, milliseconds }) => `${path}:${line} ${milliseconds} ms`),
    );

    assert.deepEqual(needless, []);
  });
});

describe("ownLimitsOf", () => {
  for (const [form, text] of [
    ["a number after the callback", "it('a', () => {}, 5_000);"],
    ["an option", "it('a', { timeout: 5_000 }, () => {});"],
    ["a constant", "const LIMIT_MS = 5_000;\nit('a', () => {}, LIMIT_MS);"],
    ["a table", "it.each([1])('a', () => {}, 5_000);"],
    ["a group", "describe.skipIf(false)('a', { timeout: 5_000 }, () => {});"],
    ["a hook", "beforeAll(() => {}, 5_000);"],
  ]) {
    it(`reads the limit that ${form} gives`, () => {
      const limits = ownLimitsOf("a.test.ts", text).map(({ milliseconds }) => milliseconds);

      assert.deepEqual(limits, [5_000]);
    });
  }

  it("reads no limit from the numbers of a test's body or table", () => {
    const text = "it.each([5_000])('a', async (n) => { await run({ timeout: n }, 10); });";

    assert.deepEqual(ownLimitsOf("a.test.ts", text), []);
  });
});
