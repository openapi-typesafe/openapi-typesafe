import type { Span } from "../source/span.js";

/**
 * The parts of a shell word (ADR-048): what each piece of the word is, with its span in the
 * Source. Glue between a name and an expansion is a fact about neighbouring parts; a hole that
 * another tool fills is a part like any other, so no character is ever replaced.
 */

/** Characters that stand for themselves: `npx`, `a.yaml`, `/opt/bin/`. */
export interface LiteralPart {
  readonly kind: "literal";
  readonly span: Span;
}

/** A backslash and the character it escapes (`\$`), or a removed `\` line break in quotes. */
export interface EscapePart {
  readonly kind: "escape";
  readonly span: Span;
}

/** `'…'`, or bash's `$'…'` with backslash escapes (`isAnsiC`). */
export interface SingleQuotedPart {
  readonly kind: "single-quoted";
  readonly span: Span;
  readonly body: Span;
  readonly isAnsiC: boolean;
  readonly isClosed: boolean;
  /** The holes in its body: make or just fill them before the shell reads the quotes. */
  readonly holes: readonly HolePart[];
}

/** `"…"` (or `$"…"`), with the parts inside it. */
export interface DoubleQuotedPart {
  readonly kind: "double-quoted";
  readonly span: Span;
  readonly body: Span;
  readonly parts: readonly WordPart[];
  readonly isClosed: boolean;
}

/** A parameter: `$NAME`, `$1`, `$@`, or `${…}` (whose word the parser reads). */
export interface ParamPart {
  readonly kind: "param";
  readonly span: Span;
  readonly body: Span;
  readonly isClosed: boolean;
}

/** A command substitution `$(…)`, or a process substitution `<(…)` / `>(…)`. */
export interface SubstPart {
  readonly kind: "subst";
  readonly span: Span;
  readonly body: Span;
  readonly isProcess: boolean;
  readonly isClosed: boolean;
}

/** An arithmetic expansion `$((…))`. */
export interface ArithPart {
  readonly kind: "arith";
  readonly span: Span;
  readonly body: Span;
  readonly isClosed: boolean;
}

/** A backquoted command substitution; its script is a derived text (backquote-scripts.ts). */
export interface BackquotePart {
  readonly kind: "backquote";
  readonly span: Span;
  readonly body: Span;
  readonly isClosed: boolean;
  /** Inside double quotes a backslash escapes `"` in its body too (POSIX 2.6.3). */
  readonly isInDoubleQuotes: boolean;
}

/** The `(…)` list of an array assignment `NAME=(…)`. */
export interface ArrayListPart {
  readonly kind: "array-list";
  readonly span: Span;
  readonly body: Span;
  readonly isClosed: boolean;
  /** The holes in the list: its words are read as a command line, with them in it. */
  readonly holes: readonly HolePart[];
}

/** A span that another tool fills before the shell reads it: a make reference, `{{ }}`. */
export interface HolePart {
  readonly kind: "hole";
  readonly span: Span;
}

export type WordPart =
  | LiteralPart
  | EscapePart
  | SingleQuotedPart
  | DoubleQuotedPart
  | ParamPart
  | SubstPart
  | ArithPart
  | BackquotePart
  | ArrayListPart
  | HolePart;

/** A word: its parts, in order, and its span from the first part's start to the last's end. */
export interface LexedWord {
  readonly kind: "word";
  readonly span: Span;
  readonly parts: readonly WordPart[];
}

/** An operator between words: `;`, `&&`, `|`, `(`, `)`, `<<`, a line break. */
export interface OperatorToken {
  readonly kind: "operator";
  readonly span: Span;
  readonly operator: string;
}

/** The bodies of the here-documents of the line before them, which are data. */
export interface HeredocBodiesToken {
  readonly kind: "heredoc-bodies";
  readonly span: Span;
  readonly isClosed: boolean;
  /** The holes in the bodies, which make or just fill before the shell reads them. */
  readonly holes: readonly HolePart[];
}

export type ShellToken = LexedWord | OperatorToken | HeredocBodiesToken;
