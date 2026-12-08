import { afterAll, describe, expect, it } from "vitest";
import { scriptFindings } from "../../src/domain/shell-policy/script-findings.js";
import { type SourcedRead, SourcedScripts } from "../../src/domain/shell-policy/sourced-scripts.js";
import { applyTextEdits } from "../../src/domain/text-edits.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument, type ShellRun } from "../support/shell-argv.js";

/**
 * A script that sources a project file (`set -a; . ./.env`), as the seventh review round of the
 * simplification asked: the file runs in the script's shell, so the sets it leaves are sets at
 * the source. Bash 5 runs each script in a folder that holds the files.
 */

/** More files in a ring than a cycle was once read in rounds (ADR-048, sixteenth review). */
const RING_SIZE = 12;

/** A ring of files that each source the next behind a `return` guard; the last sets FLAGS. */
function guardRing(size: number): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: size }, (_, index) => {
      const last = index === size - 1 ? "FLAGS=--alphabetize\n" : "";
      const guard = `[ -n "$V${index}" ] && return\nV${index}=1\n`;
      return [`ring${index}.env`, `${guard}${last}. ./ring${(index + 1) % size}.env\n`];
    }),
  );
}

const FILES: Readonly<Record<string, string>> = {
  ...guardRing(RING_SIZE),
  "guard-self.env": '[ -n "$L" ] && return\nL=1\nFLAGS=--alphabetize\n. ./guard-self.env\n',
  ".env": "# The generator's flags.\nFLAGS=--alphabetize\n",
  "quoted.env": 'export FLAGS="--alphabetize"\n',
  "old.env": "FLAGS=-it\n",
  "outer.env": ". ./.env\n",
  "chain-1.env": "FLAGS=-it\n. ./chain-2.env\n",
  "chain-2.env": "OTHER=1\n. ./.env\n",
  "maybe.env": '[ -n "$X" ] && FLAGS=--alphabetize\n',
  "unset.env": "FLAGS=--alphabetize\nunset FLAGS\n",
  "function.env": "set_flags() { FLAGS=-it; }\nFLAGS=--alphabetize\n",
  "flag.txt": "-it\n",
  "read.env": "read -r FLAGS < flag.txt\n",
  "cycle.env": 'FLAGS=--alphabetize\n[ -n "$C" ] || { C=1; . ./cycle.env; }\n',
  "cycle-old.env": 'FLAGS=--alphabetize\n[ -n "$C" ] || { C=1; . ./cycle-old.env; FLAGS=-it; }\n',
  "returned.env": "FLAGS=--alphabetize\nreturn 0\nFLAGS=-it\n",
  "returned-old.env": 'FLAGS=--alphabetize\n[ -n "$R" ] || return 0\nFLAGS=-it\n',
  "subshell.env": "FLAGS=--alphabetize\n(FLAGS=-it)\n",
  "expand.env": `BASE=--alphabetize\nFLAGS=$\{BASE}\n`,
  "expand-old.env": 'BASE=-it\nFLAGS="$BASE"\n',
  "expand-open.env": `FLAGS=$\{BASE}\n`,
  "func-new.env": "set_flags() { FLAGS=--alphabetize; }\n",
  "func-other.env": "set_other() { OTHER=-it; }\n",
  "func-local.env": "set_flags() { local FLAGS=-it; }\n",
  "func-open.env": "set_flags() { FLAGS=$EXTRA; }\n",
  "func-read.env": "set_flags() { read -r FLAGS < flag.txt; }\n",
  "func-chain.env": ". ./func-open.env\nload() { set_flags; }\n",
  "func-maybe.env": 'set_flags() { [ -n "$X" ] && FLAGS=--alphabetize; }\n',
};
const USE = "npx openapi-typescript a.yaml $FLAGS";

/** A site that reads the files above, from the project folder. */
const siteOf = () => {
  const readOf = (path: string): SourcedRead => {
    const text = FILES[path];
    return text === undefined ? { kind: "missing" } : { kind: "read", text };
  };
  return { scripts: new SourcedScripts(readOf), folders: [""] };
};

const migrated = (text: string) => scriptFindings(text, () => "s.sh", { sourced: siteOf() });

interface SourceCase {
  readonly name: string;
  readonly text: string;
  readonly run?: ShellRun;
}

