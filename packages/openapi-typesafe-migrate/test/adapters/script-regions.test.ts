import { fileURLToPath } from "node:url";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";
import { scriptRegions } from "../../src/adapters/typescript-parser/script-regions.js";
import { LINEAR_GROWTH_LIMIT, stepGrowth } from "../fakes/counting-work-meter.js";
import { RECHECK_TEST_TIMEOUT_MS, slowRegexes } from "../support/regex-complexity.js";

/** The tags of the smaller markup of a growth check. */
const TAG_COUNT = 5000;
const SOURCE_PATH = fileURLToPath(
  new URL("../../src/adapters/typescript-parser/script-regions.ts", import.meta.url),
);

describe("scriptRegions", () => {
  it("scriptRegions gives each closed block, with attributes in any case", () => {
    const text = '<template/>\n<SCRIPT lang="ts">a</script >\n<script>b</Script>\n';

    const regions = scriptRegions(text, "App.vue");

    expect(regions).toEqual([
      { offset: text.indexOf("a<"), text: "a", kind: ts.ScriptKind.TS },
      { offset: text.indexOf("b<"), text: "b", kind: ts.ScriptKind.JS },
    ]);
  });

  it("scriptRegions ends a block at the first closing tag and skips an unclosed one", () => {
    const text = "<script>a <script>b</script>c<script>d";

    const regions = scriptRegions(text, "App.svelte");

    expect(regions.map((region) => region.text)).toEqual(["a <script>b"]);
  });

  it("scriptRegions gives the ESM blocks of MDX up to a blank line, outside code fences", () => {
    const text = [
      'import a from "a";',
      'export { b } from "b";',
      "  ",
      "# Title",
      "important text",
      "````md",
      'import c from "c";',
      "```",
      'import d from "d";',
      "````",
      "~~~",
      'export * from "e";',
      "```",
      'export * from "g";',
      "~~~",
      'export const f = "f";',
    ].join("\n");

    const regions = scriptRegions(text, "docs/page.mdx");

    expect(regions).toEqual([
      {
        offset: 0,
        text: 'import a from "a";\nexport { b } from "b";',
        kind: ts.ScriptKind.JSX,
      },
      {
        offset: text.indexOf("export const"),
        text: 'export const f = "f";',
        kind: ts.ScriptKind.JSX,
      },
    ]);
  });

  it("scriptRegions does not take a longer tag name for a script tag", () => {
    const text = "<scripts>a</scripts><script>c</script>";

    expect(scriptRegions(text, "App.vue").map((region) => region.text)).toEqual(["c"]);
  });

  it.each([
    ["many script tags that are never closed", (size: number) => "<script>".repeat(size)],
    [
      "a closing tag followed by spaces only",
      (size: number) => `<script></script${" ".repeat(size)}`,
    ],
    ["many closed blocks", (size: number) => "<script>a</script>".repeat(size)],
  ])("scriptRegions scans %s linearly", async (_, markup) => {
    const { small, growth } = await stepGrowth((size, meter) => {
      scriptRegions(markup(size), "App.vue", meter);
    }, TAG_COUNT);

    expect(small).toBeGreaterThanOrEqual(TAG_COUNT);
    expect(growth).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it(
    "scriptRegions uses only regular expressions whose time is linear in the input",
    () => {
      expect(slowRegexes(SOURCE_PATH)).toEqual([]);
    },
    RECHECK_TEST_TIMEOUT_MS,
  );
});
