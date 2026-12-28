import { appendAll } from "../list-append.js";
import type { CaseState } from "./case-clauses.js";
import type { PendingHeredoc } from "./heredoc-lines.js";
import { BACKTICK, DOLLAR } from "./shell-syntax.js";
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
  /** An array list holds words only, so no word in it is a reserved word, on any line. */
  readonly isWordList: boolean;
  /** The start of the word being read, or -1 between words. */
  wordStart: number;
  /** Whether the word so far is plain characters, so it may be a reserved word. */
  isPlain: boolean;
  /** Whether the word being read, or the next one, stands where a command name can. */
  isCommandStart: boolean;
  /** Whether the last word was a `for` where a command starts: `((` then opens `for ((…))`. */
  isAfterFor: boolean;
  readonly cases: CaseState[];
  readonly pending: PendingHeredoc[];
  /** After `<<` or `<<-`: the next word is the delimiter of a here-document. */
  delimiter: { readonly isTabStripped: boolean } | undefined;
}

/** A piece read up to one closing character: quotes, backquotes, `${…}`, a comment. */
export interface QuoteFrame {
  readonly type: "double" | "single" | "ansi" | "backquote" | "param" | "comment" | "heredoc";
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
  /**
   * Where the step at `pos` must stop: the scan's end or the start of the next hole, which no
   * escape, opener or operator may reach into (structure-scan.ts).
   */
  stop: number;
  pos: number;
  readonly stack: Frame[];
  readonly index: StructureIndex;
}

/** A new code frame opened at `opener`. */
export const codeFrame = (
  opener: number,
  isClosedByParen: boolean,
  isWordList = false,
): CodeFrame => ({
  type: "code",
  opener,
  isClosedByParen,
  isWordList,
  wordStart: -1,
  isPlain: true,
  isCommandStart: !isWordList,
  isAfterFor: false,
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

/** Whether `width` characters from `pos` lie before the step's stop. */
export const fits = (scanner: Scanner, pos: number, width: number): boolean =>
  pos + width <= scanner.stop;

/**
 * Closes the innermost frame with a close `width` characters wide at the scan's place. The
 * here-documents of a code frame that closes on their line (`x=$(cat <<EOF)`) have their bodies
 * after its line break, so the nearest code frame around it takes them.
 */
export function closeFrame(scanner: Scanner, width: number): Frame | undefined {
  const frame = scanner.stack.pop();
  scanner.pos += width;
  if (frame === undefined) {
    return frame;
  }
  scanner.index.close(frame.opener, scanner.pos);
  if (frame.type === "code" && frame.pending.length > 0) {
    const outer = scanner.stack.findLast((found): found is CodeFrame => found.type === "code");
    if (outer !== undefined) {
      appendAll(outer.pending, frame.pending);
    }
  }
  return frame;
}

const SUBST_OPEN = "$(";
const ARITH_OPEN = "$((";
const PARAM_OPEN = "${";
const PID_WIDTH = 2;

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
  if (text[pos + 1] === DOLLAR && fits(scanner, pos, PID_WIDTH)) {
    // `$$` is the shell's process ID, so its second `$` opens nothing: `$${x` is `$$` and `{x`.
    scanner.pos += PID_WIDTH;
  } else if (text.startsWith(ARITH_OPEN, pos) && fits(scanner, pos, ARITH_OPEN.length)) {
    openFrame(scanner, { type: "arith", opener: pos, depth: 0 }, OPENER.ARITH, ARITH_OPEN.length);
  } else if (text.startsWith(SUBST_OPEN, pos) && fits(scanner, pos, SUBST_OPEN.length)) {
    openFrame(scanner, codeFrame(pos, true), OPENER.SUBST, SUBST_OPEN.length);
  } else if (text.startsWith(PARAM_OPEN, pos) && fits(scanner, pos, PARAM_OPEN.length)) {
    openFrame(scanner, { type: "param", opener: pos }, OPENER.PARAM, PARAM_OPEN.length);
  } else {
    return false;
  }
  return true;
}
