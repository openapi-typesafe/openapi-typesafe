import type { MakeWordVariables } from "../make-variables.js";
import type { Span } from "../source/span.js";
import type { MakeText } from "./make-text.js";

/**
 * How much text make builds when it pastes a value, and whether it writes shell syntax, its own
 * or through the values it pastes, read once per value of the file. A value whose references
 * double it at each level (`V2 = $(V1) ; $(V1)`) builds 2^n copies from n lines, so
 * pasted-values.ts asks the size before it pastes, and the work to know it stays linear: each
 * value is scanned once, its references are followed with an explicit stack (no recursion),
 * and a value that reaches itself has no size (`Infinity`), as make refuses to expand it. A
 * value that only names another (`V1 = $(V0)`) writes the syntax of that one: make pastes it.
 */

const DOLLAR = "$";
const BACKSLASH = "\\";
const HASH = "#";
/** `$$` and `\#` are two characters of the value that make stores as one. */
const ESCAPE_WIDTH = 2;

/** The text a value builds when pasted, and whether that text writes shell syntax. */
export interface PasteSize {
  readonly length: number;
  readonly isSyntax: boolean;
  /**
   * Whether the value pastes, at any depth, a reference with one value per branch of a
   * conditional of which one writes shell syntax: a pasted text holds one branch only, so a use
   * of it is a step (paste-choices.ts `scriptChoices`).
   */
  readonly isBranched: boolean;
}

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
  isSyntax: boolean;
  isBranched: boolean;
  /** Whether the value is one branch of a reference with several (above). */
  readonly isBranch: boolean;
}

/** The value a set of ranges writes, as one key: no two values share their first range. */
export const keyOf = (ranges: readonly Span[]): string =>
  `${ranges[0]?.start}:${ranges.at(-1)?.end}:${ranges.length}`;

/** The sizes of the values of one joined text, each read once (above). */
export class PasteSizes {
  private readonly known = new Map<string, PasteSize>();
  /** The values each value's references paste, by its key. */
  private readonly nested = new Map<string, (readonly Span[])[]>();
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
    const stack = [this.frame(key, ranges, false)];
    const open = new Set([key]);
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const reference = top.parts.references[top.next];
      if (reference === undefined) {
        stack.pop();
        open.delete(top.key);
        const { isSyntax, isBranched } = top;
        const size = { length: top.parts.literal + top.length, isSyntax, isBranched };
        this.known.set(top.key, size);
        added(stack.at(-1), size, top.isBranch);
        continue;
      }
      top.next += 1;
      this.followReference(stack, open, reference);
    }
    return this.known.get(key) as PasteSize;
  }

  /**
   * Follows a reference of the value on top: its value is pasted, so it is put on the stack; a
   * value per branch is not, but each is read for whether it writes shell syntax.
   */
  private followReference(stack: Frame[], open: Set<string>, reference: ValueReference): void {
    const top = stack.at(-1) as Frame;
    const value = this.words.valueAt(reference.written, reference.span.start);
    if (value === undefined) {
      top.length += reference.written.length;
      const branches = this.words.valuesAt(reference.written, reference.span.start) ?? [];
      for (const branch of branches.length > 1 ? branches : []) {
        this.follow(stack, open, branch, true);
      }
    } else if (open.has(keyOf(value))) {
      added(top, { length: Number.POSITIVE_INFINITY, isSyntax: false, isBranched: false }, false);
    } else {
      this.nested.get(top.key)?.push(value);
      this.follow(stack, open, value, false);
    }
  }

  /** Adds the size of a known value to its user, or puts an unknown one on the stack. */
  private follow(stack: Frame[], open: Set<string>, ranges: readonly Span[], isBranch: boolean) {
    const key = keyOf(ranges);
    const found = this.known.get(key);
    if (found !== undefined) {
      added(stack.at(-1), found, isBranch);
    } else if (!open.has(key)) {
      open.add(key);
      stack.push(this.frame(key, ranges, isBranch));
    }
  }

  /** The values the references of a value paste, each a value of the file. */
  nestedOf(ranges: readonly Span[]): readonly (readonly Span[])[] {
    this.sizeOf(ranges);
    return this.nested.get(keyOf(ranges)) ?? [];
  }

  private frame(key: string, ranges: readonly Span[], isBranch: boolean): Frame {
    this.nested.set(key, []);
    const parts = valueParts(this.make, ranges);
    const isSyntax = isShellSyntax(this.make, ranges);
    return { key, parts, next: 0, length: 0, isSyntax, isBranched: false, isBranch };
  }
}

/**
 * Adds a pasted value's size and syntax to the value that pastes it; a branch (above) adds
 * none of its text, and its syntax makes the user branched.
 */
function added(frame: Frame | undefined, size: PasteSize, isBranch: boolean): void {
  if (frame === undefined) {
    return;
  }
  frame.isBranched ||= size.isBranched || (isBranch && size.isSyntax);
  if (!isBranch) {
    frame.length += size.length;
    frame.isSyntax ||= size.isSyntax;
  }
}
