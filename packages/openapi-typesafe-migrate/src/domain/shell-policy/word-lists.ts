import { lexShell, wordsOf } from "../shell-lexer/shell-lexer.js";
import { braceAlternatives, hasExpansion } from "./word-pieces.js";

/** The words that the shell itself makes of one written word: brace lists and file patterns. */

const BRACE_OPEN = "{";
/**
 * What makes a pattern of several files: `*`, or a sequence (`{1..3}`). A `?` or `[…]` is left
 * out: it is mostly the query of a URL or a folder of a router (`app/[locale]/api.yaml`).
 */
const FILE_LIST_RE = /\*|\{\w+\.\.\w+/;
/** A URL names no file, so the shell leaves its `*` as it is. */
const URL_SCHEME = "://";

/** The parts of a word as the shell reads it, or none where it is not one word. */
const partsOf = (raw: string) => wordsOf(lexShell({ text: raw }).tokens)[0]?.parts ?? [];

/** The words that bash makes of the first brace list of a plain word (`{a,b}.yaml`), or none. */
export function braceFields(raw: string): string[] {
  if (!raw.includes(BRACE_OPEN)) {
    return [];
  }
  const { words } = braceAlternatives(raw, partsOf(raw));
  return words.some(hasExpansion)
    ? []
    : words.map((pieces) => pieces.map((one) => (one.kind === "text" ? one.text : "")).join(""));
}

/** Whether the shell replaces a word by the files it matches, which may be several. */
export const isFileList = (raw: string): boolean =>
  FILE_LIST_RE.test(raw) &&
  !raw.includes(URL_SCHEME) &&
  partsOf(raw).some(
    ({ kind, span }) => kind === "literal" && FILE_LIST_RE.test(raw.slice(span.start, span.end)),
  );
