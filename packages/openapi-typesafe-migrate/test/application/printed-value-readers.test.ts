import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * Round 28: an exported value whose only reader in another file prints it (`echo $G`) is read
 * by no program, so it is renamed; any other use, a printed text that a pipe or a file passes
 * on, or `printf -v`, still keeps it with a step at both ends.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;
const DOCKERFILE = "FROM node:22\nENV G=openapi-typescript\nRUN bash child.sh\n";

/** The migration of a project whose Dockerfile exports G to a script with this text. */
const migrated = (child: string) =>
  migratedMakefile({ "package.json": MANIFEST, Dockerfile: DOCKERFILE, "child.sh": child }, {});

describe("migrateProject and an exported value that a script only prints", () => {
  it.each([["echo $G\n"], ['printf "%s\\n" "$G"\n'], ['echo "$G" >> notes.md\n']])(
    "migrateProject renames the value that %j only prints",
    async (child) => {
      const result = await migrated(child);

      expect(result.files.Dockerfile).toContain("ENV G=openapi-typesafe");
      expect(result.allSteps).toEqual([]);
    },
  );

  it.each([
    ['npx "$G" a.yaml\n'],
    ["echo $G | sh\n"],
    ['echo "$G" > run.sh\n'],
    ['printf -v cmd "%s" "$G"\n$cmd a.yaml\n'],
    ["x=$(echo $G)\n$x a.yaml\n"],
  ])("migrateProject keeps the value that %j reads", async (child) => {
    const result = await migrated(child);

    expect(result.files.Dockerfile).toContain("ENV G=openapi-typescript");
    expect(result.allSteps.map(({ kind }) => kind)).toContain("value-reader");
  });
});
