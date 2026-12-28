import { describe, expect, it } from "vitest";
import {
  FLAG_RENAMES,
  GENERATOR_COMMAND,
  MIGRATED_GENERATOR_COMMAND,
} from "../../src/domain/package-names.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { migratedMakefile } from "../support/gnu-make.js";
import { type ArgvRunner, argvRunner, renamedArgument } from "../support/shell-argv.js";
import { TEXT_LINE_CASES, WORD_READING_CASES } from "../support/word-reading-cases.js";

/**
 * The reading of the words that reach the generator through a copy, a parameter form, a frame
 * or a call with appended words (docs/architecture/migrate-call-graph.md, "One reading of
 * words"), against bash 5: no run may give the new name with an old flag, or the old name with
 * a new flag, and a run that keeps an old flag keeps the name with a step.
 */

const DEPENDENCIES = { devDependencies: { [GENERATOR_COMMAND]: "^7" } };
const MANIFEST = `${JSON.stringify(DEPENDENCIES)}\n`;
const OLD_FLAGS: ReadonlySet<string> = new Set(FLAG_RENAMES.keys());
const NEW_FLAGS: ReadonlySet<string> = new Set(FLAG_RENAMES.values());
const CALLER_STEP = "caller-arguments";

/** Whether an argv gives one generator name with a flag of the other. */
function isMixed(argv: readonly string[]): boolean {
  const isNew = argv.includes(MIGRATED_GENERATOR_COMMAND);
  const isOld = argv.includes(GENERATOR_COMMAND);
  return (
    (isNew && argv.some((word) => OLD_FLAGS.has(word))) ||
    (isOld && argv.some((word) => NEW_FLAGS.has(word)))
  );
}

/** The argv a run gives in a folder of the files, as bash 5 runs it. */
function argvIn(files: Readonly<Record<string, string>>, run: string, environment = {}) {
  const runner: ArgvRunner | undefined = BASH5 === undefined ? undefined : argvRunner(BASH5, files);
  try {
    return runner?.run(run, { environment }) ?? [];
  } finally {
    runner?.close();
  }
}

describe("migrateProject and the words a body reads of its caller, against bash 5", () => {
  it.for(WORD_READING_CASES)("$name gives no mixed run", async (one, context) => {
    bash5For(context);
    const before = argvIn(one.files, one.run, one.environment);

    const migrated = await migratedMakefile({ "package.json": MANIFEST, ...one.files }, {});
    const files = Object.fromEntries(
      Object.keys(one.files).map((path) => [path, migrated.files[path] ?? ""]),
    );
    const after = argvIn(files, one.run, one.environment);

    const callers = migrated.allSteps.filter(({ kind }) => kind === CALLER_STEP);
    expect(before).toContain(GENERATOR_COMMAND);
    // A run from outside the project may mix only where a step says what its callers pass.
    expect(isMixed(after) && callers.length === 0).toBe(false);
    if (one.isRenamed === true) {
      expect(after).toEqual(before.map(renamedArgument));
    } else if (after.some((word) => OLD_FLAGS.has(word))) {
      expect(migrated.allSteps).not.toEqual([]);
    }
  });
});

describe("migrateProject and a line of a text no front-end models", () => {
  it.each(TEXT_LINE_CASES)("$name gives a caller step at the line", async (one) => {
    const files = { "package.json": MANIFEST, "gen.sh": 'npx openapi-typescript a.yaml "$@"\n' };

    const migrated = await migratedMakefile({ ...files, [one.path]: one.text }, {});

    const callers = migrated.allSteps.filter(({ kind }) => kind === CALLER_STEP);
    expect(callers).toContainEqual(expect.objectContaining({ location: `${one.path}:1` }));
  });
});
