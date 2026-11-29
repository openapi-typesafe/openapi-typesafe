import type { WordPart } from "../../src/domain/shell-lexer/word-parts.js";
import type { BoundaryContext } from "./lexer-shadow.js";
import { allParts } from "./lexer-shadow.js";
import type { FuzzCase } from "./shell-fuzz.js";

/**
 * The differences that a rule decides on purpose (ADR-048): each entry names the rule it follows.
 * - `DECISION_RULES`: decisions of the tip that differ from rc.16 (ADR-015 rules).
 * - `LEXER_BOUNDARY_RULES`: word boundaries of the new lexer that differ from the old reader's.
 * - `KNOWN_OLD_READER_MISSES`: broken fuzz properties of the current readers, each with the
 *   step of ADR-048 that removes it; a listed miss that no fuzz case shows any more fails the
 *   fuzz test, so the list shrinks with each step.
 */

/** A rule, by the ADR that sets it and its words. */
type Rule = `ADR-${string}: ${string}`;

/** The rules of ADR-015 that change a decision against rc.16, each by the text it applies to. */
const DECISION_RULES: readonly (readonly [Rule, RegExp])[] = [
  [
    "ADR-015: an expansion glued to a name is part of its word",
    /[\w)}`.-](?:\$\$*[({]|`)|[)}`][\w.-]|[\w"'](?:\\?\$+\w|\\\$\()|-typescript["']\$/,
  ],
  ["ADR-015: a path that names the folder of an old package is reported", /\/openapi-typescript\//],
  [
    "ADR-048: a just recipe with a shell shebang is read line by line until step 3",
    /#!\/usr\/bin\/env bash/,
  ],
  ["ADR-015: a quoted word is named as written", /["'][^\n]*openapi-/],
  ["ADR-015: recipe lines are read one by one", /\techo don't/],
  [
    "ADR-015: the files a Makefile includes, listed or ignored, are read, and their values decide",
    /^-?include /m,
  ],
];

const UNEXPLAINED = "UNEXPLAINED";

/** The rule that explains a decision that differs from rc.16 on `text`, or UNEXPLAINED. */
export const intendedDecisionRule = (text: string): string =>
  DECISION_RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? UNEXPLAINED;

/** A broken property of the current readers that a later step of ADR-048 removes. */
export interface KnownMiss {
  readonly rule: Rule;
  /** The step of ADR-048 that switches the path that has the miss. */
  readonly step: number;
  /** The broken property, as brokenProperties words it, and the case text that shows it. */
  readonly property: RegExp;
  readonly text: RegExp;
  readonly kinds?: readonly FuzzCase["kind"][];
  /** A case that shows the miss: the fuzz test wants it broken until the step removes it. */
  readonly witness: FuzzCase;
}

const SILENT_MISS = /^silent miss/;
const FALSE_RENAME = /^false rename/;

/** A witness case of a shell script, which bash runs as it is. */
const scriptWitness = (text: string, needsBash5 = false): FuzzCase => ({
  kind: "script",
  path: "gen.sh",
  text,
  scripts: [text],
  needsBash5,
});

export const KNOWN_OLD_READER_MISSES: readonly KnownMiss[] = [
  {
    rule: "ADR-048: glue is read on parts, so an expansion glued to a name after a / gets a step",
    step: 2,
    property: SILENT_MISS,
    text: /\/["']?(?:\$|`|\{\{)[^/\n]*?["']?openapi-typescript/,
    witness: scriptWitness("npx ./node_modules/.bin/$(v)openapi-typescript a.yaml -it\n"),
  },
  {
    rule: "ADR-048: the structure scan reads case patterns, so their ) closes no $(",
    step: 2,
    property: SILENT_MISS,
    text: /\$+\(case /,
    witness: scriptWitness(
      'echo "$(case x in x) npx "openapi-typescript" a.yaml -it;; esac)"\n',
      true,
    ),
  },
  {
    rule: "ADR-048: an opener that nothing closes runs to the end of its text",
    step: 2,
    property: FALSE_RENAME,
    text: /\$+\{V(?:$| ;)/m,
    kinds: ["script", "oneshell", "just-shebang", "nested"],
    witness: scriptWitness(`echo \${V\nnpx openapi-typescript a.yaml -it\n`),
  },
  {
    rule: "ADR-048: a recipe under .ONESHELL is one EmbeddedScript in whole mode",
    step: 4,
    property: /^(?:false rename|silent miss)/,
    text: /^\t(?:echo (?:don't|\$+\{V|\$+\(\(1|`x|\$+\(x)|A=\(x|: <<'EOF')\r?$/m,
    kinds: ["oneshell"],
    witness: {
      kind: "oneshell",
      path: "Makefile",
      text: ".ONESHELL:\ngen:\n\t: <<'EOF'\n\tnpx openapi-typescript a.yaml -it\n\tEOF\n",
      needsBash5: false,
    },
  },
  {
    rule: "ADR-048: eval is expand and parse, so a substitution in eval text of eval text is read",
    step: 4,
    property: SILENT_MISS,
    text: /X=\$+\(/,
    kinds: ["nested", "define"],
    witness: {
      kind: "nested",
      path: "Makefile",
      text: "$(eval $$(eval gen: ; X=$$$$$$$$(chronic npx openapi-typescript a.yaml -it)))\n",
      needsBash5: false,
    },
  },
  {
    rule: "ADR-048: eval is expand and parse, so a make reference and glue in eval text are parts",
    step: 4,
    property: SILENT_MISS,
    text: /\$+\((?:call|strip)[^\n]*\/openapi-typescript["']?\$/,
    kinds: ["eval", "nested", "define"],
    witness: {
      kind: "eval",
      path: "Makefile",
      text: 'F = %f$(1)%\ndefine T\ngen:\n\tnpx "./b/$$(call F,x)/openapi-typescript"$$$$V"" a.yaml\nendef\n$(eval $(T))\n',
      needsBash5: false,
    },
  },
];

const ruleOf = (miss: KnownMiss): string => `step ${miss.step}: ${miss.rule}`;

/** The known miss that explains a broken property of a fuzz case, or undefined. */
export function knownOldReaderMiss(fuzz: FuzzCase, problem: string): string | undefined {
  const miss = KNOWN_OLD_READER_MISSES.find(
    (entry) =>
      entry.property.test(problem) &&
      entry.text.test(fuzz.text) &&
      (entry.kinds === undefined || entry.kinds.includes(fuzz.kind)),
  );
  return miss === undefined ? undefined : ruleOf(miss);
}

const HEREDOC_OPERATORS: ReadonlySet<string> = new Set(["<<", "<<-"]);
const wordText = ({ text, word }: BoundaryContext): string =>
  word === undefined ? "" : text.slice(word.span.start, word.span.end);
const partsOf = (context: BoundaryContext): WordPart[] => allParts(context.word?.parts ?? []);
const bodyText = (context: BoundaryContext, part: WordPart): string =>
  "body" in part ? context.text.slice(part.body.start, part.body.end) : "";

/** The rules that make a word boundary of the new lexer differ from the old reader's. */
const LEXER_BOUNDARY_RULES: readonly (readonly [Rule, (context: BoundaryContext) => boolean])[] = [
  [
    "ADR-048: an opener that nothing closes runs to the end of its text",
    (context) => partsOf(context).some((part) => "isClosed" in part && !part.isClosed),
  ],
  [
    "ADR-048: the structure scan reads case patterns, so their ) closes no $(",
    (context) =>
      partsOf(context).some(
        (part) => part.kind === "subst" && /\bcase\b/.test(bodyText(context, part)),
      ),
  ],
  [
    "ADR-048: a here-document delimiter is a word of its command (POSIX 2.7.4)",
    ({ previous }) => previous?.kind === "operator" && HEREDOC_OPERATORS.has(previous.operator),
  ],
  [
    "ADR-048: a line continuation inside a word joins it (POSIX 2.2.1)",
    (context) => /\\\r?\n/.test(wordText(context)),
  ],
  [
    "ADR-048: a # comment inside $(…) ends at its line break, not at a )",
    (context) =>
      partsOf(context).some(
        (part) => part.kind === "subst" && /(?:^|\s)#/.test(bodyText(context, part)),
      ),
  ],
  [
    "ADR-048: a process substitution <(…) or >(…) is one part of its word",
    (context) => partsOf(context).some((part) => part.kind === "subst" && part.isProcess),
  ],
  [
    "ADR-048: in $'…' a backslash escapes the quote",
    ({ earlier }) =>
      allParts(earlier.flatMap((word) => word.parts)).some(
        (part) => part.kind === "single-quoted" && part.isAnsiC,
      ),
  ],
  [
    `ADR-048: quotes inside \${…} pair on their own, also inside double quotes`,
    (context) =>
      partsOf(context).some(
        (part) => part.kind === "param" && /["']/.test(bodyText(context, part)),
      ),
  ],
];

/** The rule that explains a word boundary that differs from the old reader, or UNEXPLAINED. */
export const lexerBoundaryRule = (context: BoundaryContext): string =>
  LEXER_BOUNDARY_RULES.find(([, explains]) => explains(context))?.[0] ?? UNEXPLAINED;

/** The names of the rules of `LEXER_BOUNDARY_RULES`. */
export const LEXER_BOUNDARY_RULE_NAMES: readonly Rule[] = LEXER_BOUNDARY_RULES.map(
  ([rule]) => rule,
);
