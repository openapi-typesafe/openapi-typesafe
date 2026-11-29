import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { intendedDecisionRule, knownOldReaderMiss } from "./intended-differences.js";
import { FUZZ_KINDS, type FuzzCase, fuzzCases } from "./shell-fuzz.js";
import { brokenProperties, oraclePrograms, type ToolResult } from "./shell-fuzz-oracle.js";
import { toolResult } from "./shell-fuzz-tool.js";

/**
 * The long run of the differential fuzz (shell-fuzz.ts), for a local check: more cases than the
 * test, and the tool of this source or a built command (`--bin`, such as an earlier version).
 * With `--baseline`, it also compares each decision (renamed, reported, nothing) with another
 * command and lists the differences that no rule names (intended-differences.ts). With `--dump`,
 * it writes the decision of each case as JSON lines (the decision dumps of ADR-048, step 0).
 *
 * Usage: node --import ./test/support/register-typescript-imports.mjs
 *   test/support/shell-fuzz-cli.ts [--count 300] [--seed 1] [--bash <bash 5>]
 *   [--make <GNU make>] [--bin <command>] [--baseline <command>] [--dump <file>]
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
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

const { values } = parseArgs({
  options: {
    count: { type: "string", default: "300" },
    seed: { type: "string", default: "1" },
    bash: { type: "string", default: "bash" },
    make: { type: "string" },
    bin: { type: "string" },
    baseline: { type: "string" },
    dump: { type: "string" },
  },
});
const oracle = { bash: values.bash, make: values.make };
const broken: string[] = [];
const known = new Map<string, number>();
const differences = new Map<string, number>();
const dump: string[] = [];
const unread = new Map<string, number>();
for (const [index, kind] of FUZZ_KINDS.entries()) {
  const cases = fuzzCases(kind, Number(values.seed) + index, Number(values.count));
  for (const [caseIndex, fuzz] of cases.entries()) {
    const tool =
      values.bin === undefined ? await toolResult(fuzz) : commandResult(values.bin, fuzz);
    dump.push(
      JSON.stringify({ kind, index: caseIndex, decision: decision(tool), words: tool.words }),
    );
    const programs = oraclePrograms(fuzz, oracle);
    if (programs === undefined) {
      unread.set(kind, (unread.get(kind) ?? 0) + 1);
      continue;
    }
    for (const problem of brokenProperties(fuzz, programs, tool)) {
      const miss = knownOldReaderMiss(fuzz, problem);
      if (miss === undefined) {
        broken.push(`${kind}: ${problem}\n${fuzz.text}`);
      } else {
        known.set(miss, (known.get(miss) ?? 0) + 1);
      }
    }
    if (values.baseline !== undefined) {
      const before = decision(commandResult(values.baseline, fuzz));
      if (before !== decision(tool)) {
        const key = `${before} -> ${decision(tool)}: ${intendedDecisionRule(fuzz.text)}`;
        differences.set(key, (differences.get(key) ?? 0) + 1);
      }
    }
  }
}
if (values.dump !== undefined) {
  writeFileSync(values.dump, `${dump.join("\n")}\n`);
}
process.stdout.write(`${broken.join("\n---\n")}\n`);
process.stdout.write(
  `broken: ${broken.length}, not read by make: ${JSON.stringify([...unread])}\n`,
);
process.stdout.write(`known misses of the old reader: ${JSON.stringify([...known], null, 1)}\n`);
process.stdout.write(`differences: ${JSON.stringify([...differences], null, 1)}\n`);
