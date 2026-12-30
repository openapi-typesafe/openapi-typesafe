import { describe, expect, it } from "vitest";
import { oldNameWord } from "../../src/application/old-name-words.js";

/** The word that a step names where the old name is left (mention-accounting.ts). */

describe("oldNameWord", () => {
  it.each([
    ["the name alone", "npx openapi-typescript a.yaml", "openapi-typescript"],
    ["a path in the package", "pnpm exec openapi-typescript/x a.yaml", "openapi-typescript/x"],
    ["a path to it in quotes", '"/opt/bin/openapi-typescript"@1 a', "/opt/bin/openapi-typescript"],
    ["a version", '["npx", "openapi-typescript@7", "a"]', "openapi-typescript@7"],
    [
      "a link before it",
      "curl https://x.io/openapi-typescript; openapi-typescript/x",
      "openapi-typescript/x",
    ],
  ])("oldNameWord with %s gives the whole word", (_, line, word) => {
    expect(oldNameWord(line)).toBe(word);
  });

  it("oldNameWord with another package gives no word", () => {
    expect(oldNameWord("npx openapi-typescript-codegen a.yaml")).toBeUndefined();
  });
});
