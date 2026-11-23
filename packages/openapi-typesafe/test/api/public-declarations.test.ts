import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The declarations the package publishes (`dist/index.d.mts`, built from `src/index.ts`) are the
 * shape of its public API: a field that joins a public type by accident (an internal note on an
 * IR node) becomes a promise to users, as a new name does (`public-names.test.ts`). So the built
 * declarations, without comments and in one print format, are compared with a committed copy,
 * which a change of the public API updates on purpose (`vitest -u`). The suite runs after the
 * build, as the CommonJS test does.
 */

const DECLARATIONS = fileURLToPath(new URL("../../dist/index.d.mts", import.meta.url));
const SNAPSHOT = "./public-declarations.snapshot.txt";

/** The declarations without comments, printed one way, so only their shape is compared. */
function normalized(text: string): string {
  const source = ts.createSourceFile("index.d.mts", text, ts.ScriptTarget.Latest, false);
  const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
  return printer.printFile(source);
}

describe("public declarations", () => {
  it("the built declarations keep the committed public types", async () => {
    expect(existsSync(DECLARATIONS), "build the package first: pnpm build").toBe(true);

    const text = normalized(readFileSync(DECLARATIONS, "utf8"));

    await expect(text).toMatchFileSnapshot(SNAPSHOT);
  });

  it("the built declarations keep the base enum choice off the public IR nodes", () => {
    const text = readFileSync(DECLARATIONS, "utf8");

    expect(text.includes("baseEnumChoice")).toBe(false);
  });
});
