import { describe, expect, it } from "vitest";
import {
  JSX_TEXT,
  KEPT_JAVASCRIPT,
  RENAMED_JAVASCRIPT,
  REPORTED_JAVASCRIPT,
  UNCHANGED_JAVASCRIPT,
} from "../support/javascript-command-cases.js";
import { migratedProgram, startedRuns } from "../support/program-oracle.js";
import { KEPT_PYTHON, RENAMED_PYTHON, UNCHANGED_PYTHON } from "../support/python-command-cases.js";
import { withNewNames } from "../support/runner-oracle.js";

/** The generators that a program starts itself, against the real interpreter (program-oracle.ts). */

const OLD_NAME = "[openapi-typescript]";
const NODE_FILE = "gen.mjs";
const PYTHON = "python3";
const PYTHON_FILE = "gen.py";

describe("migrateProject and a generator that JavaScript starts", () => {
  it.each(RENAMED_JAVASCRIPT)(
    "node gives the same words with the new names: %s",
    async (_, text) => {
      const migrated = await migratedProgram(NODE_FILE, text);

      const before = startedRuns(process.execPath, NODE_FILE, text);
      const after = startedRuns(process.execPath, NODE_FILE, migrated.text);
      expect(before.join()).toContain("openapi-typescript]");
      expect(after).toEqual(before.map(withNewNames));
      expect(migrated.text).not.toContain(OLD_NAME.slice(1, -1));
      expect(migrated.steps).toEqual([]);
    },
  );

  it.each(KEPT_JAVASCRIPT)("a name stays with a step: %s", async (_, text, blockedBy) => {
    const migrated = await migratedProgram("gen.mjs", text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
    ]);
  });

  it.each(UNCHANGED_JAVASCRIPT)("a string stays: %s", async (_, text) => {
    expect((await migratedProgram("gen.js", text)).text).toBe(text);
  });

  it("the text of an element stays", async () => {
    expect((await migratedProgram("gen.jsx", JSX_TEXT)).text).toBe(JSX_TEXT);
  });

  it.each([
    [
      "Windows line ends",
      'const { execSync } = require("child_process");\r\nexecSync(`npx openapi-typescript \\\r\n  a.yaml -it`);\r\n',
    ],
    [
      "a byte order mark",
      '\uFEFFrequire("child_process").execSync("npx openapi-typescript a.yaml -it");\n',
    ],
    [
      "the rest of the text",
      'require("child_process").execSync("npx openapi-typescript \u00e9\\u{1F600}\\x41.yaml -it");\n',
    ],
  ])("the edit keeps %s", async (_, text) => {
    const { text: after } = await migratedProgram("gen.js", text);

    expect(after).toBe(
      text.replace("openapi-typescript", "openapi-typesafe").replace(" -it", " --immutable"),
    );
  });

  it.each(REPORTED_JAVASCRIPT)("the name stays with a step for %s", async (_, text) => {
    const { text: after, steps } = await migratedProgram("gen.ts", text);

    expect(after).toBe(text);
    expect(steps).toEqual([
      expect.objectContaining({
        kind: "command-string",
        to: "npx openapi-typesafe a.yaml --immutable",
      }),
    ]);
  });

  it("a migrated file stays as it is the second time", async () => {
    for (const [, text] of [...RENAMED_JAVASCRIPT, ...KEPT_JAVASCRIPT]) {
      const once = await migratedProgram(NODE_FILE, text);

      expect((await migratedProgram(NODE_FILE, once.text)).text).toBe(once.text);
    }
  });
});

describe("migrateProject and a generator that Python starts", () => {
  it.each(RENAMED_PYTHON)("python gives the same words with the new names: %s", async (_, text) => {
    const migrated = await migratedProgram(PYTHON_FILE, text);

    const before = startedRuns(PYTHON, PYTHON_FILE, text);
    const after = startedRuns(PYTHON, PYTHON_FILE, migrated.text);
    expect(before.join()).toContain("openapi-typescript]");
    expect(after).toEqual(before.map(withNewNames));
    expect(migrated.steps).toEqual([]);
    expect((await migratedProgram(PYTHON_FILE, migrated.text)).text).toBe(migrated.text);
  });

  it.each(KEPT_PYTHON)("a name stays with a step: %s", async (_, text, blockedBy) => {
    const migrated = await migratedProgram(PYTHON_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
    );
  });

  it.each(UNCHANGED_PYTHON)("a text stays: %s", async (_, text) => {
    expect((await migratedProgram(PYTHON_FILE, text)).text).toBe(text);
  });
});
