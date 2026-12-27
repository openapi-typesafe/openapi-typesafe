import { GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { lexShell, wordsOf } from "../../src/domain/shell-lexer/shell-lexer.js";
import { wordPieces } from "../../src/domain/shell-policy/word-pieces.js";
import { allParts } from "./word-part-lists.js";

/**
 * Keys of the step 2 rules of intended-differences.ts that read the parts of the words of a
 * shell text. They are keys only: the oracle check of checked-changes.ts runs bash on the text.
 */

const GENERATOR_NAME_RE = /openapi-/;
const QUOTED_EXPANSION_RE = /[$`]/;
const ESCAPED_DOLLAR = "\\$";
/** A `$` that a backslash keeps literal. */
const LITERAL_DOLLAR_RE = /\\\$/;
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
 * Whether each new step word (`words`) is in text that a producer writes into a second shell (a
 * pipe into a shell, a substitution that eval or `sh -c` runs), read as a script or as Unread,
 * or in data that may run (the fallback): keyed to the words, so a step on text that reaches no
 * shell stays unexplained.
 */
export function reachesSecondShell(text: string, words: readonly string[]): boolean {
  const found = findInvocations(text);
  const texts = [...found.writers, ...found.data];
  const spans = [...texts.map((written) => written.span), ...found.anchors];
  const reached = spans.map(({ start, end }) => text.slice(start, end));
  return (
    words.length > 0 &&
    words.every((word) => reached.some((part) => part.includes(word) || word.includes(part)))
  );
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

/**
 * Whether a lost name has a `$` that quotes or an escape keep literal in its shell text: a step
 * word of rc.16 with `\\$`, or a quoted generator word with a `$` in it (the key of the rule that
 * quotes keep a `$` literal, for scripts and recipes alike). The scripts of a fuzz case are its
 * shell texts (the `RUN` lines of a Dockerfile), which the file's text is not.
 */
export const keepsDollarLiteral = (change: {
  readonly new: string;
  readonly oldWords: readonly string[];
  readonly text: string;
  readonly scripts?: readonly string[] | undefined;
}): boolean =>
  change.new === "nothing" &&
  (change.oldWords.some((word) => LITERAL_DOLLAR_RE.test(word)) ||
    [change.text, ...(change.scripts ?? [])].some(hasLiteralQuotedExpansion));

const CARRIAGE_RETURN_RE = /\r/g;

/**
 * Whether a step word writes the generator's name in pieces that the shell joins: quotes, an
 * escape, a line continuation or the escapes of `$'…'` (`open"api-typescript"`, a `\` before
 * a line break inside the name). No run of its text holds the name, and no expansion
 * fills a piece: the joined value is the name.
 */
export function joinsGeneratorName(word: string): boolean {
  if (word.includes(GENERATOR_COMMAND)) {
    return false;
  }
  return joinedValue(word)?.includes(GENERATOR_COMMAND) === true;
}

/**
 * The value the shell joins from a word's pieces after quote removal and the escapes of `$'…'`
 * (`$'\x6fpenapi-typescript'@1` is `openapi-typescript@1`), or undefined when an expansion
 * fills a piece.
 */
export function joinedValue(word: string): string | undefined {
  const [lexed] = wordsOf(lexShell({ text: word }).tokens);
  const pieces = lexed === undefined ? [] : wordPieces(word, lexed.parts);
  if (!pieces.every((piece) => piece.kind === "text")) {
    return undefined;
  }
  return pieces
    .map((piece) => (piece.kind === "text" ? piece.text : ""))
    .join("")
    .replace(CARRIAGE_RETURN_RE, "");
}
