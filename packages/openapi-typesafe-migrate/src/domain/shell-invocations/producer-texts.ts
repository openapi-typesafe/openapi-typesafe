import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { sourceOffset, sourceRange } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { escapeAt } from "./backslash-escapes.js";
import { decodedEscapes } from "./escaped-texts.js";
import {
  derivedScript,
  type ExpandedText,
  expandedParts,
  joinedWords,
  placeOf,
  type ScriptSpan,
  type ScriptText,
  type WrittenPiece,
  writtenText,
} from "./script-text.js";

/**
 * What a command writes to a second shell (ADR-048). The tool models `echo` and `printf` with
 * the options and formats bash gives them and no escapes: their text is the values of their
 * words after the first shell's quote removal, so a `$` that quotes kept literal is an
 * expansion of the second shell, and the first shell's expansions are holes. Anything else is
 * unread: the policy gives a step to each of its words that names an old package, never silence.
 */

/** A text that a command writes: modelled, with the Source spans of the words it comes from. */
export type Written =
  | { readonly kind: "text"; readonly text: ScriptSpan; readonly words: readonly Span[] }
  | { readonly kind: "unread"; readonly text: ScriptSpan };

/** A simple command that writes text: its span, lexed words and the same words for the roles. */
export interface WritingCommand {
  readonly script: ScriptText;
  readonly span: Span;
  readonly lexed: readonly LexedWord[];
  readonly words: ShellCommand;
}

/** The programs whose words are text they write, never a program they run. */
export const WRITERS: ReadonlySet<string> = new Set(["echo", "printf"]);
const ECHO_OPTIONS_RE = /^-[neE]+$/;
const ESCAPES_ON = "e";
const ESCAPES_OFF = "E";
const OPTION_RE = /^-./;
const BACKSLASH = "\\";
const END_OF_OPTIONS = "--";
const VARIABLE_OPTION = "-v";
const PRINTF = "printf";
const DIRECTIVE = "%s";
/** `%b`: the argument is written with its escapes decoded, as `echo -e` decodes them. */
const ESCAPED_DIRECTIVE = "%b";
const DIRECTIVES: ReadonlySet<string> = new Set([DIRECTIVE, ESCAPED_DIRECTIVE]);
const PERCENT = "%";
const LITERAL_PERCENT = "%%";
const NUL = "\u0000";
/** Plain text of a format, up to its next directive or escape. */
const FORMAT_TEXT_RE = /[^%\\]+/y;
/** A blank or line break that an escape writes: it parts words as written ones do. */
const WRITTEN_BLANK_RE = /^[ \t\n]$/;
const BLANK_RE = /[ \t]/;
/** `shopt -s xpg_echo`: bash's `echo` then reads escapes without `-e`. */
const XPG_ECHO = "xpg_echo";
const SHOPT_RE = /\bshopt\b/;

/**
 * Whether a text may turn escapes on for its `echo`s: it names `xpg_echo` and runs `shopt`.
 * Read loosely on purpose: with escapes on, an escape makes a text unread, which only adds steps.
 */
export const setsXpgEcho = (text: string): boolean =>
  text.includes(XPG_ECHO) && SHOPT_RE.test(text);

/** A span of a script, placed in the Source. */
export const textSpan = (script: ScriptText, local: Span): ScriptSpan => ({
  script,
  local,
  span: placeOf(script, local),
});

/** A hole of a script's text that feeds a sink of this kind: a run or data. */
export const sinkHole = (script: ScriptText, kind: "run" | "data") => (local: Span) => ({
  ...textSpan(script, local),
  sink: { kind },
});

/** The text of a command that the tool does not model. */
export const unreadOf = (command: WritingCommand): Written => ({
  kind: "unread",
  text: textSpan(command.script, command.span),
});

/** A modelled text, and the Source spans of the words that write it. */
function modelled(command: WritingCommand, expanded: ExpandedText, from: readonly LexedWord[]) {
  const derived = derivedScript(command.script, expanded, false);
  const text = textSpan(derived, { start: 0, end: derived.text.length });
  const words = from.map((word) => placeOf(command.script, word.span));
  return { kind: "text", text, words } as const;
}

/**
 * What `echo` writes: its words joined by spaces after its options. With escapes on (`-e`,
 * xpg_echo) a backslash makes it unread, as does an option that bash's `echo` has not.
 */
