import type { MakeWordVariables } from "../make-variables.js";
import type { EmbeddedScript } from "../source/embedded-script.js";
import { sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { MakeText } from "./make-text.js";
import { PasteSizes } from "./paste-sizes.js";

/**
 * Which values make pastes into a script (pasted-values.ts), and within which bounds. A
 * reference is pasted when the tool knows each value it may have (make-variables.ts `valuesAt`:
 * one, or one per branch of the conditionals that set it) and one of them writes shell syntax:
 * a quote, an operator, a bracket, a line break, a backslash, a comment or a reserved word,
 * which change how the shell splits the line around it. Values of plain words split as a
 * variable does, so the reference stays a hole, read as one.
 *
 * The work stays linear (ADR-048, step 5 review round 2): all text pasted into a joined file,
 * with the copies of a script that each further branch of a value is read in, is at most
 * `PASTE_SIZE_FACTOR` times the file, and a value nests at most `MAX_PASTE_DEPTH` values deep.
 * A reference past either is not pasted: it stays a hole and its place is named in `unpasted`,
 * which gives a step there (make-large-pastes.ts), never silence. The size is known before
 * anything is built (paste-sizes.ts).
 */

/** How many references deep a value is pasted, as make-programs.ts follows program words. */
export const MAX_PASTE_DEPTH = 16;
/**
 * How many times the joined text all pasted text may be. Real Makefiles paste a few short
 * values of shell syntax a few times each, far below it; past it make builds text that grows
 * faster than the file (doubling values, a long value on each of many lines).
 */
const PASTE_SIZE_FACTOR = 16;

/** The characters that make the shell read a value as more than plain words. */
const SHELL_SYNTAX_RE = /["'`\\;&|<>(){}\n#]/;
/** The reserved words that open or close a compound command (POSIX 2.4). */
const RESERVED_WORD_RE =
  /(?:^|[ \t])(?:if|then|else|elif|fi|do|done|case|esac|while|until|for|in|!)(?=$|[ \t])/;

/** Whether a value, outside its own make references, writes shell syntax (above). */
function isShellSyntax(make: MakeText, ranges: readonly Span[]): boolean {
  return ranges.some((range) => {
    let plain = "";
    for (let at = range.start; at < range.end; at++) {
      const hole = make.holeAt.get(at);
      if (hole !== undefined && hole.span.end <= range.end) {
        plain += " ";
        at = hole.span.end - 1;
      } else {
        plain += make.text[at];
      }
    }
    return SHELL_SYNTAX_RE.test(plain) || RESERVED_WORD_RE.test(plain);
  });
}

/** What pastes values: the joined text, its make text and its variables. */
export interface ValuePaster {
  readonly make: MakeText;
  readonly words: MakeWordVariables;
  /** Whether each value, by the start of its first range, writes shell syntax: read once. */
  readonly syntax: Map<number, boolean>;
  readonly sizes: PasteSizes;
  /** How much more text may be pasted into this joined text (`PASTE_SIZE_FACTOR`). */
  remaining: number;
  /** The joined offsets of the references not pasted for their size or depth (above). */
  readonly unpasted: number[];
}

/** What pastes the values of the joined text whose make text is `make`. */
export const valuePaster = (make: MakeText, words: MakeWordVariables): ValuePaster => ({
  make,
  words,
  syntax: new Map(),
  sizes: new PasteSizes(make, words),
  remaining: PASTE_SIZE_FACTOR * make.text.length,
  unpasted: [],
});

/** Whether a value writes shell syntax, read once per value of the file (above). */
function isPastedSyntax(paster: ValuePaster, ranges: readonly Span[]): boolean {
  const key = ranges[0]?.start ?? -1;
  const known = paster.syntax.get(key);
  if (known !== undefined) {
    return known;
  }
  const found = isShellSyntax(paster.make, ranges);
  paster.syntax.set(key, found);
  return found;
}

/**
 * Whether the values of a reference fit the bounds (above), with `copies` more copies of a
 * script of length `scriptLength` to read the further ones in: if they do, their size is taken
 * from what may still be pasted; if not, the reference at `offset` is named in `unpasted`.
 */
function fitsPaste(
  paster: ValuePaster,
  values: readonly (readonly Span[])[],
  scriptLength: number,
  offset: number,
): boolean {
  const sizes = values.map((ranges) => paster.sizes.sizeOf(ranges));
  const length = sizes.reduce((sum, size) => sum + size.length, 0);
  const total = length + (values.length - 1) * scriptLength;
  if (sizes.some(({ depth }) => depth > MAX_PASTE_DEPTH) || total > paster.remaining) {
    paster.unpasted.push(offset);
    return false;
  }
  paster.remaining -= total;
  return true;
}

/** The values a hole of a script is pasted with, one per branch, or undefined if it stays. */
export type HoleValues = readonly (readonly Span[])[] | undefined;

/** The values each hole of a script is pasted with (above), by the index of the hole. */
export function scriptChoices(paster: ValuePaster, script: EmbeddedScript): HoleValues[] {
  return script.holes.map((hole): HoleValues => {
    if (hole.kind !== "make-reference") {
      return undefined;
    }
    const written = script.text.slice(hole.span.start, hole.span.end);
    const offset = sourceOffset(script.map, hole.span.start);
    const values = paster.words.valuesAt(written, offset);
    if (values === undefined || !values.some((ranges) => isPastedSyntax(paster, ranges))) {
      return undefined;
    }
    return fitsPaste(paster, values, script.text.length, offset) ? values : undefined;
  });
}
