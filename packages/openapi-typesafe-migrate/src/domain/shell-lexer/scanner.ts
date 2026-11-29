import type { CaseState } from "./case-clauses.js";
import type { PendingHeredoc } from "./heredoc-lines.js";
import { OPENER, type OpenerKind, type StructureIndex } from "./structure-index.js";

/**
 * The state of the structure scan (structure-scan.ts): one stack of frames, each the piece the
 * scan is inside of. Every step reads at least one character and moves forward, so the scan
 * reads each character once.
 */

/** Where commands are read: the whole text, a `$(…)`, a subshell, an array list. */
export interface CodeFrame {
  readonly type: "code";
  readonly opener: number;
  /** Whether a `)` closes this frame (all but the frame of the whole text). */
  readonly isClosedByParen: boolean;
  /** The start of the word being read, or -1 between words. */
  wordStart: number;
  /** Whether the word so far is plain characters, so it may be a reserved word. */
  isPlain: boolean;
  /** Whether the word being read, or the next one, stands where a command name can. */
  isCommandStart: boolean;
  readonly cases: CaseState[];
  readonly pending: PendingHeredoc[];
  /** After `<<` or `<<-`: the next word is the delimiter of a here-document. */
  delimiter: { readonly isTabStripped: boolean } | undefined;
}

/** A piece read up to one closing character: quotes, backquotes, `${…}`, a comment. */
export interface QuoteFrame {
  readonly type: "double" | "single" | "ansi" | "backquote" | "param" | "comment";
  readonly opener: number;
}

/** `$((…))`, with the parentheses opened inside it. */
export interface ArithFrame {
  readonly type: "arith";
  readonly opener: number;
  depth: number;
}

export type Frame = CodeFrame | QuoteFrame | ArithFrame;

export interface Scanner {
  readonly text: string;
  readonly end: number;
  pos: number;
  readonly stack: Frame[];
  readonly index: StructureIndex;
}

/** A new code frame opened at `opener`. */
export const codeFrame = (opener: number, isClosedByParen: boolean): CodeFrame => ({
  type: "code",
  opener,
  isClosedByParen,
  wordStart: -1,
  isPlain: true,
  isCommandStart: true,
  cases: [],
  pending: [],
  delimiter: undefined,
});

/** Opens `frame` at the scan's place as a piece of `kind`, `width` characters wide. */
export function openFrame(scanner: Scanner, frame: Frame, kind: OpenerKind, width: number): void {
  scanner.index.record(scanner.pos, kind);
  scanner.stack.push(frame);
  scanner.pos += width;
}

/** Closes the innermost frame with a close `width` characters wide at the scan's place. */
export function closeFrame(scanner: Scanner, width: number): Frame | undefined {
  const frame = scanner.stack.pop();
  scanner.pos += width;
  if (frame !== undefined) {
    scanner.index.close(frame.opener, scanner.pos);
  }
  return frame;
}

const DOLLAR = "$";
const BACKTICK = "`";
const SUBST_OPEN = "$(";
const ARITH_OPEN = "$((";
const PARAM_OPEN = "${";

/**
 * Opens the expansion at the scan's place, if one is there: `$((`, `$(`, `${` or a backquote.
 * They open the same way in code, in double quotes, in `${…}` and in `$((…))`.
 */
export function openExpansion(scanner: Scanner): boolean {
  const { text, pos } = scanner;
  const char = text[pos];
  if (char === BACKTICK) {
    openFrame(scanner, { type: "backquote", opener: pos }, OPENER.BACKQUOTE, 1);
    return true;
  }
  if (char !== DOLLAR) {
    return false;
  }
  if (text.startsWith(ARITH_OPEN, pos) && pos + ARITH_OPEN.length <= scanner.end) {
    openFrame(scanner, { type: "arith", opener: pos, depth: 0 }, OPENER.ARITH, ARITH_OPEN.length);
  } else if (text.startsWith(SUBST_OPEN, pos) && pos + SUBST_OPEN.length <= scanner.end) {
    openFrame(scanner, codeFrame(pos, true), OPENER.SUBST, SUBST_OPEN.length);
  } else if (text.startsWith(PARAM_OPEN, pos) && pos + PARAM_OPEN.length <= scanner.end) {
    openFrame(scanner, { type: "param", opener: pos }, OPENER.PARAM, PARAM_OPEN.length);
  } else {
    return false;
  }
  return true;
}