export function echoWritten(command: WritingCommand, program: number, isXpgEcho: boolean) {
  const { words, lexed } = command;
  let isEscaping = isXpgEcho;
  let first = program + 1;
  for (let word = words[first]?.value; word !== undefined && ECHO_OPTIONS_RE.test(word); ) {
    if (word.includes(ESCAPES_ON) || word.includes(ESCAPES_OFF)) {
      isEscaping = word.lastIndexOf(ESCAPES_ON) > word.lastIndexOf(ESCAPES_OFF);
    }
    first += 1;
    word = words[first]?.value;
  }
  const values = words.slice(first);
  if (OPTION_RE.test(values[0]?.value ?? "")) {
    return [unreadOf(command)];
  }
  const written = lexed.slice(first);
  if (written.length === 0) {
    return [];
  }
  const joined = joinedWords(command.script.text, written);
  const isEscaped = isEscaping && values.some((word) => word.value.includes(BACKSLASH));
  const whole = { start: 0, end: joined.derived.text.length };
  const text = isEscaped ? decodedEscapes(joined, [whole]) : joined;
  return text === undefined ? [unreadOf(command)] : [modelled(command, text, written)];
}

/** Where the format of a printf is, after its options; undefined for an option it has not. */
function formatIndex(words: ShellCommand, program: number): number | undefined {
  let index = program + 1;
  for (let word = words[index]?.value; word !== undefined; word = words[index]?.value) {
    if (word === END_OF_OPTIONS) {
      return index + 1;
    }
    if (word !== VARIABLE_OPTION) {
      return OPTION_RE.test(word) ? undefined : index;
    }
    index += 2;
  }
  return index;
}

/** Whether a printf writes into a variable (`printf -v x …`), which a later `eval` may run. */
export function writesVariable(words: ShellCommand, program: number): boolean {
  const format = formatIndex(words, program) ?? words.length;
  return words.slice(program + 1, format).some((word) => word.value === VARIABLE_OPTION);
}

/**
 * A piece of a printf format: text from `start` to `end` of its value, `%s`, or an escape or
 * `%%` with the one character bash writes for it (`decoded`).
 */
type FormatPiece = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly decoded?: string;
};

/**
 * The piece of a format at `at`, or undefined for one the tool does not model: a directive but
 * `%s`, or an escape that writes a NUL or more than one character.
 */
function formatPieceAt(format: string, at: number): FormatPiece | undefined {
  if (format[at] === PERCENT) {
    const text = format.slice(at, at + 2);
    const decoded = text === LITERAL_PERCENT ? PERCENT : undefined;
    return DIRECTIVES.has(text) || decoded !== undefined
      ? { start: at, end: at + 2, text, ...(decoded === undefined ? {} : { decoded }) }
      : undefined;
  }
  if (format[at] === BACKSLASH) {
    const decodedEscape = escapeAt(format, at, "printf-format");
    const text = format.slice(at, decodedEscape.next);
    if (decodedEscape.text === text) {
      return { start: at, end: decodedEscape.next, text };
    }
    const isOne = [...decodedEscape.text].length === 1 && decodedEscape.text.length === 1;
    return isOne && decodedEscape.text !== NUL
      ? { start: at, end: decodedEscape.next, text, decoded: decodedEscape.text }
      : undefined;
  }
  FORMAT_TEXT_RE.lastIndex = at;
  FORMAT_TEXT_RE.exec(format);
  return {
    start: at,
    end: FORMAT_TEXT_RE.lastIndex,
    text: format.slice(at, FORMAT_TEXT_RE.lastIndex),
  };
}

/** The pieces of a format, or undefined for a directive or escape the tool does not model. */
function formatPieces(format: string): FormatPiece[] | undefined {
  const pieces: FormatPiece[] = [];
  for (let at = 0; at < format.length; ) {
    const piece = formatPieceAt(format, at);
    if (piece === undefined) {
      return undefined;
    }
    pieces.push(piece);
    at = piece.end;
  }
  return pieces;
}

