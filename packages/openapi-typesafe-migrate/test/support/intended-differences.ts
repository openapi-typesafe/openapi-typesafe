import { parseAllDocuments } from "yaml";
import { YAML_PARSE_OPTIONS } from "../../src/adapters/yaml-text/yaml-text.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import {
  isListedFixture,
  MAKE_ENVIRONMENT_GAPS,
  MAKE_FALSE_POSITIVES,
  MAKE_UNKNOWN_LOSSES,
  MAKE_UNVERIFIED_GAINS,
} from "./make-oracle-cases.js";
import {
  hasUnclosedQuoteRecipe,
  JUST_RECIPE_LINE_RE,
  keepsRecipeDollarLiteral,
  MAKEFILE_RE,
} from "./make-rule-keys.js";
import {
  hasQuoteInSingleQuotes,
  hasSingleQuoteInDoubleQuotes,
  joinedValue,
  joinsGeneratorName,
  keepsDollarLiteral,
  reachesSecondShell,
} from "./script-word-keys.js";
import type { FuzzKind } from "./shell-fuzz.js";
import { LAUNCHERS } from "./shell-grammar.js";

/**
 * The differences that a rule decides on purpose (ADR-048); each entry names the rule it follows
 * and is keyed to the word or line it explains, never to a whole file.
 * - `DECISION_RULES`: decisions of the tip that differ from rc.16 (ADR-015 rules). A loss
 *   (renamed or reported to nothing) is never intended: it is unexplained, unless GNU make
 *   confirms that rc.16 was wrong there:
 *   `MAKE_FALSE_POSITIVE_RULE`, keyed to each such case and checked by make in the oracle job.
 *   Make answers runs, does not run or unknown; an unknown answer never makes a change intended.
 */

/** A rule, by the ADR that sets it and its words. */
type Rule = `ADR-${string}: ${string}`;

const UNEXPLAINED = "UNEXPLAINED";
const UNEXPLAINED_LOSS = "UNEXPLAINED LOSS";

/** One file whose decision differs between rc.16 and the tip. */
export interface DecisionChange {
  readonly path: string;
  /** The index of the fuzz case, or of the recorded fixture project. */
  readonly index?: number;
  /** The fuzz kind of the case, or undefined for a file of a recorded fixture project. */
  readonly kind?: FuzzKind;
  readonly old: string;
  readonly new: string;
  readonly oldWords: readonly string[];
  readonly newWords: readonly string[];
  readonly text: string;
  /** The texts of all the files of the project, for a decision that follows from another. */
  readonly projectText: string;
  /** Whether rc.16 decided nothing at all for the whole project: it stopped on it. */
  readonly isOldRunEmpty: boolean;
}

/** Whether a change loses a decision: what rc.16 renamed or reported, the tip leaves alone. */
export const isDecisionLoss = (change: DecisionChange): boolean =>
  (change.old === "renamed" || change.old === "reported") && change.new === "nothing";

