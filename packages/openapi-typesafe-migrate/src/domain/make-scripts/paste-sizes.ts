import type { MakeWordVariables } from "../make-variables.js";
import type { Span } from "../source/span.js";
import type { MakeText } from "./make-text.js";

/**
 * How much text make builds when it pastes a value, and how deep its references nest, read
 * once per value of the file. A value whose references double it at each level
 * (`V2 = $(V1) ; $(V1)`) builds 2^n copies from n lines, so pasted-values.ts asks the size
 * before it pastes, and the work to know it stays linear: each value is scanned once, its
 * references are followed with an explicit stack (no recursion), and a value that reaches
 * itself has no size (`Infinity`), as make refuses to expand it.
 */

const DOLLAR = "$";
const BACKSLASH = "\\";
const HASH = "#";
/** `$$` and `\#` are two characters of the value that make stores as one. */
const ESCAPE_WIDTH = 2;

/** The text a value builds when pasted and how many values deep its references nest. */
export interface PasteSize {
  readonly length: number;
  readonly depth: number;
}

/** A value's own reference: its text and where the joined text writes it. */
export interface ValueReference {
  readonly written: string;
  readonly span: Span;
}

/** The parts of a value: the length of its own text and its own references. */
interface ValueParts {
  readonly literal: number;
  readonly references: readonly ValueReference[];
}

/** A reference whose span ends inside `range`, at `at` of the make text, if one starts there. */
export function referenceAt(make: MakeText, range: Span, at: number): Span | undefined {
  const found = make.text[at] === DOLLAR ? make.holeAt.get(at) : undefined;
  return found !== undefined && found.span.end <= range.end ? found.span : undefined;
}

/** Whether `at` of the make text starts `$$` or `\#`, which make stores as one character. */
export const isEscapeAt = (text: string, at: number): boolean =>
  (text[at] === DOLLAR && text[at + 1] === DOLLAR) ||
  (text[at] === BACKSLASH && text[at + 1] === HASH);

/** The parts of the value written as `ranges`, joined by one blank each as make joins them. */
function valueParts(make: MakeText, ranges: readonly Span[]): ValueParts {
  let literal = Math.max(0, ranges.length - 1);
  const references: ValueReference[] = [];
  for (const range of ranges) {
    for (let at = range.start; at < range.end; at++) {
      const span = referenceAt(make, range, at);
      if (span !== undefined) {
        references.push({ written: make.text.slice(span.start, span.end), span });
        at = span.end - 1;
      } else {
        literal += 1;
        at += isEscapeAt(make.text, at) ? ESCAPE_WIDTH - 1 : 0;
      }
    }
  }
  return { literal, references };
}

/** One value on the stack: its parts, the next reference to follow, and what it adds up. */
interface Frame {
  readonly key: string;
  readonly parts: ValueParts;
  next: number;
  length: number;
  depth: number;
}

/** The value a set of ranges writes, as one key: no two values share their first range. */
export const keyOf = (ranges: readonly Span[]): string =>
  `${ranges[0]?.start}:${ranges.at(-1)?.end}:${ranges.length}`;

/** The sizes of the values of one joined text, each read once (above). */
export class PasteSizes {
  private readonly known = new Map<string, PasteSize>();
  private readonly make: MakeText;
  private readonly words: MakeWordVariables;

  constructor(make: MakeText, words: MakeWordVariables) {
    this.make = make;
    this.words = words;
  }

  /** The size of the value written as `ranges`, with the values its references paste. */
  sizeOf(ranges: readonly Span[]): PasteSize {
    const key = keyOf(ranges);
    const known = this.known.get(key);
    if (known !== undefined) {
      return known;
    }
    const stack = [this.frame(key, ranges)];
    const open = new Set([key]);
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const reference = top.parts.references[top.next];
      if (reference === undefined) {
        stack.pop();
        open.delete(top.key);
        const size = { length: top.parts.literal + top.length, depth: top.depth };
        this.known.set(top.key, size);
        added(stack.at(-1), size);
        continue;
      }
      top.next += 1;
      const value = this.words.valueAt(reference.written, reference.span.start);
      const childKey = value === undefined ? undefined : keyOf(value);
      if (value === undefined || childKey === undefined) {
        top.length += reference.written.length;
      } else if (open.has(childKey)) {
        added(top, { length: Number.POSITIVE_INFINITY, depth: Number.POSITIVE_INFINITY });
      } else {
        this.follow(stack, open, childKey, value);
      }
    }
    return this.known.get(key) as PasteSize;
  }

  /** Adds the size of a known value to its user, or puts an unknown one on the stack. */
  private follow(stack: Frame[], open: Set<string>, key: string, ranges: readonly Span[]) {
    const found = this.known.get(key);
    if (found === undefined) {
      open.add(key);
      stack.push(this.frame(key, ranges));
    } else {
      added(stack.at(-1), found);
    }
  }

  private frame(key: string, ranges: readonly Span[]): Frame {
    return { key, parts: valueParts(this.make, ranges), next: 0, length: 0, depth: 1 };
  }
}

/** Adds a pasted value's size to the value that pastes it, one level deeper. */
function added(frame: Frame | undefined, size: PasteSize): void {
  if (frame !== undefined) {
    frame.length += size.length;
    frame.depth = Math.max(frame.depth, size.depth + 1);
  }
}
