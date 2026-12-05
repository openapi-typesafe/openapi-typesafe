import type { Finding } from "./argument-findings.js";
import type { ManualStep } from "./migration-findings.js";

/**
 * A Makefile and a justfile are read as shell text in which each expansion is one masked word of
 * the same length (expansion-masks.ts), so the shell splits them as the program gets them. A
 * step names a word as the file writes it, so its text is the file's text at the span of the
 * word: each offset of the masked text is the same offset of the file. The span is the word's
 * own, so nothing is read again past its end. A word whose characters quotes part
 * (`sh -c 'a'"'"'b'`) is named by the text at the offset of each, as the shell that reads it
 * again gets it. A shell script names its words the same way, from the text it was read from.
 */

/** A step with the word it names as `text`. Only these kinds name a word of a command. */
function namingStep(step: ManualStep, text: string): ManualStep {
  switch (step.kind) {
    case "old-name-in-command":
      return { ...step, word: text };
    case "variable-not-only-generator":
      return { ...step, variable: text };
    case "old-package-file":
      return { ...step, path: text };
    default:
      return step;
  }
}

/** A finding whose step names its word as `written`, the text it was read from, writes it. */
export function writtenFinding(finding: Finding, written: string): Finding {
  const { manualStep, wordSpan } = finding;
  if (manualStep === undefined || wordSpan === undefined) {
    return finding;
  }
  const text =
    wordSpan.written === undefined
      ? written.slice(wordSpan.start, wordSpan.end)
      : wordSpan.written.map((offset) => written[offset]).join("");
  return { ...finding, manualStep: namingStep(manualStep, text) };
}
