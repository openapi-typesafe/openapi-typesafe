import { afterAll, describe, expect, it } from "vitest";
import { PARSED_COMMAND_READER } from "../../src/domain/shell-policy/parsed-commands.js";
import { scriptFindings } from "../../src/domain/shell-policy/script-findings.js";
import { shellVariables } from "../../src/domain/shell-variables.js";
import { applyTextEdits } from "../../src/domain/text-edits.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument, type ShellRun } from "../support/shell-argv.js";

/**
 * A shell text whose file gives a variable a value (a workflow's `env`), as review round 6 of the
 * simplification found it: the file's value reaches a use only where no set of the text may
 * replace it first. A set after `&&`, a set later in a loop, a `read` or a `source` in between
 * may give the use another value, so the use is not known from the file. Bash 5 runs each text
 * with the file's value in its environment.
 */

const OLD_FLAG = "-it";
const FILE_VALUE = "--alphabetize";
const FILES = { "f.txt": `${OLD_FLAG}\n`, "f.sh": `FLAGS=${OLD_FLAG}\n` };
const USE = "npx openapi-typescript a.yaml $FLAGS";
const FILE_VARIABLES = shellVariables(
  [{ name: "FLAGS", value: FILE_VALUE }],
  PARSED_COMMAND_READER,
);

interface OutsideCase {
  readonly name: string;
  readonly text: string;
  readonly run?: ShellRun;
}

const KNOWN: readonly OutsideCase[] = [
  { name: "the file's value with no set in the text", text: `${USE} -it\n` },
  { name: "the file's value before a set after the use", text: `${USE} -it\nFLAGS=-it\n` },
  { name: "the file's value past a set in a subshell", text: `(FLAGS=-it)\n${USE} -it\n` },
  {
    name: "the file's value past a set in sh -c",
    text: `sh -c 'FLAGS=-it; echo "$FLAGS"' > /dev/null\n${USE} -it\n`,
  },
];

const OPEN: readonly OutsideCase[] = [
  {
    name: "a set after && over the file's value",
    text: `[ -n "$X" ] && FLAGS=-it\n${USE}\n`,
    run: { environment: { X: "1" } },
  },
  { name: "a set later in a loop", text: `for s in a b; do\n  ${USE}\n  FLAGS=-it\ndone\n` },
  { name: "a read of the name", text: `read -r FLAGS < f.txt\n${USE}\n` },
  { name: "a source of another file", text: `. ./f.sh\n${USE}\n` },
];

const migrated = (text: string) =>
  scriptFindings(text, () => "a.yml", { variables: FILE_VARIABLES });

describe("a file's value of a shell variable, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5, FILES);
  afterAll(() => runner?.close());
  const runOf = (text: string, run: ShellRun = {}) =>
    runner?.run(text, { ...run, environment: { FLAGS: FILE_VALUE, ...run.environment } });

  it.for(KNOWN)("$name renames, and bash runs the renamed argv", (known, context) => {
    bash5For(context);
    const before = runOf(known.text) ?? [];

    const found = migrated(known.text);

    expect(found.manualSteps).toEqual([]);
    expect(runOf(applyTextEdits(known.text, found.edits))).toEqual(before.map(renamedArgument));
  });

  it.for(OPEN)("$name gives the generator a flag the file does not show", (open, context) => {
    bash5For(context);

    expect(runOf(open.text, open.run)).toContain(OLD_FLAG);
  });

  it.each(OPEN)("$name blocks the rename with a step", (open) => {
    const found = migrated(open.text);

    expect(found.changes).toEqual([]);
    expect(found.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy: "$FLAGS" }),
    ]);
  });
});
