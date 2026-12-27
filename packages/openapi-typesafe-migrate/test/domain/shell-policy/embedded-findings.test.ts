import { describe, expect, it } from "vitest";
import { isContinuedLine } from "../../../src/domain/line-continuations.js";
import { embeddedFindings } from "../../../src/domain/shell-policy/embedded-findings.js";
import type { EmbeddedScript, ScriptMode } from "../../../src/domain/source/embedded-script.js";
import { identityMap } from "../../../src/domain/source/source-map.js";

/** A script whose text is `text`, mapped one to one onto the same span of a Source. */
const script = (text: string, mode: ScriptMode = "whole"): EmbeddedScript => ({
  text,
  map: identityMap({ start: 0, end: text.length }),
  dialect: "shell",
  holes: [],
  mode,
});
const locate = (offset: number): string => `f:${offset}`;

describe("embeddedFindings", () => {
  it("embeddedFindings edits a word where the Source writes it as the script reads it", () => {
    const text = "npx openapi-typescript a.yaml";

    const [finding] = embeddedFindings(text, [{ script: script(text) }], locate);

    expect(finding?.edit).toEqual({ start: 4, end: 22, text: "openapi-typesafe" });
  });

  it("embeddedFindings gives a step where the Source writes other text at the word's place", () => {
    // The map places each character, but the Source does not write the word as it is read.
    const derived = "npx openapi-typescript a.yaml";
    const source = "npx openapi-typescripT a.yaml";

    const findings = embeddedFindings(source, [{ script: script(derived) }], locate);

    expect(findings.map(({ edit, manualStep }) => [edit, manualStep?.kind])).toEqual([
      [undefined, "old-name-in-command"],
    ]);
  });

  it("embeddedFindings appends only the first command of a line-mode script to a value", () => {
    const text = "-it\necho -it\n";
    const appendedTo = { written: "$G", program: "generator" as const };

    const findings = embeddedFindings(text, [{ script: script(text, "line"), appendedTo }], locate);

    expect(findings.map(({ edit }) => edit)).toEqual([{ start: 0, end: 3, text: "--immutable" }]);
  });
});

describe("isContinuedLine", () => {
  it.each([
    ["one `\\`", "a\\\nb", 2, true],
    ["two `\\`", "a\\\\\nb", 3, false],
    ["three `\\`", "a\\\\\\\nb", 4, true],
    ["one `\\` before CR LF", "a\\\r\nb", 3, true],
    ["no `\\`", "a\nb", 1, false],
  ])("isContinuedLine reads a line that ends in %s", (_, text, lineBreak, isContinued) => {
    expect(isContinuedLine(text, 0, lineBreak)).toBe(isContinued);
  });

  it("isContinuedLine counts no `\\` before the line's start", () => {
    expect(isContinuedLine("\\\\", 1, 2)).toBe(true);
  });
});
