import { describe, expect, it } from "vitest";
import { mayNameGenerator } from "../../src/domain/package-names.js";
import { fileResult } from "../support/shell-fuzz-tool.js";

/**
 * A command file is read only when it may name the generator (config-steps.ts `whenNamed`). A
 * JSON or YAML escape can write the name (`openapi-\u0074ypescript`), so the gate lets a file in
 * that holds one half of the name and an escape.
 */

/** `${A}`, built so no template string looks like it was meant. */
const BRACED_A = ["$", "{A}"].join("");

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const resultOf = (path: string, text: string) =>
  fileResult({ files: { "package.json": MANIFEST, [path]: text }, unlisted: {} }, path);

describe("mayNameGenerator", () => {
  it.each([
    ["the name as written", "npx openapi-typescript", true],
    ["an escape in the second half", "npx openapi-\\u0074ypescript", true],
    ["an escape in the first half", "npx \\x6fpenapi-typescript", true],
    ["an escape for the hyphen", "npx openapi\\x2dtypescript", true],
    ["half of the name and no escape", "npx openapi-generator typescript", false],
    ["an escape and no half of the name", "echo a\\tb", false],
    ["half of the name before a hole", "npx openapi-{{ v }}", true],
    ["a hole and no half of the name", "npx {{ tool }}", false],
    ["half of the name before a variable", "npx openapi-$KIND", true],
    ["half of the name after a variable", `npx ${BRACED_A}typescript`, true],
    ["half of the name split by quotes", "npx 'openapi-'typescript", true],
    ["a quote inside the other half", 'npx open"api-typescript"', true],
    ["half of the name and a variable far from it", `npx openapi-${"x".repeat(40)}$V`, true],
    ["a variable on the far side of the half", "npx $V/openapi-generator", true],
    ["half of the name and a completer far away", `A=openapi-\n${"#".repeat(4000)}\n$B`, true],
  ])("mayNameGenerator reads %s", (_, text, isPossible) => {
    expect(mayNameGenerator(text)).toBe(isPossible);
  });
});

// Round 9 of step 3: a name that the shell completes was silent everywhere, as the gate let no
// such file in; the gate now does, and a program that may be completed to the name gets a step.
describe("migrateProject and a name that the shell completes", () => {
  it.each([
    ["gen.sh", "KIND=typescript\nnpx openapi-$KIND a.yaml\n", "openapi-$KIND"],
    ["gen.sh", `A=openapi-\nnpx ${BRACED_A}typescript a.yaml\n`, `${BRACED_A}typescript`],
    ["gen.sh", "npx 'openapi-'typescript a.yaml\n", "'openapi-'typescript"],
    ["gen.sh", "npx $'openapi-\\x74ypescript' a.yaml\n", "$'openapi-\\x74ypescript'"],
    // Bash cuts the text of `$'…'` at a NUL, so it runs the generator.
    ["gen.sh", "npx $'openapi-typescript\\x00junk' a.yaml\n", "$'openapi-typescript\\x00junk'"],
    ["gen.sh", "npx $'openapi-typescript\\0' a.yaml\n", "$'openapi-typescript\\0'"],
    [
      ".gitlab-ci.yml",
      "j:\n  variables: {KIND: typescript}\n  script:\n    - npx openapi-$KIND a.yaml\n",
      "openapi-$KIND",
    ],
    ["ci.yml", "note: \"npx 'openapi-'typescript a.yaml\"\n", "'openapi-'typescript"],
  ])("migrateProject gives %s a step for %j", async (path, text, word) => {
    const result = await resultOf(path, text);

    expect(result.words).toEqual([word]);
  });
});

describe("migrateProject and a name written with escapes", () => {
  it("migrateProject reports a Dockerfile exec form with a JSON escape in the name", async () => {
    const text = 'FROM node\nRUN ["npx", "openapi-\\u0074ypescript", "a.yaml"]\n';

    const result = await resultOf("Dockerfile", text);

    expect(result.words).toEqual(["openapi-\\u0074ypescript"]);
  });

  it("migrateProject reads a workflow command with a YAML escape in the name", async () => {
    const text = 'jobs:\n  a:\n    steps:\n      - run: "npx openapi-\\x74ypescript a.yaml"\n';

    const result = await resultOf(".github/workflows/gen.yml", text);

    expect(result.words).toEqual(["openapi-\\x74ypescript"]);
  });
});
