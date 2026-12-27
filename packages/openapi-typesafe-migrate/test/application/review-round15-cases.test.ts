import { describe, expect, it } from "vitest";
import { officialActionWrites } from "../../src/domain/github-official-actions.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the fifteenth review of the simplification (ADR-048, seventeenth review): a
 * recursive call is a caller, a sourced file's program is read in a CI step and under a
 * conditional source, a make variable set on the command line has another reading, a caller
 * script gets the step at its own line, `&&` inside a value is a word, and a commit SHA does not
 * name an official action's code.
 */

const MANIFEST = '{"devDependencies":{"openapi-typescript":"^7"}}';

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

describe("migrateProject and the callers of round 15", () => {
  it("migrateProject gives a step for the -it of a function's recursive call", async () => {
    const text =
      'f() { if [ "$1" = x ]; then f -it; else npx openapi-typescript a.yaml "$@"; fi; }\nf x\n';

    const { steps } = await migrated({ "gen.sh": text });

    expect(steps).toContainEqual({ kind: "caller-arguments", location: "gen.sh:1" });
  });

  it("migrateProject gives the step of a sourced function at its caller's line", async () => {
    const files = {
      "gen.sh": ". ./lib.sh\nf -it\n",
      "lib.sh": 'f() { npx openapi-typescript a.yaml "$@"; }\n',
    };

    const { steps } = await migrated(files);

    expect(steps).toContainEqual({ kind: "caller-arguments", location: "gen.sh:2" });
  });
});

describe("migrateProject and the programs of sourced files in round 15", () => {
  const LIB = 'CMD="npx openapi-typescript"\n';

  it("migrateProject keeps the flags where a source under a condition may not run", async () => {
    const gen = 'CMD="npx other"\n[ -n "$X" ] && . ./lib.sh\n$CMD a.yaml -it\n';

    const { files, steps } = await migrated({ "lib.sh": LIB, "gen.sh": gen });

    expect(files["gen.sh"]).toBe(gen);
    expect(steps).toContainEqual({ kind: "variable-not-only-generator", location: "gen.sh:3" });
  });

  it("migrateProject renames the flags of a sourced program in a CI step", async () => {
    const workflow =
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n" +
      "          . ./lib.sh\n          $CMD a.yaml -it\n";

    const { files } = await migrated({ "lib.sh": LIB, ".github/workflows/a.yml": workflow });

    expect(files["lib.sh"]).toBe('CMD="npx openapi-typesafe"\n');
    expect(files[".github/workflows/a.yml"]).toContain("$CMD a.yaml --immutable");
  });

  // Review round 16: the shell splits the value into words, so `cd` runs with `&&`, `npx` and
  // the rest as its arguments, and the generator never runs: nothing to rename. The text still
  // names the package the migration removes, so it gets the one old-name step (round 21).
  it("migrateProject reads && inside a value as a word, not an operator", async () => {
    const gen = 'CMD="cd . && npx openapi-typescript"\n$CMD a.yaml -it\n';

    const { files, steps } = await migrated({ "gen.sh": gen });

    expect(files["gen.sh"]).toBe(gen);
    expect(steps).toEqual([{ kind: "old-name-left", location: "gen.sh:1" }]);
  });
});

describe("migrateProject and make in round 15", () => {
  it("migrateProject keeps the flags of a value that a CI step sets on make's command line", async () => {
    const makefile = "V0 = cd . && npx openapi-typescript\nV1 = $(V0)\ngen:\n\t$(V1) a.yaml -it\n";
    const workflow =
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n" +
      "      - run: make gen V0='npx other'\n";

    const { files, steps } = await migrated({
      Makefile: makefile,
      ".github/workflows/a.yml": workflow,
    });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
    expect(steps).toContainEqual({ kind: "variable-not-only-generator", location: "Makefile:4" });
  });
});

describe("officialActionWrites and refs", () => {
  const NO_INPUTS = new Map<string, string | undefined>();

  it("officialActionWrites reads an official action named by a tag", () => {
    expect(officialActionWrites("actions/setup-node@v4", NO_INPUTS)).toBeTypeOf("function");
  });

  it.each([
    ["a full commit SHA", "actions/setup-node@1d0ff469b7ec7b3cb9d8673fde0c81c44821de2a"],
    ["no ref", "actions/setup-node"],
  ])("officialActionWrites knows nothing of an action named by %s", (_, uses) => {
    expect(officialActionWrites(uses, NO_INPUTS)).toBeUndefined();
  });
});
