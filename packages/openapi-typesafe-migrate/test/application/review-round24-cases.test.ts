import { describe, expect, it } from "vitest";
import { makeArguments, makeFor, migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the twenty-fourth review (ADR-048, twenty-sixth review): make's automatic
 * variables on every rule form GNU make reads, a variable a rule header names, just's command
 * line values, and the caller line a caller step names.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });
const CALLER = "caller-arguments";
const OLD_NAME = "old-name-in-command";
/** A run line of the stubs with the new name and an old flag: the case is broken. */
const MIXED_RE = /RUN npx \[openapi-typesafe\].*\[-it\]/;
/** A run line that still runs the old name. */
const OLD_RUN_RE = /\[openapi-typescript\]/;

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

const AUTOMATIC_CASES: readonly (readonly [string, string, string])[] = [
  ["$?", "gen: openapi-typescript\n\tnpx $? a.yaml -it\nopenapi-typescript:\n\t@true\n", "gen"],
  ["$|", "gen: | openapi-typescript\n\tnpx $| a.yaml -it\nopenapi-typescript:\n\t@true\n", "gen"],
  ["$(@D)", "openapi-typescript/x:\n\tnpx $(@D) a.yaml -it\n", "openapi-typescript/x"],
  [
    "$(<F)",
    "gen: bin/openapi-typescript\n\tnpx $(<F) a.yaml -it\nbin/openapi-typescript:\n\t@true\n",
    "gen",
  ],
  [
    "$(^F)",
    "gen: bin/openapi-typescript\n\tnpx $(^F) a.yaml -it\nbin/openapi-typescript:\n\t@true\n",
    "gen",
  ],
  [
    "split rules",
    "gen: openapi-typescript\ngen:\n\tnpx $^ a.yaml -it\nopenapi-typescript:\n\t@true\n",
    "gen",
  ],
  [
    "a continued header",
    "gen: \\\n  openapi-typescript\n\tnpx $< a.yaml -it\nopenapi-typescript:\n\t@true\n",
    "gen",
  ],
  ["`::`", "gen:: openapi-typescript\n\tnpx $< a.yaml -it\nopenapi-typescript:\n\t@true\n", "gen"],
  [
    "a static pattern rule",
    "T = run-openapi-typescript\n$(T): run-%:\n\tnpx $* a.yaml -it\ngen: $(T)\n",
    "gen",
  ],
  ["a recipe after `;`", "openapi-typescript: ; npx $@ a.yaml -it\n", "openapi-typescript"],
  ["$+", "gen: openapi-typescript\n\tnpx $+ a.yaml -it\nopenapi-typescript:\n\t@true\n", "gen"],
  [
    "a variable prerequisite",
    "N = openapi-typescript\ngen: $(N)\n\tnpx $< a.yaml -it\n$(N):\n\t@true\n",
    "gen",
  ],
  [
    "a second expansion",
    ".SECONDEXPANSION:\nN = openapi-typescript\ngen: $$(N)\n\tnpx $< a.yaml -it\nopenapi-typescript:\n\t@true\n",
    "gen",
  ],
];

describe("migrateProject and make's automatic variables in round 24", () => {
  // The class guard, against the GNU make oracle: whatever rule form gives an automatic variable
  // the old name, the migrated Makefile never runs the new name with an old flag, and where it
  // still runs the old name, the project has a step.
  it.for(AUTOMATIC_CASES)(
    "migrateProject keeps %s whole or gives a step",
    async ([, makefile, goal], context) => {
      const make = makeFor(context);
      const { files, steps } = await migrated({ Makefile: makefile });

      const output = makeArguments(make, { files, goal }).stdout;

      expect(output).not.toMatch(MIXED_RE);
      expect(!OLD_RUN_RE.test(output) || steps.length > 0).toBe(true);
    },
  );

  it("migrateProject gives a step at a variable that a rule header names", async () => {
    const makefile = "N = openapi-typescript\ngen: $(N)\n\tnpx $< a.yaml -it\n$(N):\n\t@true\n";

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toBe(makefile);
    expect(steps).toContainEqual({ kind: OLD_NAME, location: "Makefile:1" });
  });

  it("migrateProject still renames a variable set for a target", async () => {
    const makefile = "gen: P = openapi-typescript\ngen:\n\tnpx $(P) a.yaml -it\n";

    const { files } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toBe("gen: P = openapi-typesafe\ngen:\n\tnpx $(P) a.yaml --immutable\n");
  });
});