const GENERATOR_NAME_RE = /openapi-/;
const EXPANSION_RE = /\$|`|\{\{/;
/** A launcher of the fuzz grammar before a program word, or none. */
const LAUNCHER_PREFIX = `(?:${[...new Set(LAUNCHERS)].filter((launcher) => launcher !== "").join("|")})?`;
/**
 * A recipe line whose program word, after a launcher or none, starts with a shell or make
 * variable or function glued to text, before the flags of the generator: split at its blanks,
 * the value may run it (`${MV}openapi_typescript@1 a.yaml -it`,
 * `pnpm exec $$$$(MV)openapi_typescript …`). The command starts a recipe line, follows `then`,
 * `;` or a case pattern, or is the command of a substitution (`X=$$$$(…)`); a function call
 * may hold one blank (`$$(strip $$(MV))openapi_typescript`).
 */
const VARIABLE_PROGRAM_LINE_RE = new RegExp(
  `(?:^\\t|then |; |\\) |=\\$+\\()${LAUNCHER_PREFIX}\\$+[({]?\\w\\S*(?: \\S*\\)\\S*)? a\\.yaml -it`,
  "m",
);

const QUOTED_NAME_RE = /["'][^"'\s]*openapi-|openapi-[^"'\s]*["']/;
const OLD_PACKAGE_FOLDER_RE = /\/openapi-typescript\//;
/** A backslash between two path segments, as a Windows path writes it (program-paths.ts). */
const WINDOWS_PATH_RE = /[^\\/\s]\\[^\\/\s]/;
/** Whether a step word names the generator by a Windows suffix or in a Windows path. */
const isWindowsGeneratorWord = (word: string): boolean =>
  WINDOWS_SUFFIX_NAME_RE.test(word) || (WINDOWS_PATH_RE.test(word) && GENERATOR_NAME_RE.test(word));
/** The generator named with a Windows suffix, after its quote if it has one. */
const WINDOWS_SUFFIX_NAME_RE = /openapi-typescript["']?\.(?:cmd|exe|ps1)\b/i;
/** A blank-separated word that holds the generator's name. */
const GENERATOR_WORD_RE = /\S*openapi-typescript\S*/g;
/**
 * Whether a rename can only be of a Windows generator word: every word of the text that holds
 * the generator's name is one, so no other word was there to rename.
 */
const isWindowsRenameOnly = (text: string): boolean => {
  const words = text.match(GENERATOR_WORD_RE) ?? [];
  return words.length > 0 && words.every(isWindowsGeneratorWord);
};
const SHELL_SHEBANG_RE = /^[ \t]+#!\S*\b(?:ba|da|z)?sh\b/m;
const JUSTFILE_RE = /(?:^|\/)\.?justfile$/i;
const ONESHELL_RE = /^\.ONESHELL:/m;
const EVAL_IN_EVAL_RE = /\$\$+\(eval /;
const INCLUDE_LINE_RE = /^[ \t]*(?:-|s)?include(?:[ \t]|\\\r?\n)/m;

/**
 * The words a change is about: the words of its steps, or else the blank-separated words of the
 * lines that name an old package. A rule tests these, not the file.
 */
function subjectWords(change: DecisionChange): string[] {
  const reported = change.new === "reported" ? change.newWords : change.oldWords;
  if (reported.length > 0) {
    return [...reported];
  }
  return change.text
    .split("\n")
    .filter((line) => GENERATOR_NAME_RE.test(line))
    .flatMap((line) => line.split(/\s+/))
    .filter((word) => GENERATOR_NAME_RE.test(word));
}

const anyWord = (pattern: (word: string) => boolean) => (change: DecisionChange) =>
  subjectWords(change).some(pattern);
/** The words that the steps of a change name: a rule on quotes reads no other text. */
const anyReportedWord = (pattern: (word: string) => boolean) => (change: DecisionChange) =>
  (change.new === "reported" ? change.newWords : change.oldWords).some(pattern);

const SHELL_SCRIPT_RE = /\.sh$/;

/**
 * Whether a step word of a shell script is in text that the parser does not read for a syntax
 * error. The parser is only the key: the oracle check of checked-changes.ts runs bash on it.
 */
const isInSyntaxUnread = (change: DecisionChange): boolean =>
  change.new === "reported" &&
  isPolicyText(change) &&
  shellTextsOf(change).some((text) =>
    findInvocations(text).unread.some(
      (unread) => unread.reason === "syntax" && namesNewStepIn(change, unread.text),
    ),
  );

/**
 * Whether a text holds a new step word of a change; a step without a word (a pinned generator)
 * is keyed to the old name in the text, where that text is the shell text bash runs: a script
 * file or the scripts of a fuzz case, not a Makefile read as one script.
 */
const namesNewStepIn = (change: DecisionChange, text: string): boolean =>
  change.newWords.length === 0
    ? isShellText(change) && GENERATOR_NAME_RE.test(text)
    : change.newWords.some((word) => text.includes(word));

/** Whether the shell texts of a change are the text bash runs. */
const isShellText = (change: DecisionChange): boolean =>
  fuzzScripts(change) !== undefined || SHELL_SCRIPT_RE.test(change.path);

/** A version after the generator's name: a step without a word is about a pinned generator. */
const PINNED_RE = /openapi[\s\S]*@/;

/**
 * Whether a word pins a generator whose name the shell joins from pieces. The version is looked
 * for in the joined value too: in `$'\x6fpenapi-typescript'@1` the written word holds no
 * `openapi`, but bash decodes `$'…'` and runs `openapi-typescript@1`, which gets the pinned
 * step (ADR-048, step 5 review rounds 6 and 7: `$'…'` is decoded as bash decodes it).
 */
const pinsJoinedName = (written: string): boolean =>
  joinsGeneratorName(written) &&
  (PINNED_RE.test(written) || PINNED_RE.test(joinedValue(written) ?? ""));

/**
 * Whether a change gains a step on a name that the shell joins from pieces: a step word that
 * joins it, or, for a step without a word (a pinned generator), a pinned word of its shell text
 * that joins it, so the key is that word, not any joined word of the text.
 */
const gainsJoinedName = (change: DecisionChange): boolean =>
  change.new === "reported" &&
  (change.newWords.length === 0
    ? isShellText(change) &&
      shellTextsOf(change).some((text) =>
        findInvocations(text).invocations.some(({ script, lexed }) =>
          lexed.some((word) => {
            const written = script.text.slice(word.span.start, word.span.end);
            return pinsJoinedName(written);
          }),
        ),
      )
    : change.newWords.some(joinsGeneratorName));

/**
 * Whether a line of the text holds a recipe whose program starts with a variable
 * (`VARIABLE_PROGRAM_LINE_RE`, which ends in the generator's flags) and the word of the step of
 * the change, when the step has one. The key is that line, not the whole file.
 */
const reportsVariableProgramLine = (change: DecisionChange): boolean =>
  change.new === "reported" &&
  change.text
    .split("\n")
    .some(
      (line) =>
        VARIABLE_PROGRAM_LINE_RE.test(line) &&
        (change.newWords.length === 0 || change.newWords.some((word) => line.includes(word))),
    );

/** The scripts that a fuzz case gives bash, on the change or on its case. */
const fuzzScripts = (change: DecisionChange): readonly string[] | undefined => {
  const holder: { readonly scripts?: unknown } =
    "fuzz" in change && typeof change.fuzz === "object" && change.fuzz !== null
      ? change.fuzz
      : change;
  return Array.isArray(holder.scripts) ? holder.scripts : undefined;
};

/** The shell texts of a change: the scripts a fuzz case gives bash, else the file's text. */
const shellTextsOf = (change: DecisionChange): readonly string[] =>
  fuzzScripts(change) ?? [change.text];

/** Where bash evaluates a substitution rc.16 did not read: arithmetic, subscripts, `select`. */
const EVALUATED_PLACE_RE = /\(\(|\$\{\w+\[|\bselect\b[^\n]*\$\(/;
/** An unquoted here-document whose body holds a substitution. */
const UNQUOTED_HEREDOC_RE = /<<-?[A-Za-z_]\w*\r?\n[\s\S]*?(?:\$\(|`)/;

