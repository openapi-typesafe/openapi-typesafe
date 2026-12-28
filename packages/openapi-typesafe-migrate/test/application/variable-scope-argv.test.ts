import { afterAll, describe, expect, it } from "vitest";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument, type ShellRun } from "../support/shell-argv.js";

/**
 * A set reaches a use when it runs on every path from the start of the use's own scope (a
 * function body, a subshell, a part of a pipe, a branch, a loop body, a second shell's script)
 * to the use, or reaches that scope's start the same way (review rounds 5 and 6 of the
 * simplification, shell-policy/variable-reach.ts). A second shell gets the value a name has
 * where it starts or none (bash passes a name the environment gave with the value it has now),
 * and a hole of its text has the outer shell's value. Bash 5 runs each script with a `npx` that
 * prints its argv,
 * in an environment and with parameters that give `$FLAGS` an old flag where the text does not
 * set it: where the tool renames, bash runs the renamed argv; where it blocks, bash gives the
 * generator the old flag.
 */

const OLD_FLAG = "-it";
/** A file that `mapfile` reads: its line is an old flag. */
const FILES = { "f.txt": `${OLD_FLAG}\n` };
const USE = "npx openapi-typescript a.yaml $FLAGS";
const OLD_ENVIRONMENT = { FLAGS: OLD_FLAG };
/** Uses written as parameter expansions of the name. */
const ALL_FLAGS = `\${FLAGS[@]}`;
const DEFAULT_FLAGS = `\${FLAGS:=--alphabetize}`;

interface ScriptCase {
  readonly name: string;
  readonly text: string;
  readonly run?: ShellRun;
  /**
   * Whether the blocking word holds the parameters (`FLAGS=$1`): it is open, so the script's
   * unseen callers also get the caller step (docs/architecture/migrate-call-graph.md).
   */
  readonly readsParameters?: boolean;
  /** The word that blocks the rename, as written; `$FLAGS` when none is given. */
  readonly blocker?: string;
}

/** Sets that reach their uses: the use's scope or one around it sets the name first. */
const KNOWN: readonly ScriptCase[] = [
  {
    name: "a local set in a function",
    text: 'gen() {\n  local flags="--alphabetize"\n  npx openapi-typescript a.yaml $flags -it\n}\ngen\n',
  },
  {
    name: "a plain set in a function",
    text: "gen() {\n  flags=--alphabetize\n  npx openapi-typescript a.yaml $flags -it\n}\ngen\n",
  },
  {
    name: "a set in a loop body",
    text: "for s in a b; do\n  FLAGS=--alphabetize\n  npx openapi-typescript $s.yaml $FLAGS -it\ndone\n",
  },
  {
    name: "a set in an if body",
    text: 'if [ -n "$CI" ]; then\n  FLAGS=--alphabetize\n  npx openapi-typescript a.yaml $FLAGS -it\nfi\n',
    run: { environment: { CI: "1" } },
  },
  {
    name: "a set in a subshell",
    text: "(\n  FLAGS=--alphabetize\n  npx openapi-typescript a.yaml $FLAGS -it\n)\n",
  },
  {
    name: "a set in a case arm",
    text: "case $1 in\n  x) FLAGS=--alphabetize; npx openapi-typescript a.yaml $FLAGS -it;;\nesac\n",
    run: { parameters: ["x"] },
  },
  {
    name: "a set in the script of sh -c",
    text: 'sh -c "FLAGS=--alphabetize; npx openapi-typescript a.yaml \\$FLAGS -it"\n',
  },
  {
    name: "a set in a group that a pipe feeds",
    text: "echo | { FLAGS=--alphabetize; npx openapi-typescript a.yaml $FLAGS -it; }\n",
  },
  {
    name: "a set in a run block of a workflow",
    text: "FLAGS=--alphabetize\nnpx openapi-typescript a.yaml $FLAGS -it\n",
  },
  {
    name: "a set between set -a and set +a",
    text: `set -a\nFLAGS=--alphabetize\nset +a\n${USE}\n`,
  },
  { name: "a set by declare", text: `declare FLAGS=--alphabetize\n${USE}\n` },
  {
    name: "a local set used in its function",
    text: `gen() { local FLAGS=--alphabetize; ${USE}; }\ngen\n`,
  },
  {
    name: "a local name with no value, which the call sees empty",
    text: `FLAGS=--alphabetize\ngen() { local FLAGS; ${USE}; }\ngen\n`,
  },
  { name: "a set then export -n", text: `export FLAGS=--alphabetize\nexport -n FLAGS\n${USE}\n` },
  { name: "a set by readonly", text: `readonly FLAGS=--alphabetize\n${USE}\n` },
  { name: "a set then unset", text: `FLAGS=--alphabetize\nunset FLAGS\n${USE}\n` },
  {
    name: "a set of a function that the call gives",
    text: `setup() { FLAGS=--alphabetize; }\nsetup\n${USE} -it\n`,
  },
  {
    name: "an exported set that sh -c gets",
    text: `export FLAGS=--alphabetize\nsh -c '${USE} -it'\n`,
  },
  {
    name: "a set that sh -c gets as it is or not at all",
    text: `FLAGS=--alphabetize\nsh -c '${USE} -it'\n`,
  },
  {
    name: "an exported old flag that unset empties before sh -c",
    text: `export FLAGS=-it\nunset FLAGS\nsh -c '${USE} -it'\n`,
  },
  {
    name: "an export that export -n ends before sh -c",
    text: `export FLAGS=--alphabetize\nexport -n FLAGS\nsh -c '${USE} -it'\n`,
  },
  {
    name: "a value that the command gives sh -c",
    text: `FLAGS=--alphabetize sh -c '${USE} -it'\n`,
  },
  {
    name: "a value that env gives sh -c",
    text: `env FLAGS=--alphabetize sh -c '${USE} -it'\n`,
  },
  {
    name: "a set in a quoted here-document that bash runs",
    text: `FLAGS=-it\nbash <<'EOF'\nFLAGS=--alphabetize\n${USE} -it\nEOF\n`,
  },
  {
    name: "a recursive function that sets no flags",
    text: `FLAGS=--alphabetize\ngen() { [ "$1" ] || return; ${USE} -it; shift; gen "$@"; }\ngen a b\n`,
  },
];

