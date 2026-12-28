import { appendAll } from "./list-append.js";
import { rawStructure } from "./raw-word-structure.js";
import { OPENER } from "./shell-lexer/structure-index.js";
import type { Span } from "./source/span.js";

/**
 * The parameter expansions of a word that give a word of their own when the variable is unset or
 * empty (POSIX 2.6.2): `${GEN:-npx openapi-typescript}`, `${GEN:=…}`, and when it is set:
 * `${GEN:+…}`. That word is command text as written, the common "overridable command" idiom, so
 * it is read as a command line where it is written. The value is the variable's or that word,
 * which only the shell knows.
 */

/** How an expansion uses its word: instead of an unset variable, as its value too, or if set. */
export type ExpansionUse = "default" | "assign" | "alternative";

/** An expansion with a word: the variable, how it uses the word, the word and where it is. */
export interface WordExpansion {
  readonly name: string;
  readonly use: ExpansionUse;
  /** Whether a `:` makes the word count for an empty variable too (`${GEN:-x}`). */
  readonly isNullTest: boolean;
  /** The word as written, between the operator and the closing brace. */
  readonly text: string;
  /** The offset of `text` in the text that was scanned. */
  readonly start: number;
  /** The offsets of the whole expansion, `${` to `}`. */
  readonly expansionStart: number;
  readonly expansionEnd: number;
}

/** `${NAME`, then an operator with a word: `-`, `=`, `+`, each also with `:` before it. */
const EXPANSION_HEAD_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*):?([-=+])/y;
const USES: Readonly<Record<string, ExpansionUse>> = {
  "-": "default",
  "=": "assign",
  "+": "alternative",
};

/** The expansion with a word that a closed parameter part is, or undefined for another one. */
function expansionAt(text: string, { start, end }: Span): WordExpansion | undefined {
  // A sticky match at `start`: matching a copy of the rest of the text costs its length each time.
  EXPANSION_HEAD_RE.lastIndex = start;
  const head = EXPANSION_HEAD_RE.exec(text);
  if (head === null) {
    return undefined;
  }
  const wordStart = start + head[0].length;
  return {
    name: head[1] as string,
    use: USES[head[2] as string] as ExpansionUse,
    isNullTest: head[0].endsWith(`:${head[2]}`),
    text: text.slice(wordStart, end - 1),
    start: wordStart,
    expansionStart: start,
    expansionEnd: end,
  };
}

/**
 * The expansions with a word in a word as written, outside single quotes (where `$` is a
 * character), in double quotes and substitutions too, as the shared lexer's structure scan
 * finds them. The ones nested in the word of an expansion are found when that word is read as
 * commands.
 */
export function wordExpansions(raw: string): WordExpansion[] {
  const index = rawStructure(raw);
  const found: WordExpansion[] = [];
  for (let at = 0; at < raw.length; ) {
    const kind = index.kindAt(at);
    const isParam = kind === OPENER.PARAM && raw.startsWith(PARAMETER_OPEN, at);
    const span = { start: at, end: index.endAt(at) };
    const expansion = isParam && index.isClosedAt(at) ? expansionAt(raw, span) : undefined;
    appendAll(found, expansion === undefined ? [] : [expansion]);
    at = SKIPPED.has(kind) || expansion !== undefined ? span.end : at + 1;
  }
  return found;
}

/** The pieces whose text holds no expansion the shell reads: quotes of literal text, holes. */
const SKIPPED: ReadonlySet<number> = new Set([
  OPENER.SINGLE_QUOTE,
  OPENER.ANSI_C_QUOTE,
  OPENER.HOLE,
]);
const PARAMETER_OPEN = "${";
const DOUBLE_QUOTE = '"';

/** The expansion that is a whole word, also in double quotes: `${GEN:-…}`, `"${GEN:-…}"`. */
export function wholeWordExpansion(raw: string): WordExpansion | undefined {
  const isQuoted = raw.length > 1 && raw.startsWith(DOUBLE_QUOTE) && raw.endsWith(DOUBLE_QUOTE);
  const inner = isQuoted ? 1 : 0;
  const [expansion] = wordExpansions(raw);
  const isWhole =
    expansion?.expansionStart === inner && expansion.expansionEnd === raw.length - inner;
  return isWhole ? expansion : undefined;
}
