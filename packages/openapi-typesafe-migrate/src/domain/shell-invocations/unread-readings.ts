import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { Unread, UnreadReason } from "../shell-parser/shell-ast.js";
import type { Span } from "../source/span.js";
import { readOnAfter } from "./array-list-errors.js";
import type { ReadTokens } from "./derived-readings.js";
import type { Found, Reading } from "./found-invocations.js";
import { holesWithin, placeOf } from "./script-text.js";

/** Lists a span of a reading as unread, for the policy to give it a step. */
export function addUnread(found: Found, reading: Reading, span: Span, reason: UnreadReason): void {
  const text = reading.script.text.slice(span.start, span.end);
  const { script } = reading;
  found.unread.push({ script, local: span, span: placeOf(script, span), text, reason });
}

/**
 * Lists the text bash does not run as unread. After an operator in an array list bash runs the
 * next lines (array-list-errors.ts): they are lexed again and read as a script of their own,
 * one level deeper, so a chain of such errors is bounded by the depth limit.
 */
export function visitUnread(
  found: Found,
  reading: Reading,
  unread: Unread,
  readTokens: ReadTokens,
): void {
  const resume = readOnAfter(reading.script.text, reading.lexed, unread);
  if (resume === undefined) {
    addUnread(found, reading, unread.span, unread.reason);
    return;
  }
  addUnread(found, reading, { start: unread.span.start, end: resume }, unread.reason);
  const rest = { start: resume, end: unread.span.end };
  const holes = holesWithin(reading.script, rest);
  const lexed = lexShell({ text: reading.script.text, span: rest, holes });
  readTokens(found, { ...reading, lexed, depth: reading.depth + 1 }, lexed.tokens, rest);
}
