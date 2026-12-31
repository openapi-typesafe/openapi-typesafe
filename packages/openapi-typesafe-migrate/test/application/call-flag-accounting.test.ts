import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The net of call-flag-accounting.ts (ADR-048, "Fail closed"): a text no reader models that
 * calls a renamed script, target or script file with an old flag gets a `caller-arguments`
 * step at the call, with the old flags it passes. The cases are the shapes of those calls: a
 * package manager that passes its words on, a flag with a value, a script file that passes its
 * positional words, a recipe line after another, and the calls that pass nothing to the
 * generator.
 */

const DEPENDENCIES = { devDependencies: { "openapi-typescript": "^7" } };
const manifest = (scripts: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ ...DEPENDENCIES, scripts }, null, 2)}\n`;
const GEN = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const CALLER = "caller-arguments";

/** The `caller-arguments` steps of every file after the migration, in full. */
async function callerSteps(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": GEN, ...files }, {});
  return result.allSteps.filter(({ kind }) => kind === CALLER);
}

describe("callFlagSteps through migrateProject", () => {
  it("callFlagSteps gives the old flag that pnpm passes to a renamed script", async () => {
    const steps = await callerSteps({ Procfile: "gen: pnpm gen -it\n" });

    expect(steps).toEqual([{ kind: CALLER, location: "Procfile:1", flags: ["-it"] }]);
  });

  it("callFlagSteps gives the old flag of a word with a value, and no other word", async () => {
    const steps = await callerSteps({
      Procfile: "gen: npm run gen -- --redoc=r.yaml --enum -o y.ts\n",
    });

    expect(steps).toEqual([{ kind: CALLER, location: "Procfile:1", flags: ["--redoc"] }]);
  });

  // The callers of a script file are read before this net: the name is kept with the flags.
  it("migrateProject keeps the name of a script file a Tiltfile runs with -it", async () => {
    const steps = await callerSteps({
      "gen.sh": 'npx openapi-typescript a.yaml "$@"\n',
      Tiltfile: "local('bash gen.sh -it')\n",
    });

    expect(steps).toEqual([
      {
        kind: CALLER,
        location: "Tiltfile:1",
        flags: ["-it"],
        edge: undefined,
        keptAt: "gen.sh:1",
      },
    ]);
  });

  it.each([
    ["mise.toml", "[tasks.gen]\nrun", "mise run gen -it"],
    ["mise.toml", "[tasks.gen]\nrun", "mise r gen -- -it"],
    ["mise.toml", "[tasks.gen]\nrun", "mise gen -it"],
    ["pyproject.toml", "[tool.poe.tasks]\ngen", "uv run poe gen -it"],
    ["pixi.toml", "[tasks]\ngen", "pixi run gen -it"],
  ])(
    "callFlagSteps gives the old flag that a call of a task in %s passes: %s, %s",
    async (path, key, call) => {
      const steps = await callerSteps({
        [path]: `${key} = "npx openapi-typescript a.yaml"\n`,
        "ci.sh": `${call}\n`,
      });

      expect(steps).toEqual([{ kind: CALLER, location: "ci.sh:1", flags: ["-it"] }]);
    },
  );

  it.each(["depends = ['types -it']", "run = [{ task = 'types', args = ['-it'] }]"])(
    "callFlagSteps gives the old flag that a task passes to another: %s",
    async (line) => {
      const steps = await callerSteps({
        "mise.toml": `[tasks.types]\nrun = "npx openapi-typescript a.yaml"\n[tasks.all]\n${line}\n`,
      });

      expect(steps).toEqual([{ kind: CALLER, location: "mise.toml:4", flags: ["-it"] }]);
    },
  );

  it.each(["mise run gen", "mise run other -it", "npm run other -- -it"])(
    "callFlagSteps gives no step for a call that passes a task no old flag: %s",
    async (call) => {
      const steps = await callerSteps({
        "mise.toml": '[tasks.gen]\nrun = "npx openapi-typescript a.yaml"\n',
        "ci.sh": `${call}\n`,
      });

      expect(steps).toEqual([]);
    },
  );

  it("callFlagSteps gives one step for a list that starts on another line than its call", async () => {
    const steps = await callerSteps({ "run.ts": 'start(root,\n  ["pnpm", "gen", "-it"]);\n' });

    expect(steps).toEqual([{ kind: CALLER, location: "run.ts:2", flags: ["-it"] }]);
  });

  it("callFlagSteps finds a call after a bracket that nothing closes", async () => {
    const text = `x=(a\n${"echo\n".repeat(60)}pnpm gen -it\n`;

    const steps = await callerSteps({ Procfile: text });

    expect(steps).toEqual([{ kind: CALLER, location: "Procfile:62", flags: ["-it"] }]);
  });

  it("callFlagSteps gives no step for a script file that passes no positional word", async () => {
    const steps = await callerSteps({
      "gen.sh": "npx openapi-typescript a.yaml\n",
      Jenkinsfile: "sh 'bash gen.sh -it'\n",
    });

    expect(steps).toEqual([]);
  });

  it("callFlagSteps finds the rule of a renamed recipe line after another line", async () => {
    const makefile = "F = --enum\ngen:\n\techo start\n\tnpx openapi-typescript a.yaml $(F)\n";

    const steps = await callerSteps({ Makefile: makefile, Procfile: "gen: make gen F=-it\n" });

    expect(steps).toEqual([{ kind: CALLER, location: "Procfile:1", flags: ["-it"] }]);
  });

  it("callFlagSteps finds each old flag of a quoted value that a sub-make reads", async () => {
    const steps = await callerSteps({
      Makefile: "gen:\n\t$(MAKE) -C sub gen\n",
      "sub/Makefile": "F = --enum\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n",
      Procfile: "gen: make F='--enum -it' O='-t' gen\n",
    });

    expect(steps).toEqual([{ kind: CALLER, location: "Procfile:1", flags: ["-it"] }]);
  });

  it("callFlagSteps gives no step for a target whose renamed line reads no variable", async () => {
    const makefile = "gen:\n\tnpx openapi-typescript a.yaml --enum\n";

    const steps = await callerSteps({ Makefile: makefile, Procfile: "gen: make gen F=-it\n" });

    expect(steps).toEqual([]);
  });

  it("callFlagSteps reads no call in a file that never runs its text", async () => {
    const steps = await callerSteps({ "a.test.ts.snap": "npm run gen -- -it\n" });

    expect(steps).toEqual([]);
  });

  it("callFlagSteps reads the code of a document, and none of its prose", async () => {
    const text = "Run ``npm run gen -- -it``.\nOr npm run gen -- -ap as you like.\n";

    const steps = await callerSteps({ "docs/guide.rst": text });

    expect(steps).toEqual([{ kind: CALLER, location: "docs/guide.rst:1", flags: ["-it"] }]);
  });
});
