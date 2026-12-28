import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The runs of a script that passes its words to the generator, in a manifest the tool cannot
 * read as JSON: its words are read as written, and since the manifest's other runs of it
 * (`bin`, a runner's appended words) are not known, a run with no old flag still gets a step.
 */

const DEPENDENCIES = { devDependencies: { "openapi-typescript": "^7" } };
const MANIFEST = `${JSON.stringify(DEPENDENCIES, null, 2)}\n`;
const GEN = 'npx openapi-typescript a.yaml "$@"\n';
const CALLER = "caller-arguments";

async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  return { files: result.files, steps: result.allSteps };
}

describe("migrateProject and the runs of a script in a manifest it cannot read", () => {
  it("migrateProject keeps the name a broken manifest's script runs with -it", async () => {
    const { files, steps } = await migrated({
      "web/package.json": '{ "scripts": { "g": "sh ../gen.sh -it" }\n',
      "gen.sh": GEN,
    });

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([
      {
        kind: CALLER,
        location: "web/package.json:1",
        flags: ["-it"],
        edge: "unread-site",
        keptAt: "gen.sh:1",
      },
    ]);
    expect(files["gen.sh"]).toBe(GEN);
  });

  it("migrateProject gives a step at a broken manifest's script that runs with no old flag", async () => {
    const { files, steps } = await migrated({
      "web/package.json": '{ "scripts": { "g": "sh ../gen.sh" }\n',
      "gen.sh": GEN,
    });

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([
      { kind: CALLER, location: "web/package.json:1", flags: [], edge: "unread-site" },
    ]);
    expect(files["gen.sh"]).toBe('npx openapi-typesafe a.yaml "$@"\n');
  });
});
