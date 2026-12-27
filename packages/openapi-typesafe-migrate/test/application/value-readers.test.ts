import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * A value that names the generator is renamed only together with every reader (ADR-048, stage
 * e): a reader that keeps old flags after it, or a program that gets it in its environment and
 * that the tool does not read, keeps the value, with a step at the value and one at the reader.
 */

const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";

/** A package.json with the old generator and these scripts. */
const manifest = (scripts: Readonly<Record<string, string>> = {}): string =>
  JSON.stringify({ devDependencies: { [OLD_NAME]: "^7" }, scripts });

/** The file after the migration, and where each end of a held value names the other. */
async function readersOf(files: Readonly<Record<string, string>>, path: string) {
  const result = await migratedMakefile(files, {});
  const values = result.allSteps.flatMap((step) =>
    step.kind === "old-name-in-command" && (step.readBy ?? step.calledWith) !== undefined
      ? [{ location: step.location, reader: step.readBy ?? step.calledWith?.location }]
      : [],
  );
  const readers = result.allSteps.flatMap((step) =>
    step.kind === "value-reader" || step.kind === "variable-not-only-generator"
      ? [{ location: step.location, keptAt: step.keptAt }]
      : [],
  );
  return { text: result.files[path] ?? files[path] ?? "", values, readers };
}

/** A run script and the child it runs, which reads the value. */
const withChild = (run: string) => ({
  "package.json": manifest({ gen: "bash ci/run.sh" }),
  "ci/run.sh": run,
  "ci/child.sh": `npx "$G" a.yaml -it\n`,
});

describe("migrateProject and the readers of a value", () => {
  it.each([
    ["export", `export G=${OLD_NAME}\nbash ci/child.sh\n`, 2],
    ["declare -x", `declare -x G=${OLD_NAME}\nbash ci/child.sh\n`, 2],
    ["set -a", `set -a\nG=${OLD_NAME}\nbash ci/child.sh\n`, 3],
    ["a set before the program", `G=${OLD_NAME} bash ci/child.sh\n`, 1],
  ])("migrateProject keeps a value that %s gives a child script", async (_, run, line) => {
    const { text, values, readers } = await readersOf(withChild(run), "ci/run.sh");

    expect(text).toBe(run);
    expect(values).toEqual([{ location: expect.any(String), reader: `ci/run.sh:${line}` }]);
    expect(readers).toEqual([{ location: `ci/run.sh:${line}`, keptAt: expect.any(String) }]);
  });

  it("migrateProject renames an exported value that only its own command runs", async () => {
    const run = `export G=${OLD_NAME}\nnpx "$G" a.yaml -it\n`;

    const { text } = await readersOf(withChild(run), "ci/run.sh");

    expect(text).toBe(`export G=${NEW_NAME}\nnpx "$G" a.yaml --immutable\n`);
  });

  it("migrateProject keeps a value written to GITHUB_ENV that a later step runs with -it", async () => {
    const workflow =
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n" +
      `      - run: echo "C=npx ${OLD_NAME}" >> "$GITHUB_ENV"\n      - run: $C a.yaml -it\n`;
    const files = { "package.json": manifest(), ".github/workflows/a.yml": workflow };

    const { text, values, readers } = await readersOf(files, ".github/workflows/a.yml");

    expect(text).toBe(workflow);
    expect(values).toEqual([
      { location: ".github/workflows/a.yml:6", reader: ".github/workflows/a.yml:7" },
    ]);
    expect(readers).toEqual([
      { location: ".github/workflows/a.yml:7", keptAt: ".github/workflows/a.yml:6" },
    ]);
  });

  it("migrateProject keeps a value that another value copies and a reader runs with -it", async () => {
    const workflow =
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n" +
      `      - run: echo "C=npx ${OLD_NAME} a.yaml" >> "$GITHUB_ENV"\n` +
      `      - run: echo "D=$C" >> "$GITHUB_ENV"\n      - run: $D -it\n`;
    const files = { "package.json": manifest(), ".github/workflows/a.yml": workflow };

    const { text } = await readersOf(files, ".github/workflows/a.yml");

    expect(text).toBe(workflow);
  });

  it("migrateProject renames a value written to GITHUB_ENV that no later program reads", async () => {
    const workflow =
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n" +
      `      - run: echo "LOG=${OLD_NAME} ran" >> "$GITHUB_ENV"\n`;
    const files = { "package.json": manifest(), ".github/workflows/a.yml": workflow };

    const { text } = await readersOf(files, ".github/workflows/a.yml");

    expect(text).toContain(`LOG=${NEW_NAME} ran`);
  });

  it("migrateProject keeps an exported make value that a recipe reads with -it", async () => {
    const makefile = `export N = ${OLD_NAME}\ngen:\n\tnpx $$N a.yaml -it\n`;
    const files = { "package.json": manifest(), Makefile: makefile };

    const { text, values, readers } = await readersOf(files, "Makefile");

    expect(text).toBe(makefile);
    expect(values).toEqual([{ location: "Makefile:1", reader: "Makefile:3" }]);
    expect(readers).toEqual([{ location: "Makefile:3", keptAt: "Makefile:1" }]);
  });

  it("migrateProject keeps an exported make value that a recipe's script gets", async () => {
    const makefile = `export N = npx ${OLD_NAME}\nall:\n\tbash gen.sh\n`;
    const files = { "package.json": manifest(), Makefile: makefile, "gen.sh": "$N a.yaml\n" };

    const { text, readers } = await readersOf(files, "Makefile");

    expect(text).toBe(makefile);
    expect(readers).toEqual([{ location: "Makefile:3", keptAt: "Makefile:1" }]);
  });

  it("migrateProject keeps an unused value of a .mk file that MAKEFILES names", async () => {
    const files = {
      "package.json": manifest({ gen: "MAKEFILES=vars.mk make gen" }),
      Makefile: "gen: $(N)\n\tnpx $< a.yaml -it\nopenapi-typescript:\n\t@true\n",
      "vars.mk": `N = ${OLD_NAME}\n`,
    };

    const { text } = await readersOf(files, "vars.mk");

    expect(text).toBe(files["vars.mk"]);
  });

  it("migrateProject renames an unused value of a Makefile that make runs by name", async () => {
    const files = { "package.json": manifest(), Makefile: `N = ${OLD_NAME}\nall:\n\techo hi\n` };

    const { text } = await readersOf(files, "Makefile");

    expect(text).toContain(`N = ${NEW_NAME}`);
  });
});
