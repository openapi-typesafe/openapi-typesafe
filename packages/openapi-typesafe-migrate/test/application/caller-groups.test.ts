import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * A body and its callers are one group (ADR-048, "Groups of linked renames"): a caller known to
 * pass an old flag that the tool does not rename where it is written keeps the body's old name,
 * with a step at both ends; a caller the tool cannot see past keeps the rename and gets a step.
 */

const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";
const DEPENDENCIES = { devDependencies: { [OLD_NAME]: "^7" } };

/** A package.json with the old generator and these scripts. */
const manifest = (scripts: Readonly<Record<string, string>> = {}): string =>
  JSON.stringify({ ...DEPENDENCIES, scripts });

/** The body file's text after the migration, and the steps at both ends of the group. */
async function groupOf(files: Readonly<Record<string, string>>, body: string) {
  const result = await migratedMakefile(files, {});
  const text = result.files[body] ?? files[body] ?? "";
  const kept = result.allSteps.flatMap((step) =>
    step.kind === "old-name-in-command" && step.calledWith !== undefined
      ? [{ location: step.location, caller: step.calledWith.location }]
      : [],
  );
  const callers = result.allSteps.flatMap((step) =>
    step.kind === "caller-arguments" && step.flags.length > 0
      ? [{ location: step.location, keptAt: step.keptAt }]
      : [],
  );
  return { text, kept, callers };
}

describe("migrateProject and the groups of a body and its callers", () => {
  it("migrateProject keeps a script that package.json runs with -it", async () => {
    const files = {
      "package.json": manifest({ gen: "bash gen.sh -it" }),
      "gen.sh": `npx ${OLD_NAME} a.yaml -o out.ts "$@"\n`,
    };

    const group = await groupOf(files, "gen.sh");

    expect(group.text).toContain(OLD_NAME);
    expect(group.kept).toEqual([{ location: "gen.sh:1", caller: "package.json:1" }]);
    expect(group.callers).toEqual([{ location: "package.json:1", keptAt: "gen.sh:1" }]);
  });

  it("migrateProject renames a script whose caller passes words the shell computes", async () => {
    const files = {
      "package.json": manifest({ gen: "bash gen.sh $X" }),
      "gen.sh": `npx ${OLD_NAME} a.yaml -o out.ts "$@"\n`,
    };

    const group = await groupOf(files, "gen.sh");

    expect(group.text).toContain(NEW_NAME);
    expect(group.kept).toEqual([]);
  });

  it("migrateProject keeps a value that two commands run when one's caller passes -it", async () => {
    const files = {
      "package.json": manifest({ gen: "bash gen.sh -it" }),
      "gen.sh": `GEN=${OLD_NAME}\nnpx $GEN b.yaml --alphabetize\nnpx $GEN a.yaml "$@"\n`,
    };

    const group = await groupOf(files, "gen.sh");

    expect(group.text).toBe(files["gen.sh"]);
    expect(group.callers).toEqual([{ location: "package.json:1", keptAt: "gen.sh:3" }]);
  });

  it("migrateProject keeps an alias whose use passes -it", async () => {
    const files = {
      "package.json": manifest({ gen: "bash gen.sh" }),
      "gen.sh": `shopt -s expand_aliases\nalias g='npx ${OLD_NAME} a.yaml'\ng -it\n`,
    };

    const group = await groupOf(files, "gen.sh");

    expect(group.text).toBe(files["gen.sh"]);
    expect(group.kept).toEqual([{ location: "gen.sh:2", caller: "gen.sh:3" }]);
  });

  it("migrateProject keeps a package script that a Makefile runs with -- -it", async () => {
    const files = {
      "package.json": manifest({ gen: `${OLD_NAME} a.yaml -o out.ts` }),
      Makefile: "gen:\n\tnpm run gen -- -it\n",
    };

    const group = await groupOf(files, "package.json");

    expect(group.text).toContain(`"gen":"${OLD_NAME} a.yaml -o out.ts"`);
    expect(group.kept).toEqual([{ location: "scripts.gen", caller: "Makefile:2" }]);
    expect(group.callers).toEqual([{ location: "Makefile:2", keptAt: "scripts.gen" }]);
  });

  it("migrateProject keeps an image entrypoint that a docker run passes -it", async () => {
    const files = {
      "package.json": manifest(),
      Dockerfile: `FROM node:22\nENTRYPOINT ["npx", "${OLD_NAME}"]\nCMD ["a.yaml", "-it"]\n`,
      Makefile: "gen:\n\tdocker build -t gen .\n\tdocker run gen a.yaml -it\n",
    };

    const group = await groupOf(files, "Dockerfile");

    expect(group.text).toBe(files.Dockerfile);
    expect(group.kept).toEqual([{ location: "Dockerfile:2", caller: "Makefile:3" }]);
    expect(group.callers).toEqual([{ location: "Makefile:3", keptAt: "Dockerfile:2" }]);
  });

  it("migrateProject keeps a justfile line whose value a just call sets to -it", async () => {
    const files = {
      "package.json": manifest({ gen: "just f=-it gen" }),
      justfile: `f := ""\ngen:\n    npx ${OLD_NAME} a.yaml {{f}}\n`,
    };

    const group = await groupOf(files, "justfile");

    expect(group.text).toBe(files.justfile);
    expect(group.kept).toEqual([{ location: "justfile:3", caller: "package.json:1" }]);
  });
});
