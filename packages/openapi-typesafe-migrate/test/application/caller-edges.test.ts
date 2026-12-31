import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The callers of a body that gets its caller's words, as stage (c) of ADR-048 reads them: a
 * closed set of sites, or an open one with the edge the tool cannot see past. An open edge keeps
 * the rename and names the edge in a step; a closed set with no old flag gives none.
 */

const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";
const DEPENDENCIES = { devDependencies: { [OLD_NAME]: "^7" } };
const PASSES_ON = `npx ${OLD_NAME} a.yaml "$@"\n`;

/** A package.json with the old generator and these scripts. */
const manifest = (scripts: Readonly<Record<string, string>> = {}): string =>
  JSON.stringify({ ...DEPENDENCIES, scripts });

/** Whether a file was renamed, and the caller steps with their edges. */
async function outcomeOf(files: Readonly<Record<string, string>>, renamed: string) {
  const result = await migratedMakefile(files, {});
  const steps = result.allSteps.flatMap((step) =>
    step.kind === "caller-arguments" ? [{ location: step.location, edge: step.edge }] : [],
  );
  return { isRenamed: result.files[renamed]?.includes(NEW_NAME) === true, steps };
}

describe("migrateProject and the callers of a body", () => {
  it("migrateProject renames bz-sh-binary and names the Bazel rule as an unread site", async () => {
    const files = {
      "package.json": manifest(),
      "BUILD.bazel":
        'sh_binary(\n    name = "gen",\n    srcs = ["gen.sh"],\n    args = ["-it"],\n)\n',
      "gen.sh": PASSES_ON,
    };

    const { isRenamed, steps } = await outcomeOf(files, "gen.sh");

    expect(isRenamed).toBe(true);
    expect(steps).toEqual([{ location: "BUILD.bazel:3", edge: "unread-site" }]);
  });

  it("migrateProject renames s-entrypoint and gives the image with no run a step", async () => {
    const files = {
      "package.json": manifest(),
      Dockerfile: `FROM node:22\nENTRYPOINT ["npx", "${OLD_NAME}"]\n`,
    };

    const { isRenamed, steps } = await outcomeOf(files, "Dockerfile");

    expect(isRenamed).toBe(true);
    expect(steps).toEqual([{ location: "Dockerfile:2", edge: "no-visible-caller" }]);
  });

  it("migrateProject gives no step to an image whose CMD gives the run its words", async () => {
    const files = {
      "package.json": manifest(),
      Dockerfile: `FROM node:22\nENTRYPOINT ["npx", "${OLD_NAME}"]\nCMD ["a.yaml"]\n`,
    };

    const { steps } = await outcomeOf(files, "Dockerfile");

    expect(steps).toEqual([]);
  });

  it("migrateProject reads a package script with no visible run as closed and empty", async () => {
    const files = { "package.json": manifest({ b: "bash ci/gen.sh" }), "ci/gen.sh": PASSES_ON };

    const { isRenamed, steps } = await outcomeOf(files, "ci/gen.sh");

    expect(isRenamed).toBe(true);
    expect(steps).toEqual([]);
  });

  it("migrateProject names the old flag of a visible run of that package script", async () => {
    const files = {
      "package.json": manifest({ b: "bash ci/gen.sh" }),
      "ci/gen.sh": PASSES_ON,
      Makefile: "gen:\n\tnpm run b -- -it\n",
    };

    const { steps } = await outcomeOf(files, "ci/gen.sh");

    expect(steps).toEqual([{ location: "Makefile:2", edge: undefined }]);
  });

  // The lexer reads the quoted word, which the unquoted `$@` splits: -it reaches the generator,
  // so the step names the flag where it is written (r17 uq-at-script, call graph stage 1).
  it.each([
    ["package.json", manifest({ a: "sh gen.sh '-it --alphabetize'" }), "package.json:1"],
    ["Makefile", "gen:\n\tsh gen.sh '-it --alphabetize'\n", "Makefile:2"],
  ])(
    "migrateProject gives a step at a %s site whose quoted words split",
    async (path, text, at) => {
      const files = {
        "package.json": manifest(),
        "gen.sh": `npx ${OLD_NAME} a.yaml $@\n`,
        [path]: text,
      };

      const { steps } = await outcomeOf(files, "gen.sh");

      expect(steps).toEqual([{ location: at, edge: undefined }]);
    },
  );

  // The package's users run a `bin` with any words, as `npx gen -it` does (caller c-bin-npx).
  it("migrateProject gives a step at a manifest whose bin is the script", async () => {
    const bin = { ...DEPENDENCIES, bin: { gen: "./gen.sh" }, scripts: { ci: "npx gen -it" } };
    const files = { "package.json": JSON.stringify(bin), "gen.sh": PASSES_ON };

    const { steps } = await outcomeOf(files, "gen.sh");

    expect(steps).toEqual([
      { location: "package.json:1", edge: "no-visible-caller" },
      // The script beside it passes the flag, which the step above does not name.
      { location: "package.json:1", edge: undefined },
    ]);
  });

  it("migrateProject reads a data list of a manifest as no caller", async () => {
    const files = {
      "package.json": JSON.stringify({ ...DEPENDENCIES, files: ["ci/gen.sh"] }),
      "ci/gen.sh": PASSES_ON,
      Makefile: "gen:\n\tbash ci/gen.sh a\n",
    };

    const { steps } = await outcomeOf(files, "ci/gen.sh");

    expect(steps).toEqual([]);
  });
});
