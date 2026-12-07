import type { Finding } from "../argument-findings.js";
import type { FileVariables } from "../file-variables.js";
import { GENERATOR_VALUE_OPTIONS } from "../package-names.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenSpanOf } from "../word-places.js";

/**
 * A word of the generator's argv that is one variable as a whole (`$FLAGS`, `"${FLAGS}"`,
 * `$(OPENAPI_FLAGS)`, `{{flags}}`, `${{ env.FLAGS }}`, `$(cat flags)`) may hold old flags. When
 * the file gives it no value, the tool cannot prove it safe (ADR-048, item 6), so it blocks the
 * rename like a variable of known old flags. A positional parameter (`$1`, `"$@"`, `$(1)`) is a
 * caller's words: shell-callers.ts gives its step.
 */
const WHOLE_VARIABLE_RE =
  /^"?(?:\$[A-Za-z_]\w*|\$\{[A-Za-z_][^}]*\}|\$\((?!\d+\))[^()]*\)|\$?\{\{[^}]*\}\})"?$/;

const OPTION_PREFIX = "-";

/** An expansion in a variable's value: its text comes from elsewhere (`FLAGS="$1"`). */
const EXPANSION_RE = /\$|\{\{/;

/** Whether the file gives a word's variable no value that the tool reads, or one it fills later. */
function isUnknown(word: ShellWord, variables: FileVariables): boolean {
  if (variables.holeValuesAt?.(word) !== undefined) {
    return false;
  }
  const reference = variables.referenceAt(word);
  return reference === undefined || EXPANSION_RE.test(reference.value);
}

/**
 * The words after the generator that block its rename because they may hold old flags: a whole
 * unknown variable that is neither the value of an option that takes one (`-o $OUT`) nor the
 * first word that is no option, the spec (`openapi-typescript $SPEC -o x.ts`).
 */
function unknownFlagWords(argumentWords: readonly ShellWord[], variables: FileVariables) {
  let isValue = false;
  let isSpecSeen = false;
  const found: Finding[] = [];
  for (const word of argumentWords) {
    const isOption = word.value.startsWith(OPTION_PREFIX);
    const isFree = !isValue && !isOption && isSpecSeen;
    if (isFree && WHOLE_VARIABLE_RE.test(word.raw) && isUnknown(word, variables)) {
      found.push({ offset: word.start, blockerSpan: writtenSpanOf(word) });
    }
    isSpecSeen ||= !isValue && !isOption;
    isValue = GENERATOR_VALUE_OPTIONS.has(word.value);
  }
  return found;
}

/** The findings of the generator's arguments with the unknown words that block, in text order. */
export const withUnknownFlagWords = (
  found: readonly Finding[],
  argumentWords: readonly ShellWord[],
  variables: FileVariables,
): Finding[] =>
  [...found, ...unknownFlagWords(argumentWords, variables)].sort(
    (one, other) => one.offset - other.offset,
  );
