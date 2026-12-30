import { describe, expect, it } from "vitest";
import { KEPT_BATCH, RENAMED_BATCH, UNCHANGED_BATCH } from "../support/batch-command-cases.js";
import {
  JSX_TEXT,
  KEPT_JAVASCRIPT,
  KEPT_LOOKUPS_JAVASCRIPT,
  LOOKUP_JAVASCRIPT,
  RENAMED_JAVASCRIPT,
  REPORTED_JAVASCRIPT,
  UNCHANGED_JAVASCRIPT,
} from "../support/javascript-command-cases.js";
import { KEPT_NIX, RENAMED_NIX, UNCHANGED_NIX } from "../support/nix-command-cases.js";
import {
  KEPT_LOOKUPS_POWERSHELL,
  KEPT_POWERSHELL,
  LOOKUP_POWERSHELL,
  RENAMED_POWERSHELL,
  UNCHANGED_POWERSHELL,
} from "../support/powershell-command-cases.js";
import { pwshFor } from "../support/powershell-oracle.js";
import { CAN_START_STUBS, migratedProgram, startedRuns } from "../support/program-oracle.js";
import {
  KEPT_LOOKUPS_PYTHON,
  KEPT_PYTHON,
  LOOKUP_PYTHON,
  RENAMED_PYTHON,
  UNCHANGED_PYTHON,
} from "../support/python-command-cases.js";
import { RUN_LOOKUPS } from "../support/run-lookup-cases.js";
import { withNewNames } from "../support/runner-oracle.js";

/** The generators that a program starts itself, against the real interpreter (program-oracle.ts). */

const OLD_NAME = "[openapi-typescript]";
const NODE_FILE = "gen.mjs";
const PYTHON = "python3";
const PYTHON_FILE = "gen.py";
const POWERSHELL_FILE = "gen.ps1";
const BATCH_FILE = "gen.bat";
const NIX_FILE = "gen.nix";

