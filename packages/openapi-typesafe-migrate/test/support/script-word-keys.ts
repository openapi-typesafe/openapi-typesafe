import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { allParts } from "./word-part-lists.js";

/**
 * Keys of the step 2 rules of intended-differences.ts that read the parts of the words of a
 * shell text. They are keys only: the oracle check of checked-changes.ts runs bash on the text.
 */

const GENERATOR_NAME_RE = /openapi-/;
const QUOTED_EXPANSION_RE = /[$`]/;
const ESCAPED_DOLLAR = "\\$";
/** A double quote glued to an old name: in single quotes it is a character of the name. */
const QUOTE_GLUED_NAME_RE = /openapi-[\w-]*"|"openapi-/;

/**
 * Whether a word that names the generator has single quotes, which this shell takes off, with a
 * `$` or backquote in them, or an escaped `\$`: no layer outside fills it, so the `$` is
 * literal. A hole in single quotes (an expansion of a shell outside, `sh -c "npx 'a$V'"`) is no
 * such quote.
 */
export function hasLiteralQuotedExpansion(text: string): boolean {
  return findInvocations(text).invocations.some(({ script, lexed }) =>
    lexed.some(
      (word) =>
        GENERATOR_NAME_RE.test(script.text.slice(word.span.start, word.span.end)) &&
        allParts(word.parts).some(
          (part) =>
            (part.kind === "single-quoted" &&
              part.holes.length === 0 &&
              QUOTED_EXPANSION_RE.test(script.text.slice(part.body.start, part.body.end))) ||
            (part.kind === "escape" && script.text.startsWith(ESCAPED_DOLLAR, part.span.start)),
        ),
    ),
  );
}

/**
 * Whether a producer writes text into a second shell (a pipe into a shell, a substitution that
 * eval or `sh -c` runs), read as a script or as Unread, or data that may run (the fallback).
 */
export function reachesSecondShell(text: string): boolean {
  const found = findInvocations(text);
  return found.writers.length > 0 || found.anchors.length > 0 || found.data.length > 0;
}

/**
 * Whether double quotes hold a single quote in a word that names an old package, and hold a
 * word that the old reader decided (`oldWords`): in double quotes it is a character
 * (`"$V''/openapi-fetch"`), so the folder is not only an expansion.
 */
export const hasSingleQuoteInDoubleQuotes = (text: string, oldWords: readonly string[]): boolean =>
  findInvocations(text).invocations.some(({ script, lexed }) =>
    lexed.some(
      (word) =>
        GENERATOR_NAME_RE.test(script.text.slice(word.span.start, word.span.end)) &&
        allParts(word.parts).some((part) => {
          const inside = script.text.slice(part.span.start, part.span.end).slice(1, -1);
          const isOld = oldWords.some((old) => old.length > 0 && inside.includes(old));
          return part.kind === "double-quoted" && inside.includes("'") && isOld;
        }),
    ),
  );

/**
 * Whether single quotes that this shell takes off hold a double quote glued to the name: the
 * quote is a character of the name there, so the name is no bin name.
 */
export const hasQuoteInSingleQuotes = (text: string): boolean =>
  findInvocations(text).invocations.some(({ script, lexed }) =>
    lexed.some((word) =>
      allParts(word.parts).some(
        (part) =>
          part.kind === "single-quoted" &&
          QUOTE_GLUED_NAME_RE.test(script.text.slice(part.body.start, part.body.end)),
      ),
    ),
  );