/**
 * Whether a shell script gains a decision where bash evaluates a substitution that rc.16 did not
 * read. The key only: the oracle check runs bash on it.
 */
const readsEvaluatedSubstitution = (change: DecisionChange): boolean =>
  change.old !== "renamed" &&
  change.new !== "nothing" &&
  (change.kind === "script" || SHELL_SCRIPT_RE.test(change.path)) &&
  (EVALUATED_PLACE_RE.test(change.text) || UNQUOTED_HEREDOC_RE.test(change.text));

/** The rules that change a decision against rc.16 on purpose, each keyed to a word or line. */
const YAML_PATH_RE = /\.ya?ml$/;

/**
 * Whether a change gains a step on a YAML file that is no valid YAML: the CI service or compose
 * rejects it and runs none of it, and the tool, which cannot read it, says so
 * (`config-unreadable`); rc.16 read the scripts out of it, and a fuzz oracle runs them anyway.
 */
export const UNREADABLE_YAML_RULE =
  "ADR-048: a YAML file that is no valid YAML runs nothing: one unreadable step";
const isUnreadableYaml = (change: DecisionChange): boolean =>
  change.new === "reported" &&
  YAML_PATH_RE.test(change.path) &&
  parseAllDocuments(change.text, YAML_PARSE_OPTIONS).some(({ errors }) => errors.length > 0);