const KNOWN: readonly SourceCase[] = [
  {
    name: "a sourced function that sets a new flag over a known one",
    text: `FLAGS=--alphabetize\n. ./func-new.env\nset_flags\n${USE} -it\n`,
  },
  {
    name: "a sourced function that sets a new flag over an old one",
    text: `. ./old.env\n. ./func-new.env\nset_flags\n${USE} -it\n`,
  },
  {
    name: "a sourced function that sets another name",
    text: `. ./.env\n. ./func-other.env\nset_other\n${USE} -it\n`,
  },
  {
    name: "a sourced function that sets the name locally",
    text: `. ./.env\n. ./func-local.env\nset_flags\n${USE} -it\n`,
  },
  { name: "a .env under set -a", text: `set -a; . ./.env; set +a\n${USE} -it\n` },
  { name: "source of an exporting file", text: `source ./quoted.env\n${USE} -it\n` },
  { name: "a source over a set before it", text: `FLAGS=-it\n. ./.env\n${USE} -it\n` },
  { name: "a source of a source", text: `. ./outer.env\n${USE} -it\n` },
  { name: "a chain whose last set wins", text: `. ./chain-1.env\n${USE} -it\n` },
  { name: "a file that unsets the name", text: `FLAGS=-it\n. ./unset.env\n${USE} -it\n` },
  { name: "a set in the file's subshell", text: `. ./subshell.env\n${USE} -it\n` },
  {
    name: "a source in a branch over a known value",
    text: `FLAGS=--alphabetize\n[ -n "$X" ] && . ./.env\n${USE} -it\n`,
    run: { environment: { X: "1" } },
  },
  { name: "a source of the same file twice", text: `. ./.env\n. ./.env\n${USE} -it\n` },
  { name: "a source in a called function", text: `load() { . ./.env; }\nload\n${USE} -it\n` },
  { name: "a source in a second shell", text: `sh -c '. ./.env; ${USE} -it'\n` },
  { name: "a value that is a name the file sets", text: `. ./expand.env\n${USE} -it\n` },
  {
    name: "a source in a function called twice",
    text: `load() { . ./.env; }\nload\n${USE} -it\nload\n${USE} -it\n`,
  },
  { name: "a source cycle behind a guard", text: `. ./cycle.env\n${USE} -it\n` },
  { name: "a file that returns before an old flag", text: `. ./returned.env\n${USE} -it\n` },
  {
    name: "a source cycle behind a return guard",
    text: `FLAGS=--alphabetize\n. ./guard-self.env\n${USE} -it\n`,
  },
  {
    name: "a ring of sources behind return guards",
    text: `FLAGS=--alphabetize\n. ./ring0.env\n${USE} -it\n`,
  },
];

const OUTSIDE = { environment: { EXTRA: "-it" } };

const OPEN: readonly SourceCase[] = [
  {
    name: "a sourced function that sets the flag from outside",
    text: `. ./.env\n. ./func-open.env\nset_flags\n${USE}\n`,
    run: OUTSIDE,
  },
  {
    name: "a sourced function that sets the flag on one path only",
    text: `. ./old.env\n. ./func-maybe.env\nset_flags\n${USE}\n`,
  },
  {
    name: "a sourced function that reads the flag",
    text: `. ./.env\n. ./func-read.env\nset_flags\n${USE}\n`,
  },
  {
    name: "a sourced function called in a function",
    text: `. ./.env\n. ./func-open.env\nrun() { set_flags; }\nrun\n${USE}\n`,
    run: OUTSIDE,
  },
  {
    name: "a function of a sourced file that calls one it sources",
    text: `. ./.env\n. ./func-chain.env\nload\n${USE}\n`,
    run: OUTSIDE,
  },
  { name: "a file that sets an old flag", text: `. ./old.env\n${USE}\n` },
  { name: "a source cycle that sets an old flag", text: `. ./cycle-old.env\n${USE}\n` },
  {
    name: "a file that may return before an old flag",
    text: `. ./returned-old.env\n${USE}\n`,
    run: { environment: { R: "1" } },
  },
  { name: "a file that sets the flag maybe", text: `. ./maybe.env\n${USE}\n` },
  { name: "a file that reads the name", text: `. ./read.env\n${USE}\n` },
  { name: "a missing file", text: `. ./none.env\n${USE}\n` },
  { name: "a path bash looks for on PATH", text: `. old.env\n${USE}\n` },
  { name: "a path the run gives", text: `N=old\n. "./$N.env"\n${USE}\n` },
  { name: "a folder change before the source", text: `cd .\n. ./old.env\n${USE}\n` },
  { name: "a file that defines a function", text: `. ./function.env\nset_flags\n${USE}\n` },
  { name: "a source with arguments", text: `. ./old.env a\n${USE}\n` },
  { name: "a value that is a name set to an old flag", text: `. ./expand-old.env\n${USE}\n` },
  {
    name: "a value that is a name the file does not set",
    text: `. ./expand-open.env\n${USE}\n`,
    run: { environment: { BASE: "-it" } },
  },
];

describe("a script that sources a project file, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5, FILES);
  afterAll(() => runner?.close());
  const runOf = (text: string, run: ShellRun = {}) =>
    runner?.run(text, { ...run, environment: { FLAGS: "-it", ...run.environment } });

  it.for(KNOWN)("$name renames, and bash runs the renamed argv", (known, context) => {
    bash5For(context);
    const before = runOf(known.text, known.run) ?? [];

    const found = migrated(known.text);

    expect(found.manualSteps).toEqual([]);
    const after = runOf(applyTextEdits(known.text, found.edits), known.run);
    expect(after).toEqual(before.map(renamedArgument));
  });

  it.for(OPEN)("$name may give the generator an old flag", (open, context) => {
    bash5For(context);

    expect(runOf(open.text, open.run)).toContain("-it");
  });

  it.each(OPEN)("$name blocks the rename with a step", (open) => {
    const found = migrated(open.text);

    expect(found.changes).toEqual([]);
    expect(found.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy: "$FLAGS" }),
    ]);
  });

  it("a source in eval's text reads as the file's sets written there", () => {
    const sourced = migrated(`eval '. ./.env'\n${USE} -it\n`);
    const written = migrated(`eval 'FLAGS=--alphabetize'\n${USE} -it\n`);

    expect(sourced.changes).toEqual(written.changes);
    expect(sourced.manualSteps).toEqual(written.manualSteps);
  });

  it("without a site a source stays code the tool does not read", () => {
    const found = scriptFindings(`. ./.env\n${USE} -it\n`, () => "s.sh");

    expect(found.changes).toEqual([]);
  });
});
