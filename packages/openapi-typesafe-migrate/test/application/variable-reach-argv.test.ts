import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  FLAG_RENAMES,
  GENERATOR_COMMAND,
  MIGRATED_GENERATOR_COMMAND,
} from "../../src/domain/package-names.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";

/**
 * A shell variable is known at a use only when every path from the start of the script to the
 * use sets it in the same shell, with no unknown code in between (review round 4 of the
 * simplification, shell-policy/variable-reach.ts). Bash 5 runs each script with a `npx` that
 * prints its argv: where the tool blocks, bash gives the generator an old flag that the text
 * before the use does not show; where it renames, bash runs the renamed argv.
 */

const FIELD = "\u001f";
const OLD_FLAG = "-it";

/** Runs scripts in a folder with a `npx` that prints its arguments. */
function argvRunner(bash: string) {
  const folder = mkdtempSync(join(tmpdir(), "variable-reach-argv-"));
  const stub = join(folder, "npx");
  writeFileSync(stub, `#!${bash}\nprintf '%s\\037' "$@"\n`);
  chmodSync(stub, 0o755);
  symlinkSync(bash, join(folder, "bash"));
  // A file that a script sources: it sets the flags in the shell of the script.
  writeFileSync(join(folder, "more.sh"), `FLAGS=${OLD_FLAG}\n`);
  const run = (text: string, environment: Readonly<Record<string, string>> = {}) => {
    const result = spawnSync(bash, ["-s"], {
      input: text,
      encoding: "utf8",
      cwd: folder,
      env: { PATH: folder, ...environment },
    });
    return result.stdout.split(FIELD).slice(0, -1);
  };
  return { run, close: () => rmSync(folder, { recursive: true, force: true }) };
}

const USE = `npx ${GENERATOR_COMMAND} a.yaml $FLAGS`;

/** Scripts whose `$FLAGS` the text does not know at the use, and the run that shows why. */
const UNKNOWN: readonly (readonly [string, string, Readonly<Record<string, string>>])[] = [
  ["a set in one branch only", `if [ -n "$CI" ]; then FLAGS=--alphabetize; fi\n${USE}\n`, {}],
  ["a set only after the use", `${USE}\nFLAGS=--alphabetize\n`, {}],
  ["a source between the set and the use", `FLAGS=--alphabetize\nsource ./more.sh\n${USE}\n`, {}],
  ["a read from a pipe", `shopt -s lastpipe\necho ${OLD_FLAG} | read FLAGS\n${USE}\n`, {}],
  ["a set in a subshell", `(FLAGS=--alphabetize)\n${USE}\n`, {}],
];

/** The environment that gives `$FLAGS` the old flag where the script does not set it. */
const OLD_ENVIRONMENT = { FLAGS: OLD_FLAG };

const renamed = (argument: string): string =>
  argument === GENERATOR_COMMAND
    ? MIGRATED_GENERATOR_COMMAND
    : (FLAG_RENAMES.get(argument) ?? argument);

describe("shell variables known at a use, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5);
  afterAll(() => runner?.close());

  it.for(UNKNOWN)("%s gives the generator a flag the text does not show", ([, text], context) => {
    bash5For(context);

    expect(runner?.run(text, OLD_ENVIRONMENT)).toContain(OLD_FLAG);
  });

  it.each(UNKNOWN)("%s blocks the rename with a step on the variable", (_, text) => {
    const migrated = migrateCommandLines(text, "gen.sh");

    expect(migrated.changes).toEqual([]);
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy: "$FLAGS" }),
    ]);
  });

  it.for([
    "FLAGS=--alphabetize\nnpx openapi-typescript a.yaml $FLAGS -it\n",
    "export FLAGS=--alphabetize\nnpx openapi-typescript a.yaml $FLAGS -it\n",
    "FLAGS=-x\nif true; then FLAGS=--alphabetize; fi\nnpx openapi-typescript a.yaml $FLAGS -it\n",
  ])("a set on every path before the use renames %j", (text, context) => {
    bash5For(context);
    const before = runner?.run(text, OLD_ENVIRONMENT) ?? [];

    const migrated = migrateCommandLines(text, "gen.sh");

    expect(migrated.manualSteps).toEqual([]);
    expect(runner?.run(migrated.text, OLD_ENVIRONMENT)).toEqual(before.map(renamed));
  });
});