const DECISION_RULES: readonly (readonly [Rule, (change: DecisionChange) => boolean])[] = [
  [
    "ADR-015: the work of a read grows linearly with the file, where rc.16 ran out of memory",
    (change) => change.isOldRunEmpty,
  ],
  [
    "ADR-048: bash runs nothing of a line with a syntax error, nor after it: Unread gets a step",
    isInSyntaxUnread,
  ],
  ["ADR-048: the visitor reads every substitution that bash evaluates", readsEvaluatedSubstitution],
  [
    "ADR-048: a just recipe with a shell shebang is one script, which one shell reads whole",
    (change) =>
      change.kind === "just-shebang" ||
      (JUSTFILE_RE.test(change.path) && SHELL_SHEBANG_RE.test(change.text)),
  ],
  [
    "ADR-015: a path that names the folder of an old package is reported",
    anyWord((word) => OLD_PACKAGE_FOLDER_RE.test(word)),
  ],
  [
    "ADR-015: an expansion glued to a name is part of its word",
    anyWord((word) => EXPANSION_RE.test(word) && GENERATOR_NAME_RE.test(word)),
  ],
  [
    "ADR-015: a quoted word is named as written",
    anyReportedWord((word) => QUOTED_NAME_RE.test(word)),
  ],
  [
    "ADR-048: a Windows suffix or path names the generator as cmd.exe reads it",
    (change) =>
      change.new === "renamed"
        ? isWindowsRenameOnly(change.text)
        : change.newWords.some(isWindowsGeneratorWord),
  ],
  [
    "ADR-015: the files a Makefile includes, listed or ignored, are read, and their values decide",
    (change) => MAKEFILE_RE.test(change.path) && INCLUDE_LINE_RE.test(change.projectText),
  ],
  [
    "ADR-015: recipe lines are read one by one",
    (change) =>
      (ONESHELL_RE.test(change.text) ||
        hasUnclosedQuoteRecipe(change.text) ||
        // just runs each recipe line in its own shell, so reading `echo don't` per line is
        // intended; under .ONESHELL make runs one shell, and a lost name there is step 4.
        (JUSTFILE_RE.test(change.path) &&
          hasUnclosedQuoteRecipe(change.text, JUST_RECIPE_LINE_RE))) &&
      change.new !== "nothing",
  ],
  [
    "ADR-015: a program word that starts with a variable may run the generator: flags reported",
    reportsVariableProgramLine,
  ],
  [
    "ADR-015: eval calls in eval text are read",
    (change) =>
      change.text
        .split("\n")
        .some((line) => EVAL_IN_EVAL_RE.test(line) && GENERATOR_NAME_RE.test(line)),
  ],
];

/** The loss of a report that GNU make shows was a false positive of rc.16. */
export const MAKE_FALSE_POSITIVE_RULE: Rule =
  "ADR-015: GNU make runs no generator here, so the report of rc.16 was a false positive";

/**
 * The loss of a report of rc.16 on a Makefile that names no old package, where only a value from
 * outside the files could run the generator: the tool reads only files that name one (ADR-015,
 * "A variable that the tool cannot read"), so quiet projects get no step (ADR-048).
 */
export const UNREAD_MAKEFILE_RULE: Rule =
  "ADR-015: only files that name an old package are read: an outside value there gets no step";