describe("migrateProject and just's command line values in round 24", () => {
  const JUSTFILE = 'f := "--immutable"\ngen:\n    npx openapi-typescript a.yaml {{f}}\n';

  // The class guard: each way just's command line sets a value names the call's old flags.
  it.each([
    "just f=-it gen",
    "just --set f -it gen",
    "just --set=f -it gen",
    "just -f justfile f=-it gen",
  ])("migrateProject gives a step at `%s`", async (script) => {
    const manifest = JSON.stringify({ ...JSON.parse(MANIFEST), scripts: { gen: script } });

    const { steps } = await migrated({ "package.json": manifest, justfile: JUSTFILE });

    expect(steps.filter(({ kind }) => kind === CALLER)).toHaveLength(1);
    expect(steps.find(({ kind }) => kind === CALLER)?.location).toMatch(/^package\.json:/);
  });

  it("migrateProject gives no step for a just call that sets new flags", async () => {
    const manifest = JSON.stringify({ ...JSON.parse(MANIFEST), scripts: { gen: "just f=-c gen" } });

    const { steps } = await migrated({ "package.json": manifest, justfile: JUSTFILE });

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([]);
  });
});

describe("migrateProject and the caller line of a caller step in round 24", () => {
  const PASSING = 'npx openapi-typescript a.yaml "$@"\n';

  it.each([
    [{ "package.json": "", "ci/cmds.txt": PASSING }, "bash ci/cmds.txt -it", "package.json"],
    [
      {
        ".github/workflows/a.yml":
          "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: bash ci/cmds.txt -it\n",
        "ci/cmds.txt": PASSING,
      },
      undefined,
      ".github/workflows/a.yml:6",
    ],
  ])(
    "migrateProject names the caller that runs a shell-run file (%#)",
    async (files, script, at) => {
      const manifest = JSON.stringify({
        ...JSON.parse(MANIFEST),
        scripts: script ? { gen: script } : {},
      });
      const project = { ...files, "package.json": manifest };

      const { steps } = await migrated(project);

      expect(steps.find(({ kind }) => kind === CALLER)?.location).toContain(at);
    },
  );

  // Regression guard: round 23 stopped at the first file of a chain of sourced functions that
  // pass on their words and told of callers it could not see.
  it.each([1, 3, 12])(
    "migrateProject names the caller line through %i sourced functions",
    async (depth) => {
      const files: Record<string, string> = { "gen.sh": ". ./s0.sh\nf0 -it\n" };
      for (let index = 0; index < depth; index += 1) {
        files[`s${index}.sh`] = `. ./s${index + 1}.sh\nf${index}() { f${index + 1} "$@"; }\n`;
      }
      files[`s${depth}.sh`] = `f${depth}() { npx openapi-typescript a.yaml "$@"; }\n`;

      const { steps } = await migrated(files);

      expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([
        { kind: CALLER, location: "gen.sh:2" },
      ]);
    },
  );

  it("migrateProject keeps the step of a forwarding function that nothing calls", async () => {
    const files = {
      "gen.sh": ". ./s0.sh\n",
      "s0.sh": '. ./s1.sh\nf0() { f1 "$@"; }\n',
      "s1.sh": 'f1() { npx openapi-typescript a.yaml "$@"; }\n',
    };

    const { steps } = await migrated(files);

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([
      { kind: CALLER, location: "s0.sh:2" },
    ]);
  });
});
