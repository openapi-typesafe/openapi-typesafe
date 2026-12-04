import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { ShellToken } from "../shell-lexer/word-parts.js";
import { NestedSyntax } from "../shell-parser/nested-syntax.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { Span } from "../source/span.js";
import {
  emptyFound,
  type FoundInvocations,
  foundInvocations,
  readTokens,
  type UnreadText,
} from "./invocation-finder.js";
import { holesWithin } from "./script-text.js";

const LINE_BREAK = "\n";
const ARRAY_LIST = "array-list";
const LINE_BREAK_RE = /\n/g;

/**
 * The ends of the lines inside a word with an array list (`A=(x` and the lines after it). An
 * operator in the list is a syntax error after which bash drops that line, its here-documents
 * too, and runs the next lines (bash 5.3): so each line of the list is read alone, never as
 * one word, nor as the body of a here-document that the dropped line opens.
 */
function listLineEnds(text: string, token: ShellToken): number[] {
  if (token.kind !== "word" || !token.parts.some((part) => part.kind === ARRAY_LIST)) {
    return [];
  }
  const { start, end } = token.span;
  return [...text.slice(start, end).matchAll(LINE_BREAK_RE)].map(
    (found) => start + found.index + 1,
  );
}

/** The spans of the lines of a span: each to its line break, with the here-documents after it. */
function lineSpans(text: string, tokens: readonly ShellToken[], span: Span): Span[] {
  const lines: Span[] = [];
  let start = span.start;
  tokens.forEach((token, index) => {
    for (const end of listLineEnds(text, token)) {
      lines.push({ start, end });
      start = end;
    }
    const next = tokens[index + 1];
    const isLineEnd = token.kind === "operator" && token.operator === LINE_BREAK;
    if ((isLineEnd && next?.kind !== "heredoc-bodies") || token.kind === "heredoc-bodies") {
      lines.push({ start, end: token.span.end });
      start = token.span.end;
    }
  });
  return start < span.end ? [...lines, { start, end: span.end }] : lines;
}

/**
 * Reads text after a syntax error line by line, as if bash ran each line: the policy decides
 * the commands of each line that parses alone as it decides commands bash runs, and gives them
 * steps, since bash runs none of it. A line that does not parse alone stays unread, as does
 * text past the depth limit.
 */
export function rereadUnread(unread: readonly UnreadText[], isXpgEcho: boolean): FoundInvocations {
  const found = emptyFound(isXpgEcho);
  for (const text of unread) {
    if (text.reason !== "syntax") {
      found.unread.push(text);
      continue;
    }
    const { script, local } = text;
    const syntax = new NestedSyntax(script.text, parseShell);
    const all = lexShell({ text: script.text, span: local, holes: holesWithin(script, local) });
    for (const line of lineSpans(script.text, all.tokens, local)) {
      const lexed = lexShell({ text: script.text, span: line, holes: holesWithin(script, line) });
      readTokens(found, { script, lexed, depth: 0, syntax }, lexed.tokens, line);
    }
  }
  return foundInvocations(found);
}
