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
import { placeholderFill } from "../runner-placeholders.js";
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

const SUBSTITUTION_OPEN = "$(";
const ARITHMETIC_OPEN = "$((";
const BACKQUOTE = "`";
const ESCAPE = "\\";
const DOUBLE_QUOTE = '"';
const OPENING = "(";
const CLOSING = ")";
/** `$(1)`: a positional parameter of a make `$(call …)`, which shell-callers.ts reads. */
const POSITIONAL_CALL_RE = /^\$\(\d+\)$/;

/**
 * Whether a word is one command substitution as a whole, which the shell splits into any words:
 * `$(cat flags)`, `$(echo $(printf %s -it))` of any depth, or `` `cat flags` ``, in double quotes
 * or not. Arithmetic (`$((1 + 2))`) gives a number.
 */
function isWholeSubstitution(raw: string): boolean {
  const isQuoted = raw.length > 1 && raw.startsWith(DOUBLE_QUOTE) && raw.endsWith(DOUBLE_QUOTE);
  const text = isQuoted ? raw.slice(1, -1) : raw;
  if (text.startsWith(BACKQUOTE)) {
    return (
      text.length > 1 && text.endsWith(BACKQUOTE) && closingBackquote(text) === text.length - 1
    );
  }
  if (!text.startsWith(SUBSTITUTION_OPEN) || text.startsWith(ARITHMETIC_OPEN)) {
    return false;
  }
  return !POSITIONAL_CALL_RE.test(text) && closingParenthesis(text) === text.length - 1;
}

/** Where the backquote that closes the one at 0 is, past escaped ones; -1 for none. */
function closingBackquote(text: string): number {
  for (let at = 1; at < text.length; at += 1) {
    if (text[at] === ESCAPE) {
      at += 1;
    } else if (text[at] === BACKQUOTE) {
      return at;
    }
  }
  return -1;
}

/** Where the parenthesis that closes the `$(` at 0 is, by depth; -1 for none. */
function closingParenthesis(text: string): number {
  let depth = 0;
  for (let at = 1; at < text.length; at += 1) {
    if (text[at] === ESCAPE) {
      at += 1;
    } else if (text[at] === OPENING) {
      depth += 1;
    } else if (text[at] === CLOSING) {
      depth -= 1;
      if (depth === 0) {
        return at;
      }
    }
  }
  return -1;
}

/** Whether a word is one variable or one command substitution. */
const isWholeVariable = (raw: string): boolean =>
  WHOLE_VARIABLE_RE.test(raw) || isWholeSubstitution(raw);

const OPTION_PREFIX = "-";
const QUOTES_RE = /["']/g;
const WORD_SEPARATOR_RE = /\s+/;
const VALUE_SEPARATOR = "=";

/**
 * An expansion in a variable's value: its text comes from elsewhere (`FLAGS="$1"`,
 * ``FLAGS=`cat flags` ``).
 */
const EXPANSION_RE = /[$`]|\{\{/;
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
    // A word split at separators the tool does not follow may hold the spec and flags too.
    const isSplit = variables.splitsAt?.(word) === true;
    const isFree = !isValue && !isOption && (isSpecSeen || isSplit);
    const blockerValue = isFree && isWholeVariable(word.raw) && unseenValue(word, variables);
    if (blockerValue) {
      found.push({ offset: word.start, blockerSpan: writtenSpanOf(word), blockerValue });
    }
    if (!isValue) {
      found.push(
        ...matrixFlagWords(word, variables, locate),
        ...defaultFlagWords(word, locate),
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
 * A positional parameter with a default (`"${1:--it}"`, `${@-x}`): with no word from the caller
 * the shell gives the generator the default (ADR-048, twenty-first review). An old flag there
 * blocks the rename of its invocation as a matrix flag does; the default is the user's text.
 * The default stops at a `$`, so the match stays linear (`${1-${1-…`); the text before it is read.
 */
const POSITIONAL_DEFAULT_RE = /\$\{(?:[1-9]\d*|[@*]):?[-=]([^}$]*)/g;

function defaultFlagWords(word: ShellWord, locate: Locate): Finding[] {
  const defaults = [...word.raw.matchAll(POSITIONAL_DEFAULT_RE)].map((match) => match[1] ?? "");
  const flags = matrixFlags(defaults);
  if (flags.length === 0) {
    return [];
  }
  const location = locate(word.start);
  const manualStep = { kind: "flags-in-variable", location, variable: word.raw, flags } as const;
  return [{ offset: word.start, manualStep, blockerSpan: writtenSpanOf(word) }];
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
 * The words with placeholders that a runner fills (round 23): a word the runner fills with a
 * known argument that is an old flag gives the flag's step, as a matrix value does; a word
 * whose text is unknown (a glued placeholder, `{@}`, an argument a caller gives) blocks the
 * rename. Where no runner fills them, `{1}` is text and gives nothing.
 */
function placeholderFlagWords(
  argumentWords: readonly ShellWord[],
  args: readonly string[] | undefined,
  locate: Locate,
): Finding[] {
  if (args === undefined) {
    return [];
  }
  return argumentWords.flatMap((word): Finding[] => {
    const fill = placeholderFill(word.raw, args);
    if (fill === undefined) {
      return [];
    }
    const blockerSpan = writtenSpanOf(word);
    if (!fill.isKnown) {
      return [{ offset: word.start, blockerSpan, blockerValue: "unknown" }];
    }
    const flags = matrixFlags([fill.text]);
    const location = locate(word.start);
    const manualStep = { kind: "flags-in-variable", location, variable: word.raw, flags } as const;
    return flags.length === 0 ? [] : [{ offset: word.start, manualStep, blockerSpan }];
  });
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
  const placeholders = placeholderFlagWords(argumentWords, context.placeholderArgs, locate);
  return [...found, ...unknownFlagWords(argumentWords, context, locate), ...placeholders].sort(
    (one, other) => one.offset - other.offset,
  );
}
