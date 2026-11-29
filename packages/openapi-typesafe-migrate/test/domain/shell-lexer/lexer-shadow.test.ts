import { describe, expect, it } from "vitest";
import { lexShell } from "../../../src/domain/shell-lexer/shell-lexer.js";
import { bash5For, isRejectedByBash } from "../../support/bash-oracle.js";
import {
  LEXER_BOUNDARY_RULE_NAMES,
  UNCLOSED_OPENER_RULE,
} from "../../support/intended-differences.js";
import { boundaryDifferences } from "../../support/lexer-shadow.js";
import { fuzzCases } from "../../support/shell-fuzz.js";
import { isParserWord, unbashWords } from "../../support/unbash-words.js";

/**
 * The shadow stage of ADR-048 step 1: the new lexer runs next to the old reader on the fuzz
 * corpus and on the cases of the review rounds, and every word boundary that differs must be
 * explained by a listed rule of intended-differences.ts. Each listed rule must explain one at
 * least, so the list holds no rule that nothing needs. A rule says the new boundary is the
 * shell's, so the oracles check it: each new word a rule explains is a word of unbash, or one
 * that only a parser tells apart; and bash -n rejects each text of the unclosed-opener rule.
 */
const SEEDS = [1, 2, 3];
const CASES_PER_SEED = 300;
const SCRIPT_KINDS = ["script", "just", "just-shebang"] as const;

/** Texts of the review rounds whose boundaries differ, one per listed rule and more. */
const REVIEW_TEXTS = [
  "echo $(# comment )\nnpx openapi-typescript a.yaml -it)\n",
  'echo "$(case x in a) echo ")";; esac)"\nnpx openapi-typescript a.yaml -it\n',
  "cat <<'EOF'\nDon't ( $(\nEOF\nnpx openapi-typescript a.yaml -it\n",
  "npx open\\\napi-typescript a.yaml -it\n",
  "diff <(npx openapi-typescript a.yaml) b.ts\n",
  "echo $'it\\'s' npx openapi-typescript a.yaml -it\n",
  `echo "\${A:-"b c"}" npx openapi-typescript a.yaml -it\n`,
  `echo \${V\nnpx openapi-typescript a.yaml -it\n`,
];

function corpus(): string[] {
  const fuzzTexts = SCRIPT_KINDS.flatMap((kind) =>
    SEEDS.flatMap((seed) =>
      fuzzCases(kind, seed, CASES_PER_SEED).flatMap((fuzz) => fuzz.scripts ?? []),
    ),
  );
  return [...REVIEW_TEXTS, ...fuzzTexts];
}

describe("the lexer in shadow mode against the old reader", () => {
  const differences = corpus().flatMap((text) =>
    boundaryDifferences(text).map((difference) => ({ ...difference, text })),
  );

  it("differs in word boundaries only where a listed rule says so", () => {
    expect(differences.filter((difference) => difference.rule === "UNEXPLAINED")).toEqual([]);
  });

  it("explains only new words that unbash finds too", () => {
    const wrong = differences.filter((difference) => {
      const theirs = difference.reader === "new" ? unbashWords(difference.text) : undefined;
      if (theirs === undefined || difference.rule === UNCLOSED_OPENER_RULE) {
        return false;
      }
      const { tokens } = lexShell({ text: difference.text });
      const index = tokens.findIndex(({ span }) => span.start === difference.span.start);
      const key = `${difference.span.start}:${difference.span.end}`;
      return !theirs.includes(key) && !isParserWord(difference.text, tokens, index);
    });

    expect(wrong).toEqual([]);
  });

  it("explains by the unclosed-opener rule only texts that bash -n rejects", (context) => {
    const bash = bash5For(context);
    const texts = new Set(
      differences
        .filter((difference) => difference.rule === UNCLOSED_OPENER_RULE)
        .map(({ text }) => text),
    );

    const closed = [...texts].filter((text) => !isRejectedByBash(bash, text));

    expect(closed).toEqual([]);
  });

  it.each(LEXER_BOUNDARY_RULE_NAMES)("needs the rule %s", (rule) => {
    expect(differences.some((difference) => difference.rule === rule)).toBe(true);
  });
});
