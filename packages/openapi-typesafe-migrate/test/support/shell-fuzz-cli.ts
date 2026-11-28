import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  brokenProperties,
  type FuzzCase,
  type FuzzKind,
  fuzzCases,
  oraclePrograms,
  type ToolResult,
} from "./shell-fuzz.js";
import { toolResult } from "./shell-fuzz-tool.js";

/**
 * The long run of the differential fuzz (shell-fuzz.ts), for a local check: more cases than the
 * test, and the tool of this source or a built command (`--bin`, such as an earlier version).
 * With `--baseline`, it also compares each decision (renamed, reported, nothing) with another
 * command and lists the differences that no rule of ADR-015 names.
 *
 * Usage: node --import ./test/support/register-typescript-imports.mjs
 *   test/support/shell-fuzz-cli.ts [--count 300] [--seed 1] [--make <GNU make>]
 *   [--bin <command>] [--baseline <command>]
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const KINDS: readonly FuzzKind[] = ["script", "recipe", "eval", "nested"];
const CLI_TIMEOUT_MS = 60_000;

interface LoggedFile {
  readonly path: string;
  readonly changes: readonly unknown[];
  readonly manualSteps: readonly { readonly word?: string; readonly path?: string }[];
}

/** What a built command does with the file of a case: a dry run in a folder of its own. */
function commandResult(command: string, fuzz: FuzzCase): ToolResult {
  const folder = mkdtempSync(join(tmpdir(), "shell-fuzz-cli-"));
  try {
    writeFileSync(join(folder, "package.json"), MANIFEST);
    writeFileSync(join(folder, fuzz.path), fuzz.text);
    spawnSync("git", ["init", "-q", "."], { cwd: folder });
    spawnSync("git", ["add", "-A"], { cwd: folder });
    const log = join(folder, "log.jsonl");
    spawnSync(command, ["--log", log], { cwd: folder, timeout: CLI_TIMEOUT_MS });
    if (!existsSync(log)) {
      return { isRenamed: false, words: [], stepCount: 0, isFailed: true };
    }
    const files = readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line.includes('"file_migrated"'))
      .map((line) => JSON.parse(line) as LoggedFile);
    const file = files.find(({ path }) => path === fuzz.path);
    const steps = file?.manualSteps ?? [];
    const words = steps.flatMap((step) => step.word ?? step.path ?? []);
    return { isRenamed: (file?.changes.length ?? 0) > 0, words, stepCount: steps.length };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const decision = ({ isRenamed, stepCount, isFailed }: ToolResult): string =>
  isFailed === true ? "failed" : isRenamed ? "renamed" : stepCount > 0 ? "reported" : "nothing";

/**
 * The rules of ADR-015 that change a decision on purpose, each by the text it applies to: a
 * difference that one of them names is intended.
 */
const INTENDED: readonly (readonly [string, RegExp])[] = [
  ["an expansion glued to a name is part of its word", /[\w)}`.-](?:\$\$*[({]|`)|[)}`][\w.-]/],
  ["a quoted word is named as written", /["'][^\n]*openapi-/],
  ["recipe lines are read one by one", /\techo don't/],
];

const intendedRule = (text: string): string =>
  INTENDED.find(([, pattern]) => pattern.test(text))?.[0] ?? "UNEXPLAINED";

const { values } = parseArgs({
  options: {
    count: { type: "string", default: "300" },
    seed: { type: "string", default: "1" },
    make: { type: "string" },
    bin: { type: "string" },
    baseline: { type: "string" },
  },
});
const broken: string[] = [];
const differences = new Map<string, number>();
let unreadCount = 0;
for (const [index, kind] of KINDS.entries()) {
  const cases = fuzzCases(kind, Number(values.seed) + index, Number(values.count));
  for (const fuzz of kind !== "script" && values.make === undefined ? [] : cases) {
    const tool =
      values.bin === undefined ? await toolResult(fuzz) : commandResult(values.bin, fuzz);
    const programs = oraclePrograms(fuzz, values.make);
    if (programs === undefined) {
      unreadCount++;
      continue;
    }
    broken.push(...brokenProperties(fuzz, programs, tool).map((p) => `${p}\n${fuzz.text}`));
    if (values.baseline !== undefined) {
      const before = decision(commandResult(values.baseline, fuzz));
      if (before !== decision(tool)) {
        const key = `${before} -> ${decision(tool)}: ${intendedRule(fuzz.text)}`;
        differences.set(key, (differences.get(key) ?? 0) + 1);
        if (key.endsWith("UNEXPLAINED")) {
          broken.push(`unexplained difference ${key}\n${fuzz.text}`);
        }
      }
    }
  }
}
process.stdout.write(`${broken.join("\n---\n")}\n`);
process.stdout.write(`broken: ${broken.length}, not read by make: ${unreadCount}\n`);
process.stdout.write(`${JSON.stringify([...differences], null, 1)}\n`);
