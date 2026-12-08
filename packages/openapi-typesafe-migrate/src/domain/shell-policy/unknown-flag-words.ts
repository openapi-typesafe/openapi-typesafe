import {
  type Finding,
  type Locate,
  type ProgramPlace,
  programArgumentFindings,
} from "../argument-findings.js";
import type { FileVariables } from "../file-variables.js";
import type { UnseenValue } from "../migration-findings.js";
import { FLAG_RENAMES, GENERATOR_VALUE_OPTIONS } from "../package-names.js";
import { expandedName } from "../reached-variables.js";
import type { ShellWord } from "../shell-word-parts.js";
import { writtenSpanOf } from "../word-places.js";
import { braceOldFlags } from "./brace-flags.js";
import { type FlagWordContext, gluedFlagWords } from "./glued-flag-words.js";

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
const QUOTES_RE = /["']/g;
const WORD_SEPARATOR_RE = /\s+/;
const VALUE_SEPARATOR = "=";

/** An expansion in a variable's value: its text comes from elsewhere (`FLAGS="$1"`). */
const EXPANSION_RE = /\$|\{\{/;
/** The variables npm gives a script from the `config` of package.json (`config.flags`). */
const NPM_CONFIG_PREFIX = "npm_package_config_";

/**
 * Why a word's variable may hold flags the tool cannot see: the file gives it no value that the
 * tool reads, or one that the run may replace; none when it does, or fills it later.
 */
function unseenValue(word: ShellWord, variables: FileVariables): UnseenValue | undefined {
  if (variables.isOpenHoleAt?.(word) === true) {
    return "unknown";
  }
  if (variables.holeValuesAt?.(word) !== undefined) {
    return undefined;
  }
  const reference = variables.referenceAt(word);
  if (reference?.isSetOutside === true) {
    return "make-command-line-or-environment";
  }
  const isUnknown =
    reference === undefined || reference.isOpen === true || EXPANSION_RE.test(reference.value);
  if (!isUnknown) {
    return undefined;
  }
  const isNpmConfig = expandedName(word.raw)?.startsWith(NPM_CONFIG_PREFIX) === true;
  return isNpmConfig ? "npm-config-or-environment" : "unknown";
}

/**
 * The words after the generator that block its rename because they may hold old flags: a whole
 * unknown variable that is neither the value of an option that takes one (`-o $OUT`) nor the
 * first word that is no option, the spec (`openapi-typescript $SPEC -o x.ts`).
 */
function unknownFlagWords(
  argumentWords: readonly ShellWord[],
  { variables, isBraceShell }: FlagWordContext,
  locate: Locate,
) {
  let isValue = false;
  let isSpecSeen = false;
  const found: Finding[] = [];
  for (const word of argumentWords) {
    const isOption = word.value.startsWith(OPTION_PREFIX);
    const isFree = !isValue && !isOption && isSpecSeen;
    const blockerValue = isFree && WHOLE_VARIABLE_RE.test(word.raw) && unseenValue(word, variables);
    if (blockerValue) {
      found.push({ offset: word.start, blockerSpan: writtenSpanOf(word), blockerValue });
    }
    if (!isValue) {
      found.push(
        ...matrixFlagWords(word, variables, locate),
        ...(isBraceShell ? braceFlagWords(word, locate) : []),
        ...gluedFlagWords(word, { variables, isBraceShell }, locate),
      );
    }
    isSpecSeen ||= !isValue && !isOption;
    isValue = GENERATOR_VALUE_OPTIONS.has(word.value);
  }
  return found;
}

/** The old flags of the texts that a CI matrix can put in a word. */
const matrixFlags = (texts: readonly string[]): string[] => [
  ...new Set(
    texts
      // Quotes are quoting, which the shell removes: `"${{ matrix.f }}"` is the value.
      .flatMap((text) => text.replace(QUOTES_RE, "").split(WORD_SEPARATOR_RE))
      .map((word) => word.split(VALUE_SEPARATOR, 1)[0] as string)
      .filter((flag) => FLAG_RENAMES.has(flag)),
  ),
];

/**
 * A word that a CI matrix fills with an old flag (`${{ matrix.flags }}` with `-it` among the
 * values): the matrix entry is data the job shares, so it is not renamed, and the flag blocks
 * the rename of its invocation. The step names the word as the file writes it.
 */
function matrixFlagWords(word: ShellWord, variables: FileVariables, locate: Locate): Finding[] {
  const flags = matrixFlags(variables.holeValuesAt?.(word) ?? []);
  if (flags.length === 0) {
    return [];
  }
  const blockerSpan = writtenSpanOf(word);
  const location = locate(word.start);
  const manualStep = { kind: "flags-in-variable", location, variable: word.raw, flags } as const;
  return [{ offset: word.start, manualStep, blockerSpan }];
}

/**
 * A word whose brace lists make an old flag (`-{x,it}`): bash gives the generator each word the
 * lists make, and the list is the user's text to rewrite, so the flag blocks the rename of its
 * invocation as a matrix flag does.
 */
function braceFlagWords(word: ShellWord, locate: Locate): Finding[] {
  const flags = braceOldFlags(word.raw);
  if (flags.length === 0) {
    return [];
  }
  const location = locate(word.start);
  const manualStep = { kind: "flags-in-variable", location, variable: word.raw, flags } as const;
  return [{ offset: word.start, manualStep, blockerSpan: writtenSpanOf(word) }];
}

/**
 * The findings of the generator's arguments (argument-findings.ts) with the words that may
 * hold old flags and block its rename, in the order of the text.
 */
export function generatorArgumentFindings(
  argumentWords: readonly ShellWord[],
  place: ProgramPlace,
  locate: Locate,
  context: FlagWordContext,
): Finding[] {
  const found = programArgumentFindings(argumentWords, place, locate, context.variables);
  return [...found, ...unknownFlagWords(argumentWords, context, locate)].sort(
    (one, other) => one.offset - other.offset,
  );
}
