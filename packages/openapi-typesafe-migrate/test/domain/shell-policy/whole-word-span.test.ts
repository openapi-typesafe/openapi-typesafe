import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { wholeWordSpan } from "../../../src/domain/shell-policy/step-words.js";

/** The word that `wholeWordSpan` names in `text` for the span of `inner` in it. */
function wholeWord(text: string, inner: string): string {
  const start = text.indexOf(inner);
  const span = wholeWordSpan(text, { start, end: start + inner.length });
  return text.slice(span.start, span.end);
}

describe("wholeWordSpan", () => {
  it.for([
    ['a \\"x\\" b', '"x\\', '\\"x\\"'],
    ["a \\$V b", "$V", "\\$V"],
    ["a \\\\$V b", "$V", "$V"],
    ["a '\\''x'\\'' b", "''x'\\'", "'\\''x'\\''"],
    ["a \\'x b", "'x", "\\'x"],
    ["a x\\'y b", "x\\'", "x\\'"],
    ["\\$V", "$V", "\\$V"],
    ["plain word", "word", "word"],
    ["a x\\\\ b", "x\\\\", "x\\\\"],
  ] as const)("widens %j from %j to %j", ([text, inner, whole]) => {
    expect(wholeWord(text, inner)).toBe(whole);
  });
});

describe("the steps of nested scripts", () => {
  it.for([
    [`sh -c "npx \\"openapi-typescript\\\${V}\\" a.yaml -it"\n`, `\\"openapi-typescript\\\${V}\\"`],
    [
      `bash -c 'sh -c "npx '\\''openapi-typescript\${V}'\\'' a.yaml -it"'\n`,
      `'\\''openapi-typescript\${V}'\\''`,
    ],
    [`sh -c "npx openapi-typescript\\\${V} a.yaml -it"\n`, `openapi-typescript\\\${V}`],
  ] as const)("name the word of %j at whole escapes", ([text, word]) => {
    const steps = scriptFindings(text, String).manualSteps;

    expect(steps.map((step) => (step.kind === "old-name-in-command" ? step.word : ""))).toEqual([
      word,
    ]);
  });
});
