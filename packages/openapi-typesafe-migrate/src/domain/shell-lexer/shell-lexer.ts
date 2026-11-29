import { shellTokens } from "./shell-tokens.js";
import type { StructureIndex } from "./structure-index.js";
import { type ScanInput, scanStructure } from "./structure-scan.js";
import type { LexedWord, ShellToken, WordPart } from "./word-parts.js";

/**
 * The shell lexer of ADR-048: the structure scan (pass 1) and the tokens of the whole text
 * (pass 2). A reader reads the script of a nested part with `nestedTokens` on the same index,
 * once, so the whole work stays linear in the text.
 */

/** A lexed text: its structure index and its tokens. */
export interface LexedScript {
  readonly index: StructureIndex;
  readonly tokens: readonly ShellToken[];
}

/** Lexes a shell text, or a span of one with its holes. */
export function lexShell(input: ScanInput): LexedScript {
  const index = scanStructure(input);
  const span = input.span ?? { start: 0, end: input.text.length };
  return { index, tokens: shellTokens(index, span) };
}

/** The parts whose body is a script of the same text: `$(…)`, `<(…)` and array lists. */
type ScriptPart = Extract<WordPart, { kind: "subst" | "array-list" }>;

/** The tokens of the script inside a substitution or array list of a lexed text. */
export const nestedTokens = (script: LexedScript, part: ScriptPart): ShellToken[] =>
  shellTokens(script.index, part.body);

/** The words of a list of tokens. */
export const wordsOf = (tokens: readonly ShellToken[]): LexedWord[] =>
  tokens.filter((token): token is LexedWord => token.kind === "word");
