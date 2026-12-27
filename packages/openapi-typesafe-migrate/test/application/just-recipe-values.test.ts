import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * Round 28: a value that a justfile recipe line sets for a program the tool does not read
 * (`export G=… && bash child.sh`, `G=… bash child.sh`) is decided as in a .sh file: kept, with a
 * step at the value and at the program.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;
const CHILD = 'npx "$G" a.yaml -it\n';

describe("migrateProject and a value a recipe line gives a program", () => {
  it.each([
    ["export G=openapi-typescript && bash child.sh"],
    ["export G=openapi-typescript; bash child.sh"],
    ["G=openapi-typescript bash child.sh"],
  ])("migrateProject keeps the value of %j with a step at both ends", async (line) => {
    const justfile = `gen:\n    ${line}\n`;
    const files = { "package.json": MANIFEST, justfile, "child.sh": CHILD };

    const result = await migratedMakefile(files, {});

    expect(result.files.justfile).toBe(justfile);
    expect(result.allSteps.map(({ kind }) => kind).sort()).toEqual([
      "old-name-in-command",
      "value-reader",
    ]);
  });

  it("migrateProject renames a value the recipe line runs itself", async () => {
    const justfile = "gen:\n    G=openapi-typescript; npx $G a.yaml -it\n";

    const result = await migratedMakefile({ "package.json": MANIFEST, justfile }, {});

    expect(result.files.justfile).toBe("gen:\n    G=openapi-typesafe; npx $G a.yaml --immutable\n");
  });
});
