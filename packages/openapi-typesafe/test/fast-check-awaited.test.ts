import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TEST_DIRECTORY = import.meta.dirname;
const TYPESCRIPT_FILE = /\.tsx?$/;
const IMPORTS_FAST_CHECK = /^import .* from "fast-check";$/m;

/**
 * Since fast-check 5 these calls return a promise. Without `await` a test ends before its property
 * runs, so it passes whatever the property finds, and neither tsc nor Biome reports it.
 */
const CALL_WITHOUT_AWAIT = /(?<!\bawait )\bfc\.(?:assert|check|sample|statistics)\(/;

function linesWithoutAwait(source: string): number[] {
  return source.split("\n").flatMap((line, index) => (CALL_WITHOUT_AWAIT.test(line) ? [index + 1] : []));
}

describe("fast-check calls", () => {
  it("linesWithoutAwait finds only the calls whose promise is dropped", () => {
    const source = ["await fc.assert(", "fc.assert(", "const samples = fc.sample(", "fc.property("].join("\n");

    expect(linesWithoutAwait(source)).toEqual([2, 3]);
  });

  it("every test file awaits them", () => {
    const files = readdirSync(TEST_DIRECTORY, { recursive: true, encoding: "utf8" })
      .filter((file) => TYPESCRIPT_FILE.test(file))
      .map((file) => ({ file, source: readFileSync(join(TEST_DIRECTORY, file), "utf8") }))
      .filter(({ source }) => IMPORTS_FAST_CHECK.test(source));

    const dropped = files.flatMap(({ file, source }) => linesWithoutAwait(source).map((line) => `${file}:${line}`));

    expect(files).not.toEqual([]);
    expect(dropped).toEqual([]);
  });
});
