import { describe, expect, it } from "vitest";
import { justRecipes } from "../../src/domain/just-passing-recipes.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * Round 28: a caller's recipe arguments (`just lint "$target"`) reach the generator only through
 * a recipe that pastes them into the generator's command, or passes them on to just again.
 */

const MANIFEST = { devDependencies: { "openapi-typescript": "^7" } };
const manifest = (scripts: Record<string, string>) =>
  `${JSON.stringify({ ...MANIFEST, scripts }, undefined, 2)}\n`;

const GENERATOR = "npx openapi-typescript a.yaml";

describe("justRecipes", () => {
  it.each([
    ["a hole", `gen *flags:\n    ${GENERATOR} {{ flags }}\n`],
    ["an exported parameter", `gen $flags:\n    ${GENERATOR} $flags\n`],
    ["the positional arguments", `set positional-arguments\ngen *a:\n    ${GENERATOR} "$@"\n`],
    ["a continued line", `gen *flags:\n    ${GENERATOR} \\\n      {{flags}}\n`],
    ["another just call", "gen *flags:\n    just types {{flags}}\n"],
    ["a dependency", "gen *flags: (types flags)\n    echo done\n"],
    [
      "a copy",
      `set positional-arguments\ngen *a:\n    #!/bin/sh\n    f="$@"\n    ${GENERATOR} $f\n`,
    ],
  ])("justRecipes reads a recipe that passes its arguments by %s", (_name, text) => {
    expect([...justRecipes(text).passing]).toEqual(["gen"]);
  });

  it("justRecipes reads a recipe whose generator line pastes nothing as not passing", () => {
    const text = `lint what="all":\n    echo "$1"\n    ${GENERATOR} -o x.ts\n`;

    const recipes = justRecipes(text);

    expect([[...recipes.names], [...recipes.passing]]).toEqual([["lint"], []]);
  });
});

describe("migrateProject and the arguments of a just call", () => {
  it("migrateProject gives no step for a call of a recipe that pastes nothing", async () => {
    const justfile = `lint what="all":\n    ${GENERATOR} -o x.ts\n`;
    const files = { "package.json": manifest({ lint: 'just lint "$T"' }), justfile };

    const result = await migratedMakefile(files, {});

    expect(result.allSteps.filter(({ kind }) => kind === "caller-arguments")).toEqual([]);
  });

  it.each([
    ["a recipe that pastes its arguments", "gen *flags:\n    GEN {{flags}}\n"],
    ["a recipe that no justfile defines", "other:\n    GEN\n"],
  ])("migrateProject keeps the step for a call of %s", async (_name, written) => {
    const justfile = written.replace("GEN", GENERATOR);
    const files = { "package.json": manifest({ gen: 'just gen "$T"' }), justfile };

    const result = await migratedMakefile(files, {});

    expect(result.allSteps.map(({ kind }) => kind)).toContain("caller-arguments");
  });
});