/** Uses that a set may not reach: the run gives the old flag, which the text does not show. */
const OPEN: readonly ScriptCase[] = [
  {
    name: "a set after &&",
    text: `[ -n "$CI" ] && FLAGS=--alphabetize\n${USE}\n`,
    run: { environment: OLD_ENVIRONMENT },
  },
  {
    name: "an append of an open value",
    text: `FLAGS=--alphabetize\nFLAGS+=" $EXTRA"\n${USE}\n`,
    run: { environment: { EXTRA: OLD_FLAG } },
  },
  {
    name: "an append of the parameters to an array",
    text: `FLAGS=--alphabetize\nFLAGS+=("$@")\nnpx openapi-typescript a.yaml ${ALL_FLAGS}\n`,
    run: { parameters: [OLD_FLAG] },
    readsParameters: true,
    blocker: ALL_FLAGS,
  },
  {
    name: "a default by :=",
    text: `: \${FLAGS:=--alphabetize}\n${USE}\n`,
    run: { environment: OLD_ENVIRONMENT },
  },
  {
    name: "a default by =",
    text: `: \${FLAGS=--alphabetize}\n${USE}\n`,
    run: { environment: OLD_ENVIRONMENT },
  },
  {
    name: "a default in the use",
    text: `npx openapi-typescript a.yaml ${DEFAULT_FLAGS}\n`,
    run: { environment: OLD_ENVIRONMENT },
    blocker: DEFAULT_FLAGS,
  },
  {
    name: "a set in one case arm",
    text: `FLAGS=--alphabetize\ncase $1 in x) FLAGS=$2;; esac\n${USE}\n`,
    run: { parameters: ["x", OLD_FLAG] },
    readsParameters: true,
  },
  { name: "a declare of the old flag", text: `declare FLAGS=-it\n${USE}\n` },
  {
    name: "an eval of open text after the set",
    text: `FLAGS=--alphabetize\neval "$SETUP"\n${USE}\n`,
    run: { environment: { SETUP: `FLAGS=${OLD_FLAG}` } },
  },
  {
    name: "a for loop over the parameters",
    text: `FLAGS=--alphabetize\nfor FLAGS in "$@"; do :; done\n${USE}\n`,
    run: { parameters: [OLD_FLAG] },
    readsParameters: true,
  },
  {
    name: "a call of a function that sets the name from $1",
    text: `setup() { FLAGS=$1; }\nFLAGS=--alphabetize\nsetup "$@"\n${USE}\n`,
    run: { parameters: [OLD_FLAG] },
    readsParameters: true,
  },
  {
    name: "a mapfile of a file",
    text: `FLAGS=--alphabetize\nmapfile -t FLAGS < f.txt\nnpx openapi-typescript a.yaml ${ALL_FLAGS}\n`,
    blocker: ALL_FLAGS,
  },
  {
    name: "a set after ||",
    text: `FLAGS=--alphabetize\n[ -z "$X" ] || FLAGS=$X\n${USE}\n`,
    run: { environment: { X: OLD_FLAG } },
  },
  {
    name: "a set before the generator only",
    text: "FLAGS=--alphabetize npx openapi-typescript a.yaml $FLAGS\n",
    run: { environment: OLD_ENVIRONMENT },
  },
  {
    name: "a printf -v of $1",
    text: `FLAGS=--alphabetize\nprintf -v FLAGS '%s' "$1"\n${USE}\n`,
    run: { parameters: [OLD_FLAG] },
    readsParameters: true,
  },
  {
    name: "a set in a while loop",
    text: `FLAGS=--alphabetize\nwhile [ $# -gt 0 ]; do FLAGS=$1; shift; done\n${USE}\n`,
    run: { parameters: [OLD_FLAG] },
    readsParameters: true,
  },
  {
    name: "a set in a loop after the use",
    text: `FLAGS=--alphabetize\nfor s in a b; do\n  ${USE}\n  FLAGS=$1\ndone\n`,
    run: { parameters: [OLD_FLAG] },
    readsParameters: true,
  },
  {
    name: "a set after the definition of the function that uses it",
    text: `FLAGS=--alphabetize\ngen() { ${USE}; }\nFLAGS=$1\ngen\n`,
    run: { parameters: [OLD_FLAG] },
  },
  {
    name: "an exported set that the environment of sh -c replaces",
    text: `export FLAGS=--alphabetize\nFLAGS=-it sh -c '${USE}'\n`,
  },
  {
    name: "a hole of an unquoted here-document that the outer shell fills",
    text: `FLAGS=-it\nbash <<EOF\nFLAGS=--alphabetize\n${USE}\nEOF\n`,
  },
  {
    name: "a hole of a double-quoted sh -c text that the outer shell fills",
    text: `FLAGS=-it\nsh -c "FLAGS=--alphabetize; ${USE}"\n`,
  },
  {
    name: "a recursive call after a set of the old flag",
    text: `FLAGS=--alphabetize\ngen() { [ "$1" ] || return; ${USE}; FLAGS=-it; shift; gen "$@"; }\ngen a b\n`,
  },
];

