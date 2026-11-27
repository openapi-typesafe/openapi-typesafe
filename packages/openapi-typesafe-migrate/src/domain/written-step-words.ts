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
    case "old-package-file":
      return { ...step, path: text };
    default:
      return step;
  }
}

const DOLLAR = "$";
const OPEN = "(";
const CLOSE = ")";
const LINE_BREAK = "\n";

/** The offset of the `(` that matches each `)` on its line, read in one pass. */
function lineOpenings(text: string): ReadonlyMap<number, number> {
  const openings = new Map<number, number>();
  const open: number[] = [];
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === OPEN) {
      open.push(at);
    } else if (char === CLOSE && open.length > 0) {
      openings.set(at, open.pop() as number);
    } else if (char === LINE_BREAK) {
      open.length = 0;
    }
  }
  return openings;
}

/** A text that findings were read from, with the `(` of each `)` read once when first asked. */
export interface WrittenText {
  readonly text: string;
  /** The offset of the `(` on the same line that matches the `)` at `close`, or -1. */
  readonly openingOf: (close: number) => number;
}

/** The written text of `text`. One serves every finding read from it, so it is read once. */
export function writtenText(text: string): WrittenText {
  let openings: ReadonlyMap<number, number> | undefined;
  return {
    text,
    openingOf: (close) => {
      openings ??= lineOpenings(text);
      return openings.get(close) ?? -1;
    },
  };
}

/**
 * Where a word starts with the command substitutions glued before it (`$(npm bin)/x`, a
 * recipe's `$$(npm bin)/x`): the shell reads each as a command of its own, so the word it
 * found starts after the `)`.
 */
function startWithSubstitutions(written: WrittenText, start: number): number {
  const { text } = written;
  let at = start;
  while (text[at - 1] === CLOSE) {
    const open = written.openingOf(at - 1);
    if (open < 1 || text[open - 1] !== DOLLAR) {
      return at;
    }
    at = text[open - 2] === DOLLAR ? open - 2 : open - 1;
  }
  return at;
}

/** A finding whose step names its word as `written`, the text it was read from, writes it. */
export function writtenFinding(finding: Finding, written: WrittenText): Finding {
  const { manualStep, wordSpan } = finding;
  if (manualStep === undefined || wordSpan === undefined) {
    return finding;
  }
  const text =
    wordSpan.written === undefined
      ? written.text.slice(startWithSubstitutions(written, wordSpan.start), wordSpan.end)
      : wordSpan.written.map((offset) => written.text[offset]).join("");
  return { ...finding, manualStep: namingStep(manualStep, text) };
}