/** Whether a change is the lost report of a listed fixture Makefile that names no old package. */
const isUnreadMakefileLoss = (change: DecisionChange): boolean =>
  change.old === "reported" &&
  change.new === "nothing" &&
  (isListedFixture(MAKE_ENVIRONMENT_GAPS, change) || isListedFixture(MAKE_UNKNOWN_LOSSES, change));

/**
 * A new decision on a Makefile that make stops on (a recursion, an include it cannot read): no
 * make run can confirm it, so it stands on the reader's rules alone; make-oracle-cases.test.ts
 * checks that make stops on each listed case, and only there.
 */
export const UNVERIFIED_CHANGE =
  "ADR-015: GNU make stops on this Makefile, so the reader alone decides it, by the values it reads";

/** Whether a change is the lost report of a listed fixture case that make does not confirm. */
const isMakeFalsePositive = (change: DecisionChange): boolean =>
  change.old === "reported" &&
  change.new === "nothing" &&
  isListedFixture(MAKE_FALSE_POSITIVES, change);

/**
 * The rule that explains a changed decision: a rule of `DECISION_RULES`, the known regression a
 * loss is, UNVERIFIED_CHANGE where make cannot confirm a new decision, UNEXPLAINED LOSS, or
 * UNEXPLAINED.
 */
export function explainDecisionChange(change: DecisionChange): string {
  if (isUnreadMakefileLoss(change)) {
    return UNREAD_MAKEFILE_RULE;
  }
  if (isMakeFalsePositive(change)) {
    return MAKE_FALSE_POSITIVE_RULE;
  }
  // Kept out of DECISION_RULES, each of which a dumped corpus must use: no dumped case is invalid
  // YAML; fuzz-step5-cases.test.ts pins the case that is.
  if (isUnreadableYaml(change)) {
    return UNREADABLE_YAML_RULE;
  }
  if (!isDecisionLoss(change) && isListedFixture(MAKE_UNVERIFIED_GAINS, change)) {
    return UNVERIFIED_CHANGE;
  }
  if (isDecisionLoss(change)) {
    return scriptRule(change) ?? recipeRule(change) ?? UNEXPLAINED_LOSS;
  }
  const rule = DECISION_RULES.find(([, explains]) => explains(change))?.[0];
  return rule ?? scriptRule(change) ?? UNEXPLAINED;
}

/**
 * The step 2 rule of a change of a shell script, which the parser and policy decide since step
 * 2: the rules of the shadow gate, checked by bash as theirs are. Whether bash rejects the text
 * is not known here; `isInSyntaxUnread` keys that rule.
 */
const scriptRule = (change: DecisionChange): Rule | undefined =>
  isPolicyText(change)
    ? SCRIPT_RULES.find(([, explains]) => explains({ ...change, isSyntaxError: false }))?.[0]
    : undefined;

/**
 * The kinds whose shell text the parser and policy read: scripts since step 2, justfiles,
 * Dockerfiles and CI since step 3, and make recipes since step 4.
 */
const POLICY_KINDS: ReadonlySet<string> = new Set([
  "script",
  "just",
  "just-shebang",
  "dockerfile",
  "ci",
  "split",
  "recipe",
  "oneshell",
  "eval",
  "nested",
  "define",
]);
/** The files of those kinds: shell scripts, justfiles, Dockerfiles and YAML (CI, Compose). */
const POLICY_FILE_RE = /\.sh$|(?:^|\/)\.?justfile$|(?:^|\/)Dockerfile[^/]*$|\.ya?ml$/i;

/** Whether the parser and policy decide the shell text of a change. */
const isPolicyText = (change: DecisionChange): boolean =>
  (change.kind !== undefined && POLICY_KINDS.has(change.kind)) || POLICY_FILE_RE.test(change.path);

/** The step 2 rule of a lost report in a Makefile recipe: quotes keep a `$` literal there too. */
const recipeRule = (change: DecisionChange): Rule | undefined =>
  keepsRecipeDollarLiteral(change) ? LITERAL_DOLLAR_RULE : undefined;

