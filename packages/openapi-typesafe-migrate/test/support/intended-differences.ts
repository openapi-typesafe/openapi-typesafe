import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import type { WordPart } from "../../src/domain/shell-lexer/word-parts.js";
import { knownRegression } from "./known-regressions.js";
import type { BoundaryContext } from "./lexer-shadow.js";
import { allParts } from "./lexer-shadow.js";
import {
  isListedFixture,
  MAKE_FALSE_POSITIVES,
  MAKE_UNVERIFIED_GAINS,
} from "./make-oracle-cases.js";
import type { FuzzKind } from "./shell-fuzz.js";

/**
 * The differences that a rule decides on purpose (ADR-048); each entry names the rule it follows
 * and is keyed to the word or line it explains, never to a whole file.
 * - `DECISION_RULES`: decisions of the tip that differ from rc.16 (ADR-015 rules). A loss
 *   (renamed or reported to nothing) is never intended: it is a known regression
 *   (known-regressions.ts) or unexplained, unless GNU make confirms that rc.16 was wrong there:
 *   `MAKE_FALSE_POSITIVE_RULE`, keyed to each such case and checked by make in the oracle job.
 *   Make answers runs, does not run or unknown; an unknown answer never makes a change intended.
 * - `LEXER_BOUNDARY_RULES`: word boundaries of the new lexer that differ from the old reader's.
 * The broken fuzz properties of the current readers are in known-misses.ts.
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
const QUOTED_NAME_RE = /["'][^"'\s]*openapi-|openapi-[^"'\s]*["']/;
const OLD_PACKAGE_FOLDER_RE = /\/openapi-typescript\//;
const SHELL_SHEBANG_RE = /^[ \t]+#!\S*\b(?:ba|da|z)?sh\b/m;
const JUSTFILE_RE = /(?:^|\/)\.?justfile$/i;
const MAKEFILE_RE = /(?:^|\/)(?:GNUmakefile|[Mm]akefile)$|\.mk$/;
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
  (change.kind === "script" || SHELL_SCRIPT_RE.test(change.path)) &&
  findInvocations(change.text).unread.some(
    (unread) =>
      unread.reason === "syntax" && change.newWords.some((word) => unread.text.includes(word)),
  );

/** The rules that change a decision against rc.16 on purpose, each keyed to a word or line. */
const DECISION_RULES: readonly (readonly [Rule, (change: DecisionChange) => boolean])[] = [
  [
    "ADR-015: the work of a read grows linearly with the file, where rc.16 ran out of memory",
    (change) => change.isOldRunEmpty,
  ],
  [
    "ADR-048: bash runs nothing of a line with a syntax error, nor after it: Unread gets a step",
    isInSyntaxUnread,
  ],
  [
    "ADR-048: a just recipe with a shell shebang is read line by line until step 3",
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
    "ADR-015: the files a Makefile includes, listed or ignored, are read, and their values decide",
    (change) => MAKEFILE_RE.test(change.path) && INCLUDE_LINE_RE.test(change.projectText),
  ],
  [
    "ADR-015: recipe lines are read one by one",
    (change) => ONESHELL_RE.test(change.text) && change.new !== "nothing",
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

/** A new decision on a Makefile that make stops on: make cannot confirm it, so no rule can. */
export const UNVERIFIED_CHANGE =
  "unverified change (step 4): GNU make stops on this Makefile, so it cannot confirm the decision";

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
  if (isMakeFalsePositive(change)) {
    return MAKE_FALSE_POSITIVE_RULE;
  }
  if (!isDecisionLoss(change) && isListedFixture(MAKE_UNVERIFIED_GAINS, change)) {
    return UNVERIFIED_CHANGE;
  }
  if (isDecisionLoss(change)) {
    return knownRegression(change)?.name ?? UNEXPLAINED_LOSS;
  }
  const rule = DECISION_RULES.find(([, explains]) => explains(change))?.[0];
  return rule ?? knownRegression(change)?.name ?? UNEXPLAINED;
}

const HEREDOC_OPERATORS: ReadonlySet<string> = new Set(["<<", "<<-"]);
/** The rule whose differences bash -n must confirm: the text is unclosed to bash too. */
export const UNCLOSED_OPENER_RULE: Rule =
  "ADR-048: an opener that nothing closes runs to the end of its text";
const wordText = ({ text, word }: BoundaryContext): string =>
  word === undefined ? "" : text.slice(word.span.start, word.span.end);
const partsOf = (context: BoundaryContext): WordPart[] => allParts(context.word?.parts ?? []);
const bodyText = (context: BoundaryContext, part: WordPart): string =>
  "body" in part ? context.text.slice(part.body.start, part.body.end) : "";
const substBodies = (context: BoundaryContext): string[] =>
  partsOf(context)
    .filter((part) => part.kind === "subst")
    .map((part) => bodyText(context, part));
const CONTINUATION_RE = /\\\r?\n/;
const COMMENT_RE = /(?:^|\s)#/;

/** The rules that make a word boundary of the new lexer differ from the old reader's. */
const LEXER_BOUNDARY_RULES: readonly (readonly [Rule, (context: BoundaryContext) => boolean])[] = [
  [
    UNCLOSED_OPENER_RULE,
    (context) =>
      partsOf(context).some((part) => "isClosed" in part && !part.isClosed) ||
      (context.token?.kind === "heredoc-bodies" && !context.token.isClosed),
  ],
  [
    "ADR-048: the structure scan reads case patterns, so their ) closes no $(",
    (context) =>
      substBodies(context).some((body) => /\bcase\b/.test(body)) ||
      /\$\(\s*case\b/.test(context.oldWord),
  ],
  [
    "ADR-048: a here-document delimiter is a word of its command (POSIX 2.7.4)",
    ({ previous }) => previous?.kind === "operator" && HEREDOC_OPERATORS.has(previous.operator),
  ],
  [
    "ADR-048: a line continuation inside a word joins it (POSIX 2.2.1)",
    (context) => CONTINUATION_RE.test(wordText(context)) || CONTINUATION_RE.test(context.oldWord),
  ],
  [
    "ADR-048: a # comment inside $(…) ends at its line break, not at a )",
    (context) =>
      substBodies(context).some((body) => COMMENT_RE.test(body)) ||
      /\$\([^)]*?(?:^|\s)#/m.test(context.oldWord),
  ],
  [
    "ADR-048: a process substitution <(…) or >(…) is one part of its word",
    (context) => partsOf(context).some((part) => part.kind === "subst" && part.isProcess),
  ],
  [
    "ADR-048: in $'…' a backslash escapes the quote",
    (context) =>
      partsOf(context).some((part) => part.kind === "single-quoted" && part.isAnsiC) ||
      /\$'/.test(context.oldWord),
  ],
  [
    `ADR-048: quotes inside \${…} pair on their own, also inside double quotes`,
    (context) =>
      partsOf(context).some(
        (part) => part.kind === "param" && /["']/.test(bodyText(context, part)),
      ) || /\$\{[^}]*["']/.test(context.oldWord),
  ],
];

/** The rule that explains a word boundary that differs from the old reader, or UNEXPLAINED. */
export const lexerBoundaryRule = (context: BoundaryContext): string =>
  LEXER_BOUNDARY_RULES.find(([, explains]) => explains(context))?.[0] ?? UNEXPLAINED;

/** The names of the rules of `LEXER_BOUNDARY_RULES`. */
export const LEXER_BOUNDARY_RULE_NAMES: readonly Rule[] = LEXER_BOUNDARY_RULES.map(
  ([rule]) => rule,
);

/** The names of the rules of `DECISION_RULES`. */
export const DECISION_RULE_NAMES: readonly Rule[] = DECISION_RULES.map(([rule]) => rule);

/** A change of a step 2 reader, and whether bash 5 rejects its text (`bash -n`). */
export interface ScriptChange extends DecisionChange {
  readonly isSyntaxError: boolean;
}

const CASE_IN_SUBSTITUTION_RE = /\$\(\s*case\s/;
/** A `$` that a backslash keeps literal, or a single-quoted name with a `$` or backquote. */
const LITERAL_DOLLAR_RE = /\\\$/;
const SINGLE_QUOTED_EXPANSION_RE = /'[^']*(?:[$`][^']*openapi-|openapi-[^']*[$`])[^']*'/;

/** The rules that make the parser and policy of step 2 decide a text differently, keyed. */
const SCRIPT_RULES: readonly (readonly [Rule, (change: ScriptChange) => boolean])[] = [
  [
    "ADR-048: bash runs nothing of a line with a syntax error, nor after it: Unread gets a step",
    (change) => change.isSyntaxError,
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
  [
    "ADR-048: quotes and escapes keep a $ literal, so no expansion is glued to the name",
    (change) =>
      change.new === "nothing" &&
      (change.oldWords.some((word) => LITERAL_DOLLAR_RE.test(word)) ||
        SINGLE_QUOTED_EXPANSION_RE.test(change.text)),
  ],
];

/** The step 2 rule of a change between the old reader and the parser, or UNEXPLAINED. */
export const explainScriptChange = (change: ScriptChange): string =>
  SCRIPT_RULES.find(([, explains]) => explains(change))?.[0] ?? UNEXPLAINED;