/**
 * Uses the tool cannot prove safe, though these runs give no old flag: eval's text and the
 * name that `getopts` sets are code and input the tool does not follow.
 */
const UNPROVEN: readonly ScriptCase[] = [
  { name: "an eval of a set", text: `eval FLAGS=--alphabetize\n${USE}\n` },
  {
    name: "a getopts of the name",
    text: `FLAGS=--alphabetize\nwhile getopts f: FLAGS; do :; done\n${USE}\n`,
  },
];

const UNSEEN_CALLERS_STEP = expect.objectContaining({
  kind: "caller-arguments",
  edge: "no-visible-caller",
});

const blockedStep = ({ blocker }: ScriptCase) =>
  expect.objectContaining({ kind: "old-name-in-command", blockedBy: blocker ?? "$FLAGS" });

describe("shell variables known in their own scope, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5, FILES);
  afterAll(() => runner?.close());

  it.for(KNOWN)("$name renames, and bash runs the renamed argv", (known, context) => {
    bash5For(context);
    const run = { ...known.run, environment: { ...OLD_ENVIRONMENT, ...known.run?.environment } };
    const before = runner?.run(known.text, run) ?? [];

    const migrated = migrateCommandLines(known.text, "gen.sh");

    expect(migrated.manualSteps).toEqual([]);
    expect(before).toContain("openapi-typescript");
    expect(runner?.run(migrated.text, run)).toEqual(before.map(renamedArgument));
  });

  it.for(OPEN)("$name gives the generator a flag the text does not show", (open, context) => {
    bash5For(context);

    expect(runner?.run(open.text, open.run)).toContain(OLD_FLAG);
  });

  // A group runs in the same shell on every path, so `FLAGS` copies `$1` exactly
  // (parameter-copies.ts): it is decided as `$1` is, renamed with the unseen callers' step.
  it("a set from $1 in a group is read as $1, with the step for its unseen callers", () => {
    const migrated = migrateCommandLines(`{ FLAGS=$1; }\n${USE}\n`, "gen.sh");

    expect(migrated.manualSteps).toEqual([UNSEEN_CALLERS_STEP]);
    expect(migrated.changes).toEqual([expect.objectContaining({ kind: "command-renamed" })]);
  });

  it.each([...OPEN, ...UNPROVEN])("$name blocks the rename with a step", (blocked) => {
    const migrated = migrateCommandLines(blocked.text, "gen.sh");

    expect(migrated.changes).toEqual([]);
    const callers = blocked.readsParameters === true ? [UNSEEN_CALLERS_STEP] : [];
    expect(migrated.manualSteps).toEqual([...callers, blockedStep(blocked)]);
  });
});
