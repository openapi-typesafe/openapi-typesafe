import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { type SteppedFile, stepCoverage } from "../../src/application/step-coverage.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";

/**
 * The lines the manual steps cover: a line of a file a step names, every line of a command a
 * step names up to its last line, the value of a key a step names in its own data file (a key
 * may hold dots), and the whole file a step could not read. A location that names neither a
 * planned file nor a key covers nothing.
 */

const READERS = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const NAME = "openapi-typescript";
const MANIFEST = [
  "{",
  '  "scripts": {',
  '    "gen": "openapi-typescript a.yaml",',
  '    "gen.api": "openapi-typescript b.yaml",',
  '    "other": "openapi-typescript c.yaml"',
  "  }",
  "}",
  "",
].join("\n");

const kept = (location: string): ManualStep => ({
  kind: "old-name-in-command",
  location,
  word: NAME,
});

/** The covered lines among the first `count` lines of a file. */
function coveredOf(files: readonly SteppedFile[], path: string, count: number): number[] {
  const covers = stepCoverage(files, READERS);
  return Array.from({ length: count }, (_, index) => index + 1).filter((line) =>
    covers(path, line, { kind: "name", word: NAME }),
  );
}

describe("stepCoverage", () => {
  it("stepCoverage covers the value of a key of the step's own manifest, a dotted key too", () => {
    const steps = [kept("scripts.gen"), kept("scripts.gen.api")];

    const lines = coveredOf([{ path: "package.json", text: MANIFEST, steps }], "package.json", 8);

    expect(lines).toEqual([3, 4]);
  });

  it.each([
    ["a key below a scalar", "scripts.gen.x"],
    ["a key no map holds", "jobs.gen"],
    ["a line of a file that is not planned", "ci.sh:2"],
  ])("stepCoverage covers nothing for %s", (_, location) => {
    const files = [{ path: "package.json", text: MANIFEST, steps: [kept(location)] }];

    expect(coveredOf(files, "package.json", 8)).toEqual([]);
    expect(coveredOf(files, "ci.sh", 3)).toEqual([]);
  });

  it("stepCoverage covers a key of a file it has no final text of, and of no data kind, by nothing", () => {
    const files = [
      { path: "package.json", text: undefined, steps: [kept("scripts.gen")] },
      { path: "fly.toml", text: 'gen = "openapi-typescript"\n', steps: [kept("gen")] },
    ];

    expect(coveredOf(files, "package.json", 8)).toEqual([]);
    expect(coveredOf(files, "fly.toml", 2)).toEqual([]);
  });

  it("stepCoverage covers a line of another planned file, through the command's last line", () => {
    const script = "npx -p openapi-typescript@7 \\\n  openapi-typescript \\\n  a.yaml\necho done\n";
    const step: ManualStep = {
      kind: "pinned-package",
      location: "ci.sh:1",
      name: NAME,
      program: NAME,
      through: "ci.sh:3",
    };
    const files = [
      { path: "package.json", text: MANIFEST, steps: [step] },
      { path: "ci.sh", text: script, steps: [] },
    ];

    expect(coveredOf(files, "ci.sh", 4)).toEqual([1, 2, 3]);
  });

  it("stepCoverage covers the item around a line, but no other command of a literal block", () => {
    const folded = `- run: >\n    ${NAME}\n    a.yaml\n  name: x\n`;
    const literal = `- run: |\n    ${NAME}\n    ln ${NAME}\n  name: x\n`;
    const last = `- run: |\n    ${NAME}\n    ln ${NAME}\n`;
    const linesOf = (text: string) =>
      coveredOf(
        [{ path: "ci.yml", text, steps: [kept("ci.yml:2")] }],
        "ci.yml",
        text.split("\n").length - 1,
      );

    expect(linesOf(folded)).toEqual([1, 2, 3, 4]);
    expect(linesOf(literal)).toEqual([1, 2, 4]);
    expect(linesOf(last)).toEqual([1, 2]);
  });

  it("stepCoverage covers a line a step names in its own file by number", () => {
    const step: ManualStep = { kind: "command-string", line: 2, to: "npx openapi-typesafe" };
    const files = [{ path: "gen.ts", text: "a\nb\nc\n", steps: [step] }];

    expect(coveredOf(files, "gen.ts", 3)).toEqual([2]);
  });

  it("stepCoverage covers every line of a file a step could not read", () => {
    const step: ManualStep = { kind: "config-unreadable", position: undefined };
    const files = [{ path: "redocly.yaml", text: "a: [\nb\n", steps: [step] }];

    expect(coveredOf(files, "redocly.yaml", 3)).toEqual([1, 2, 3]);
  });
});