/** The names of the rules of `DECISION_RULES`. */
export const DECISION_RULE_NAMES: readonly Rule[] = DECISION_RULES.map(([rule]) => rule);

/** A change of a step 2 reader, and whether bash 5 rejects its text (`bash -n`). */
export interface ScriptChange extends DecisionChange {
  readonly isSyntaxError: boolean;
}

const CASE_IN_SUBSTITUTION_RE = /\$\(\s*case\s/;
/** A line that runs eval, also through `builtin` or `command`, its text quoted or not. */
const EVAL_LINE_RE = /^\s*(?:(?:builtin|command)\s+)?eval\s/m;
/** A line that starts with a command of bash that rc.16 read as a program. */
const BASH_COMMAND_RE = /^\s*(?:coproc|time|select|function\s+\w+\s*\()/m;
/** A group or a subshell that starts a command: `{ a; }`, `( a )`. */
const GROUP_START_RE = /(?:^|[;&|]\s*)[{(]\s/m;

const LITERAL_DOLLAR_RULE: Rule =
  "ADR-048: quotes and escapes keep a $ literal, so no expansion is glued to the name";

/** The rules that make the parser and policy of step 2 decide a text differently, keyed. */
const SCRIPT_RULES: readonly (readonly [Rule, (change: ScriptChange) => boolean])[] = [
  [
    "ADR-048: bash runs nothing of a line with a syntax error, nor after it: Unread gets a step",
    (change) => change.isSyntaxError || isInSyntaxUnread(change),
  ],
  [
    "ADR-048: the structure scan reads case patterns, so their ) closes no $(",
    (change) => CASE_IN_SUBSTITUTION_RE.test(change.text),
  ],
  [
    "ADR-048: glue is read on parts, so a name glued to an expansion gets a step",
    (change) =>
      change.new === "reported" &&
      change.newWords.some((word) => EXPANSION_RE.test(word) && GENERATOR_NAME_RE.test(word)),
  ],
  [LITERAL_DOLLAR_RULE, keepsDollarLiteral],
  [
    "ADR-048: a name the shell joins from quoted or escaped pieces is read by its value: a step",
    gainsJoinedName,
  ],
  ["ADR-048: the visitor reads every substitution that bash evaluates", readsEvaluatedSubstitution],
  [
    "ADR-048: a double quote in single quotes is a character of the name, not a quote",
    (change) =>
      change.old === "reported" && change.new === "nothing" && hasQuoteInSingleQuotes(change.text),
  ],
  [
    "ADR-048: a single quote in double quotes is a character of the word, not a quote",
    (change) =>
      change.old === "reported" &&
      change.new === "nothing" &&
      hasSingleQuoteInDoubleQuotes(change.text, change.oldWords),
  ],
  [
    "ADR-048: text that may reach a second shell is read: exactly, else as Unread or data",
    (change) =>
      change.old !== "renamed" &&
      change.new === "reported" &&
      reachesSecondShell(
        change.text,
        change.newWords.filter((word) => !change.oldWords.includes(word)),
      ),
  ],
  [
    "ADR-048: the words of eval are one script that bash parses again, at every layer",
    (change) => change.new !== "nothing" && EVAL_LINE_RE.test(change.text),
  ],
  [
    "ADR-048: the parser reads the commands of bash: coproc, time, select, function f ( … )",
    (change) => change.new === "renamed" && BASH_COMMAND_RE.test(change.text),
  ],
  [
    "ADR-048: the parser reads groups and subshells, so the first word in { …; } is a program",
    (change) =>
      change.new === "renamed" && shellTextsOf(change).some((text) => GROUP_START_RE.test(text)),
  ],
];

/** The step 2 rule of a change between the old reader and the parser, or UNEXPLAINED. */
export const explainScriptChange = (change: ScriptChange): string =>
  SCRIPT_RULES.find(([, explains]) => explains(change))?.[0] ?? UNEXPLAINED;