describe("migrateProject and a generator that JavaScript starts", () => {
  it.skipIf(!CAN_START_STUBS).each(RENAMED_JAVASCRIPT)(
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

  it("a search for the name in a file stays with a step", async () => {
    const search = 'execSync("grep -q openapi-typescript package.json");';
    const text = `import { execSync } from "node:child_process";\n${search}\n`;

    const migrated = await migratedProgram(NODE_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toEqual([expect.objectContaining({ kind: "old-name-left" })]);
  });

  it.skipIf(!CAN_START_STUBS).each(LOOKUP_JAVASCRIPT)(
    "a lookup is renamed with its run: %s",
    async (_, text) => {
      const { text: migrated, steps } = await migratedProgram(NODE_FILE, text);

      const before = startedRuns(process.execPath, NODE_FILE, text, ["openapi-typescript"]);
      const after = startedRuns(process.execPath, NODE_FILE, migrated, ["openapi-typesafe"]);
      expect(before.join()).toContain("openapi-typescript]");
      expect(after).toEqual(before.map(withNewNames));
      expect(steps).toEqual([]);
    },
  );

  it.each(KEPT_LOOKUPS_JAVASCRIPT)("a lookup stays with a step: %s", async (_, text) => {
    const migrated = await migratedProgram(NODE_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", isLookup: true }),
    ]);
  });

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
  it.skipIf(!CAN_START_STUBS).each(RENAMED_PYTHON)(
    "python gives the same words with the new names: %s",
    async (_, text) => {
      const migrated = await migratedProgram(PYTHON_FILE, text);

      const before = startedRuns(PYTHON, PYTHON_FILE, text);
      const after = startedRuns(PYTHON, PYTHON_FILE, migrated.text);
      expect(before.join()).toContain("openapi-typescript]");
      expect(after).toEqual(before.map(withNewNames));
      expect(migrated.steps).toEqual([]);
      expect((await migratedProgram(PYTHON_FILE, migrated.text)).text).toBe(migrated.text);
    },
  );

  it.skipIf(!CAN_START_STUBS).each(LOOKUP_PYTHON)(
    "python finds the installed generator before and after: %s",
    async (_, text) => {
      const migrated = await migratedProgram(PYTHON_FILE, text);

      const before = startedRuns(PYTHON, PYTHON_FILE, text, ["openapi-typescript"]);
      const after = startedRuns(PYTHON, PYTHON_FILE, migrated.text, ["openapi-typesafe"]);
      expect(before).toEqual(["RUN [openapi-typescript] [a.yaml] [-it]"]);
      expect(after).toEqual(before.map(withNewNames));
      expect(migrated.steps).toEqual([]);
    },
  );

  it.each(KEPT_LOOKUPS_PYTHON)("a lookup stays with a step: %s", async (_, text) => {
    const migrated = await migratedProgram(PYTHON_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command", isLookup: true }),
    );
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

describe("migrateProject and a generator that PowerShell starts", () => {
  it.skipIf(!CAN_START_STUBS).for(RENAMED_POWERSHELL)(
    "pwsh gives the same words with the new names: %s",
    async ([, text], context) => {
      const pwsh = pwshFor(context);
      const migrated = await migratedProgram(POWERSHELL_FILE, text);

      const before = startedRuns(pwsh, POWERSHELL_FILE, text);
      const after = startedRuns(pwsh, POWERSHELL_FILE, migrated.text);
      expect(before.join()).toContain("openapi-typescript]");
      expect(after).toEqual(before.map(withNewNames));
      expect(migrated.steps).toEqual([]);
      expect((await migratedProgram(POWERSHELL_FILE, migrated.text)).text).toBe(migrated.text);
    },
  );

  it.skipIf(!CAN_START_STUBS).for(LOOKUP_POWERSHELL)(
    "pwsh finds the installed generator before and after: %s",
    async ([, text], context) => {
      const pwsh = pwshFor(context);
      const migrated = await migratedProgram(POWERSHELL_FILE, text);

      const before = startedRuns(pwsh, POWERSHELL_FILE, text, ["openapi-typescript"]);
      const after = startedRuns(pwsh, POWERSHELL_FILE, migrated.text, ["openapi-typesafe"]);
      expect(before).toEqual(["RUN [openapi-typescript] [a.yaml] [-it]"]);
      expect(after).toEqual(before.map(withNewNames));
      expect(migrated.steps).toEqual([]);
    },
  );

  it.each([
    ["that says it is generated", "gen.ps1", "# Generated by setup.ps1, do not edit\n"],
    ["named like prose", "scripts/history-gen.ps1", ""],
    ["of batch named like prose", "news.cmd", ""],
    ["of batch named like a list of changes", "changes.bat", "@echo off\r\n"],
  ])("a script %s is renamed", async (_, path, head) => {
    const { text, steps } = await migratedProgram(path, `${head}npx openapi-typescript a.yaml\n`);

    expect(text).toBe(`${head}npx openapi-typesafe a.yaml\n`);
    expect(steps).toEqual([]);
  });

  it.each(KEPT_LOOKUPS_POWERSHELL)("a lookup stays with a step: %s", async (_, lookup) => {
    const run = "npx openapi-typescript b.yaml -it\n";

    const { text, steps } = await migratedProgram(POWERSHELL_FILE, `${run}${lookup}\n`);

    expect(text).toBe(`npx openapi-typesafe b.yaml --immutable\n${lookup}\n`);
    expect(steps).not.toEqual([]);
  });

  it.each(KEPT_POWERSHELL)("a name stays with a step: %s", async (_, text, blockedBy) => {
    const migrated = await migratedProgram(POWERSHELL_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
    );
  });

  it.each(UNCHANGED_POWERSHELL)("a text stays: %s", async (_, text) => {
    expect((await migratedProgram(POWERSHELL_FILE, text)).text).toBe(text);
  });
});

const HOSTS = {
  javascript: [() => process.execPath, NODE_FILE],
  python: [() => PYTHON, PYTHON_FILE],
  powershell: [pwshFor, POWERSHELL_FILE],
} as const;

describe("migrateProject and a lookup whose result a program tests and runs", () => {
  it.skipIf(!CAN_START_STUBS).for(RUN_LOOKUPS)(
    "the lookup stays with a step: %s of %s",
    async ([, language, text], context) => {
      const [interpreterFor, path] = HOSTS[language];
      const interpreter = interpreterFor(context);

      const migrated = await migratedProgram(path, text);

      const before = startedRuns(interpreter, path, text);
      const [found, ordinary, ...others] = startedRuns(interpreter, path, migrated.text);
      expect(before).toHaveLength(2);
      expect([found, ordinary, ...others]).toEqual([before[0], withNewNames(before[1] ?? "")]);
      expect(found).toBe("RUN [openapi-typescript] [a.yaml] [-it]");
      expect(migrated.steps).toEqual([
        expect.objectContaining({ kind: "old-name-in-command", isLookup: true }),
      ]);
    },
  );

  it("a variable that a script exports stays with a step", async () => {
    const lookup = 'export const bin = execSync("which openapi-typescript").toString();';
    const run = 'if (!bin) execSync("npx openapi-typescript b.yaml");';
    const head = 'import { execSync } from "node:child_process";';

    const { text, steps } = await migratedProgram(NODE_FILE, [head, lookup, run].join("\n"));

    expect(text).toBe([head, lookup, run.replace("typescript", "typesafe")].join("\n"));
    expect(steps).toEqual([expect.objectContaining({ isLookup: true })]);
  });
});

// No test machine has a real cmd.exe, so the text after the migration is compared.
describe("migrateProject and a generator that a batch file starts", () => {
  it.each(RENAMED_BATCH)("the name and its flags are renamed: %s", async (_, text) => {
    const migrated = await migratedProgram(BATCH_FILE, text);

    expect(migrated.text).toBe(
      text.replaceAll("openapi-typescript", "openapi-typesafe").replace(" -it", " --immutable"),
    );
    expect(migrated.steps).toEqual([]);
    expect((await migratedProgram(BATCH_FILE, migrated.text)).text).toBe(migrated.text);
  });

  it.each(KEPT_BATCH)("a name stays with a step: %s", async (_, text, blockedBy) => {
    const migrated = await migratedProgram(BATCH_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
    );
  });

  it.each([
    ["a path to the program", "node_modules\\.bin\\openapi-typescript a.yaml"],
    ["a program that is not known", "call x openapi-typescript --output=x.ts a.yaml"],
  ])("a name stays with a step after %s", async (_, line) => {
    const { text, steps } = await migratedProgram(BATCH_FILE, `${line}\n`);

    expect(text).toBe(`${line}\n`);
    expect(steps).toEqual([expect.objectContaining({ kind: "old-name-in-command" })]);
  });

  it.each([
    ["whose output a file gets", "where openapi-typescript > tool.txt"],
    ["whose output another command gets", "where openapi-typescript | findstr cmd"],
    ["whose output a loop gets", "for /f %%i in ('where openapi-typescript') do set T=%%i"],
    ["before a block", "where openapi-typescript >nul 2>nul && ("],
    ["in an installation", "if errorlevel 1 npm i -g openapi-typescript"],
  ])("a name %s stays with a step beside a run", async (_, line) => {
    const run = "npx openapi-typescript a.yaml\r\n";

    const { text, steps } = await migratedProgram(BATCH_FILE, `${run}${line}\r\n`);

    expect(text).toBe(`npx openapi-typesafe a.yaml\r\n${line}\r\n`);
    expect(steps).toEqual([expect.objectContaining({ location: `${BATCH_FILE}:2` })]);
  });

  it.each(UNCHANGED_BATCH)("a text stays: %s", async (_, text) => {
    expect((await migratedProgram(BATCH_FILE, text)).text).toBe(text);
  });
});

// No test machine has a real nix, so the text after the migration is compared.
describe("migrateProject and a generator that a script of nix starts", () => {
  it.each(RENAMED_NIX)("the name and its flags are renamed: %s", async (_, text) => {
    const migrated = await migratedProgram(NIX_FILE, text);

    expect(migrated.text).toBe(
      text.replaceAll("openapi-typescript", "openapi-typesafe").replace(" -it", " --immutable"),
    );
    expect(migrated.steps).toEqual([]);
    expect((await migratedProgram(NIX_FILE, migrated.text)).text).toBe(migrated.text);
  });

  it.each(KEPT_NIX)("a name stays with a step: %s", async (_, text, blockedBy) => {
    const migrated = await migratedProgram(NIX_FILE, text);

    expect(migrated.text).toBe(text);
    expect(migrated.steps).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
    );
  });

  it.each(UNCHANGED_NIX)("a text stays: %s", async (_, text) => {
    expect((await migratedProgram(NIX_FILE, text)).text).toBe(text);
  });
});
