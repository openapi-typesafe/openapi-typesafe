import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { BASH5 } from "./bash-oracle.js";
import { explainCheckedChange } from "./checked-changes.js";
import { MAKE } from "./gnu-make.js";
import { FUZZ_KINDS, type FuzzCase, fuzzCases } from "./shell-fuzz.js";
import { oraclePrograms, type ToolResult } from "./shell-fuzz-oracle.js";
import { checkedProperties, decisionOf as decision, toolResult } from "./shell-fuzz-tool.js";

/**
 * The long run of the differential fuzz (shell-fuzz.ts), for a local check: more cases than the
 * test, and the tool of this source or a built command (`--bin`, such as an earlier version).
 * With `--baseline`, it also compares each decision (renamed, reported, nothing) with another
 * command and names the rule of each difference (intended-differences.ts). With `--dump`,
 * it writes the decision of each case as JSON lines (the decision dumps of ADR-048, step 0).
 *
 * Usage: node --import ./test/support/register-typescript-imports.mjs
 *   test/support/shell-fuzz-cli.ts [--count 300] [--seed 1] [--bash <bash 5, else BASH5>]
 *   [--make <GNU make, else GNU_MAKE>] [--bin <command>] [--baseline <command>] [--dump <file>]
 *   [--kind <kind>]... (the kinds of shell-fuzz.ts FUZZ_KINDS to run; all by default)
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const CLI_TIMEOUT_MS = 60_000;
/** The start of the rule of a change that no rule explains (intended-differences.ts). */
const UNEXPLAINED = "UNEXPLAINED";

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
    mkdirSync(dirname(join(folder, fuzz.path)), { recursive: true });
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

/** Whether a command runs: `--help` exits with 0. */
const isRunnable = (command: string): boolean =>
  spawnSync(command, ["--help"], { timeout: CLI_TIMEOUT_MS }).status === 0;

const { values } = parseArgs({
  options: {
    count: { type: "string", default: "300" },
    seed: { type: "string", default: "1" },
    bash: { type: "string" },
    make: { type: "string" },
    bin: { type: "string" },
    baseline: { type: "string" },
    dump: { type: "string" },
    kind: { type: "string", multiple: true },
  },
});
// A kind keeps its seed (the seed plus its index) when others are left out, so runs of some
// kinds each, side by side or one after another, check the same cases as one run of all.
const kinds = new Set(values.kind ?? FUZZ_KINDS);
const bash = values.bash ?? BASH5;
const make = values.make ?? MAKE;
// A fuzz run without its oracles checks nothing; it must not end as a clean run.
if (bash === undefined || make === undefined) {
  process.stderr.write("shell-fuzz-cli needs bash 5 (BASH5 or --bash) and GNU make 4 (--make)\n");
  process.exit(1);
}
// A command that cannot start fails every case, and each difference against it would read as a
// change of the tool: the run stops before any case when a command cannot print its help.
for (const command of [values.bin, values.baseline]) {
  if (command !== undefined && !isRunnable(command)) {
    process.stderr.write(`shell-fuzz-cli: ${command} --help does not run\n`);
    process.exit(1);
  }
}
const oracle = { bash, make };
const broken: string[] = [];
const differences = new Map<string, number>();
const dump: string[] = [];
const unread = new Map<string, number>();
for (const [index, kind] of FUZZ_KINDS.entries()) {
  if (!kinds.has(kind)) {
    continue;
  }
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
    for (const problem of checkedProperties(fuzz, programs, tool)) {
      broken.push(`${kind}: ${problem}\n${fuzz.text}`);
    }
    if (values.baseline !== undefined) {
      const baseline = commandResult(values.baseline, fuzz);
      const [old, current] = [decision(baseline), decision(tool)];
      if (old !== current) {
        const change = {
          ...fuzz,
          old,
          new: current,
          oldWords: baseline.words,
          newWords: tool.words,
          projectText: fuzz.text,
          isOldRunEmpty: false,
        };
        const rule = await explainCheckedChange(change, { fuzz, oracle, tool });
        const key = `${old} -> ${current}: ${rule}`;
        differences.set(key, (differences.get(key) ?? 0) + 1);
        if (rule.startsWith(UNEXPLAINED)) {
          // Each unexplained change is shown in full, so it can be read without a rerun.
          process.stderr.write(`${kind}: ${key}\n${fuzz.text}\n---\n`);
        }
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
process.stdout.write(`differences: ${JSON.stringify([...differences], null, 1)}\n`);
