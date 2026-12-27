import { lexShell } from "../../src/domain/shell-lexer/shell-lexer.js";
import type { WordPart } from "../../src/domain/shell-lexer/word-parts.js";
import { keepsDollarLiteral } from "./script-word-keys.js";
import { allParts } from "./word-part-lists.js";

/**
 * Keys of the make rules of intended-differences.ts, each keyed to the lines it explains. They
 * are keys only: the oracle check of checked-changes.ts runs make and bash on the text.
 */

const RECIPE_PREFIX = "\t";
export const MAKEFILE_RE = /(?:^|\/)(?:GNUmakefile|[Mm]akefile)$|\.mk$/;
const MAKE_KINDS: ReadonlySet<string | undefined> = new Set([
  "recipe",
  "oneshell",
  "eval",
  "nested",
  "define",
]);
const RECIPE_LINE_RE = /^\t(.*)$/gm;
const DOLLARS_RE = /\$+/g;

const isUnclosedQuote = (part: WordPart): boolean =>
  (part.kind === "single-quoted" || part.kind === "double-quoted") && !part.isClosed;

/** A recipe line of a justfile: just takes any indentation, and runs each line on its own. */
export const JUST_RECIPE_LINE_RE = /^[ \t]+\S/;
const MAKE_RECIPE_LINE_RE = new RegExp(`^${RECIPE_PREFIX}`);

/**
 * Whether a recipe line has a quote that the shell lexer sees never close (`echo don't`): a
 * quote that a double-quoted word holds (`echo "it's"`) is a character, not a quote.
 */
export function hasUnclosedQuoteRecipe(text: string, recipeLine = MAKE_RECIPE_LINE_RE): boolean {
  return text.split("\n").some((line) => {
    if (!recipeLine.test(line)) {
      return false;
    }
    return lexShell({ text: line }).tokens.some(
      (token) => token.kind === "word" && allParts(token.parts).some(isUnclosedQuote),
    );
  });
}

/**
 * Whether a lost report of a Makefile keeps a `$` literal in quotes, as `keepsDollarLiteral`
 * says for a script: tested on each recipe line, which make runs in a shell of its own and step
 * 2 reads as a script, each run of `$` that make and its evals turn into one `$` written as one.
 */
export function keepsRecipeDollarLiteral(
  change: Parameters<typeof keepsDollarLiteral>[0] & {
    readonly kind?: string | undefined;
    readonly path: string;
  },
): boolean {
  const isMakefile =
    MAKE_KINDS.has(change.kind) || (change.kind === undefined && MAKEFILE_RE.test(change.path));
  const lines = [...change.text.matchAll(RECIPE_LINE_RE)].map(
    (line) => `${(line[1] ?? "").replace(DOLLARS_RE, "$")}\n`,
  );
  return isMakefile && lines.some((text) => keepsDollarLiteral({ ...change, text }));
}
