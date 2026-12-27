import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * The names the package entry exports (`src/index.ts`, built to `dist/index.d.mts`) are its
 * public API: a name that joins them by accident (an internal type in a module that the entry
 * re-exports with `export type *`) becomes a promise to users. So the names are compared with a
 * committed list, which a change of the public API updates on purpose.
 */

const ENTRY = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
const LIST = new URL("./public-names.txt", import.meta.url);
/** Type-checking the whole package takes seconds, and much longer under coverage. */
const PROGRAM_TIMEOUT_MS = 120_000;

/** The names `src/index.ts` exports, types and values, sorted. */
function exportedNames(): string[] {
  const options: ts.CompilerOptions = { noEmit: true, skipLibCheck: true, strict: true };
  const program = ts.createProgram([ENTRY], options);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(ENTRY);
  const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  const names = module === undefined ? [] : checker.getExportsOfModule(module);
  return names.map((symbol) => symbol.getName()).sort();
}

/** The committed list: one name per line. */
function committedNames(): string[] {
  return readFileSync(LIST, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
}

describe("public names", () => {
  let names: string[] = [];

  beforeAll(() => {
    names = exportedNames();
  }, PROGRAM_TIMEOUT_MS);

  it("the package entry exports exactly the committed names", () => {
    expect(names).toEqual(committedNames());
  });

  it("the package entry keeps the base enum choice out of the public names", () => {
    expect(names.filter((name) => name.includes("Choice"))).toEqual([]);
  });
});
