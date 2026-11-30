import { parse } from "unbash";
import type { ShellToken } from "../../src/domain/shell-lexer/word-parts.js";

/**
 * unbash, a shell parser, as the oracle of word boundaries (ADR-048): the words it finds in a
 * text, and the words of the lexer that only a parser tells apart from others.
 */

/** Words that a parser reads as syntax: reserved words (POSIX 2.4) and the braces of a group. */
const PARSER_WORDS: ReadonlySet<string> = new Set(
  "if then else elif fi case in esac do done while until for function select ! { } [[ ]] time coproc".split(
    " ",
  ),
);
const REDIRECTION_RE = /^[<>]/;
const IO_NUMBER_RE = /^\d+$/;
const TIME_POSIX_FORMAT = "-p";

/** The spans (`start:end`) of the words that unbash finds, or undefined when it cannot parse. */
export function unbashWords(text: string): string[] | undefined {
  let script: ReturnType<typeof parse>;
  try {
    script = parse(text);
  } catch {
    return undefined;
  }
  // A text that unbash cannot parse gives words up to its error only.
  if ((script.errors ?? []).length > 0) {
    return undefined;
  }
  const spans: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (typeof node === "object" && node !== null) {
      const { type, pos, end } = node as { type?: string; pos?: number; end?: number };
      if (type === "Word" || type === "Assignment" || type === "HereDocDelimiter") {
        spans.push(`${pos}:${end}`);
      }
      for (const [key, value] of Object.entries(node)) {
        if (key !== "parts" && type !== "Assignment") {
          visit(value);
        }
      }
    }
  };
  visit(script);
  return spans;
}

/** Whether the lexer word at `index` of `tokens` is one that only a parser tells apart. */
export function isParserWord(text: string, tokens: readonly ShellToken[], index: number): boolean {
  const token = tokens[index];
  const next = tokens[index + 1];
  const word = token === undefined ? "" : text.slice(token.span.start, token.span.end);
  const isIoNumber =
    IO_NUMBER_RE.test(word) &&
    next?.kind === "operator" &&
    next.span.start === token?.span.end &&
    REDIRECTION_RE.test(next.operator);
  const previous = tokens[index - 1];
  const isTimeFormat =
    word === TIME_POSIX_FORMAT &&
    previous?.kind === "word" &&
    text.slice(previous.span.start, previous.span.end) === "time";
  return PARSER_WORDS.has(word) || isIoNumber || isTimeFormat || isArithmeticCommand(word, token);
}

/** Whether a word is bash's arithmetic command `((…))`, which a parser reads as no word. */
const isArithmeticCommand = (word: string, token: ShellToken | undefined): boolean =>
  word.startsWith("((") &&
  token?.kind === "word" &&
  token.parts.length === 1 &&
  token.parts[0]?.kind === "arith";
