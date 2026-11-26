import type { Finding } from "./argument-findings.js";
import type { ManualStep } from "./migration-findings.js";
import { readWord, unquotedText } from "./shell-word-parts.js";

/**
 * A Makefile and a justfile are read as shell text in which each expansion is one masked word of
 * the same length (`$(BIN)` is `$_____`, `{{BIN}}` is `$______`), so the shell splits them as the
 * program gets them. A step names a word as the file writes it, so its text is read back from
 * the file at the offsets of the masked characters. Each offset of the masked text is the same
 * offset of the file.
 */

/** The text the shell reads, and the file text it was masked from, of the same length. */
export interface MaskedText {
  readonly masked: string;
  readonly written: string;
}

/**
 * The text of `shown` as the file writes it, where `shown` starts the value of the word at
 * `start` of the masked text. A text that is not such a prefix (a word read from a variable's
 * value) is not masked there, so it stays as it is.
 */
function writtenWordText({ masked, written }: MaskedText, start: number, shown: string): string {
  const { value, offsets } = unquotedText(readWord(masked, start).raw);
  if (!value.startsWith(shown)) {
    return shown;
  }
  return offsets
    .slice(0, shown.length)
    .map((index) => written[start + index])
    .join("");
}

/**
 * A step with the word it names as the file writes it. Only these kinds name a word of the masked
 * text: the others name a known name or flag, which holds no expansion, or a variable reference
 * that is read from the file already (file-variables.ts).
 */
function writtenStep(step: ManualStep, writtenOf: (shown: string) => string): ManualStep {
  switch (step.kind) {
    case "old-name-in-command":
      return { ...step, word: writtenOf(step.word) };
    case "old-package-file":
      return { ...step, path: writtenOf(step.path) };
    default:
      return step;
  }
}

/** A finding of the masked text whose step names its word as the file writes it. */
export function writtenFinding(finding: Finding, text: MaskedText): Finding {
  const { manualStep, offset } = finding;
  return manualStep === undefined
    ? finding
    : {
        ...finding,
        manualStep: writtenStep(manualStep, (shown) => writtenWordText(text, offset, shown)),
      };
}
