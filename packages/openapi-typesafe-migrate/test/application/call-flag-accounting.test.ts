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
    const steps = await callerSteps({ Jenkinsfile: "sh 'pnpm gen -it'\n" });

    expect(steps).toEqual([{ kind: CALLER, location: "Jenkinsfile:1", flags: ["-it"] }]);
  });

  it("callFlagSteps gives the old flag of a word with a value, and no other word", async () => {
    const steps = await callerSteps({
      Jenkinsfile: "sh 'npm run gen -- --redoc=r.yaml --enum -o y.ts'\n",
    });

    expect(steps).toEqual([{ kind: CALLER, location: "Jenkinsfile:1", flags: ["--redoc"] }]);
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

  it("callFlagSteps gives no step for a script file that passes no positional word", async () => {
    const steps = await callerSteps({
      "gen.sh": "npx openapi-typescript a.yaml\n",
      Jenkinsfile: "sh 'bash gen.sh -it'\n",
    });

    expect(steps).toEqual([]);
  });

  it("callFlagSteps finds the rule of a renamed recipe line after another line", async () => {
    const makefile = "F = --enum\ngen:\n\techo start\n\tnpx openapi-typescript a.yaml $(F)\n";

    const steps = await callerSteps({ Makefile: makefile, Jenkinsfile: "sh 'make gen F=-it'\n" });

    expect(steps).toEqual([{ kind: CALLER, location: "Jenkinsfile:1", flags: ["-it"] }]);
  });

  it("callFlagSteps gives no step for a target whose renamed line reads no variable", async () => {
    const makefile = "gen:\n\tnpx openapi-typescript a.yaml --enum\n";

    const steps = await callerSteps({ Makefile: makefile, Jenkinsfile: "sh 'make gen F=-it'\n" });

    expect(steps).toEqual([]);
  });

  it("callFlagSteps reads no call in a file that never runs its text", async () => {
    const steps = await callerSteps({ "docs/guide.rst": "Run ``npm run gen -- -it``.\n" });

    expect(steps).toEqual([]);
  });
});