/** Whether a piece next to a `%s` keeps its value a word of its own: a blank, or nothing. */
function isSeparator(piece: FormatPiece | undefined, isBefore: boolean): boolean {
  if (piece === undefined) {
    return true;
  }
  if (piece.decoded !== undefined) {
    return WRITTEN_BLANK_RE.test(piece.decoded);
  }
  const char = isBefore ? piece.text.at(-1) : piece.text[0];
  return BLANK_RE.test(char ?? "");
}

/**
 * Whether each `%s` of a format writes its value as words of their own: a `%s` glued to text
 * (`openapi-typescript%s`) or to another value makes a word of two sources, which is unread.
 * A format used again for more arguments is glued at its ends too.
 */
function isWordAligned(pieces: readonly FormatPiece[], isRepeated: boolean): boolean {
  const [first, last] = [pieces[0], pieces.at(-1)];
  return pieces.every((piece, index) => {
    if (!DIRECTIVES.has(piece.text)) {
      return true;
    }
    const before = index > 0 ? pieces[index - 1] : isRepeated ? last : undefined;
    const after = index < pieces.length - 1 ? pieces[index + 1] : isRepeated ? first : undefined;
    return isSeparator(before, true) && isSeparator(after, false);
  });
}

/** The written pieces of a format's pieces, its `%s` filled with the next argument. */
function formatWritten(
  map: ExpandedText["derived"]["map"],
  piece: FormatPiece,
  next: () => LexedWord | undefined,
): WrittenPiece[] {
  if (DIRECTIVES.has(piece.text)) {
    const word = next();
    const isEscaped = piece.text === ESCAPED_DIRECTIVE;
    return word === undefined ? [] : [{ kind: "word", word, isEscaped }];
  }
  if (piece.decoded !== undefined) {
    return [{ kind: "char", char: piece.decoded, span: sourceRange(map, piece) }];
  }
  return Array.from({ length: piece.end - piece.start }, (_, index) => {
    const at = sourceOffset(map, piece.start + index);
    return { kind: "copy", span: { start: at, end: at + 1 } } as const;
  });
}

/**
 * What `printf` writes, for a format of `%s`, `\n`, `\t` and text: the format again for each
 * group of arguments, as bash writes it. Any other format or option is unread.
 */
export function printfWritten(command: WritingCommand, program: number): Written[] {
  const { script, words, lexed } = command;
  const index = formatIndex(words, program);
  const format = index === undefined ? undefined : lexed[index];
  if (index === undefined || format === undefined) {
    return index === undefined ? [unreadOf(command)] : [];
  }
  const value = expandedParts(script.text, format.parts, format.span.start);
  const pieces = formatPieces(value.derived.text);
  const values = lexed.slice(index + 1);
  const count = pieces?.filter((piece) => DIRECTIVES.has(piece.text)).length ?? 0;
  const groups = count === 0 ? 1 : Math.max(1, Math.ceil(values.length / count));
  if (pieces === undefined || value.holes.length > 0 || !isWordAligned(pieces, groups > 1)) {
    return [unreadOf(command)];
  }
  let used = 0;
  const next = (): LexedWord | undefined => values[used++];
  const written = Array.from({ length: groups }, () =>
    pieces.flatMap((piece) => formatWritten(value.derived.map, piece, next)),
  ).flat();
  const from = format.span.start;
  const text = writtenText(script.text, from, written);
  const decoded = text.escaped.length === 0 ? text : decodedEscapes(text, text.escaped);
  return decoded === undefined
    ? [unreadOf(command)]
    : [modelled(command, decoded, [format, ...values])];
}

/**
 * The words that `echo` or `printf` writes, joined as the shell joins them, for text the tool
 * does not model exactly (escapes, a format it has not): data that may run, read as a script.
 * printf's options and format are left out; echo's options are kept, as a leading word of the
 * text names no program.
 */
export function argumentText(command: WritingCommand, program: number): Written[] {
  const { words, lexed } = command;
  const isPrintf = words[program]?.value === PRINTF;
  const format = isPrintf ? (formatIndex(words, program) ?? words.length) : undefined;
  return joinedText(command, lexed.slice(format === undefined ? program + 1 : format + 1));
}

/** Words joined as the shell joins them after quote removal (`"${a[*]}"`, echo's words). */
export function joinedText(command: WritingCommand, written: readonly LexedWord[]): Written[] {
  return written.length === 0
    ? []
    : [modelled(command, joinedWords(command.script.text, written), written)];
}
