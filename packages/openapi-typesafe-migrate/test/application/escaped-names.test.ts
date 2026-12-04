import { describe, expect, it } from "vitest";
import { mayNameGenerator } from "../../src/domain/package-names.js";
import { fileResult } from "../support/shell-fuzz-tool.js";

/**
 * A command file is read only when it may name the generator (config-steps.ts `whenNamed`). A
 * JSON or YAML escape can write the name (`openapi-\u0074ypescript`), so the gate lets a file in
 * that holds one half of the name and an escape.
 */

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
  ])("mayNameGenerator reads %s", (_, text, isPossible) => {
    expect(mayNameGenerator(text)).toBe(isPossible);
  });
});

describe("migrateProject and a name written with escapes", () => {
  it("migrateProject reports a Dockerfile exec form that writes the name with a JSON escape", async () => {
    const text = 'FROM node\nRUN ["npx", "openapi-\\u0074ypescript", "a.yaml"]\n';

    const result = await resultOf("Dockerfile", text);

    expect(result.words).toEqual(["openapi-\\u0074ypescript"]);
  });

  it("migrateProject reads a workflow command that writes the name with a YAML escape", async () => {
    const text = 'jobs:\n  a:\n    steps:\n      - run: "npx openapi-\\x74ypescript a.yaml"\n';

    const result = await resultOf(".github/workflows/gen.yml", text);

    expect(result.words).toEqual(["openapi-\\x74ypescript"]);
  });
});
