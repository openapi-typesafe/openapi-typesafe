import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { explainCheckedChange, ORACLE_REJECTS } from "../support/checked-changes.js";
import { fixtureChanges, fuzzChanges, recordedProjects } from "../support/decision-changes.js";
import { makeFor } from "../support/gnu-make.js";
import {
  caseKey,
  DECISION_RULE_NAMES,
  explainDecisionChange,
  MAKE_FALSE_POSITIVE_RULE,
  MAKE_FALSE_POSITIVES,
} from "../support/intended-differences.js";
import { KNOWN_GAPS } from "../support/known-misses.js";
import { KNOWN_REGRESSIONS } from "../support/known-regressions.js";
import { decisionOf, fileResult } from "../support/shell-fuzz-tool.js";

/**
 * The decision dumps of ADR-048 step 0: every decision of the tip that differs from rc.16, on the
 * recorded fixture projects and on the fuzz corpus, must be explained by a rule keyed to its
 * word or line, or be a known regression with a root cause and a step. A loss is never a rule.
 * Each rule and each known regression must explain one change at least, and each regression must
 * still show on its witness, so a step that closes one removes its entry. With the oracles, a
 * rule never explains a change whose new decision bash or make rejects (checked-changes.ts).
 */
const fuzz = fuzzChanges();
const changes = [...fixtureChanges(recordedProjects()), ...fuzz];
/** Each fuzz change runs bash, or make and bash: about 0.1 s, slower on a loaded machine. */
const ORACLE_CHECKS_TIMEOUT_MS = 120_000;
const explained = changes.map((change) => ({
  where: `${change.kind ?? "fixture"}#${change.index} ${change.path}`,
  change: `${change.old} -> ${change.new}`,
  key: change.kind === undefined ? caseKey(change) : undefined,
  rule: explainDecisionChange(change),
}));

describe("the decisions that differ from rc.16", () => {
  it("are each explained by a rule or a known regression", () => {
    expect(explained.filter(({ rule }) => rule.startsWith("UNEXPLAINED"))).toEqual([]);
  });

  it.each(DECISION_RULE_NAMES)("need the rule %s", (rule) => {
    expect(explained.some((entry) => entry.rule === rule)).toBe(true);
  });

  it("call exactly the listed cases false positives of rc.16, each checked by make", () => {
    const keys = explained
      .filter(({ rule }) => rule === MAKE_FALSE_POSITIVE_RULE)
      .map(({ key }) => key);

    expect(new Set(keys)).toEqual(MAKE_FALSE_POSITIVES);
  });

  it("keep an unlisted lost report of a fixture a loss", () => {
    const change = {
      index: -1,
      path: "Makefile",
      old: "reported",
      new: "nothing",
      oldWords: [],
      newWords: [],
      text: "gen:\n\techo hi\n",
      projectText: "gen:\n\techo hi\n",
      isOldRunEmpty: false,
    };

    expect(explainDecisionChange(change)).toBe("UNEXPLAINED LOSS");
  });

  it.each(KNOWN_REGRESSIONS.map((entry) => [entry.name, entry] as const))(
    "show the %s on the dumps and on its witness",
    async (_name, regression) => {
      const { witness } = regression;

      const result = await fileResult(witness.project, witness.path);

      expect(explained.some((entry) => entry.rule === regression.name)).toBe(true);
      expect(decisionOf(result)).toBe(witness.now);
    },
  );
});

describe("the known gaps against ADR-015 that predate the refactor", () => {
  it.each(KNOWN_GAPS.map((gap) => [`step ${gap.step}: ${gap.rule}`, gap] as const))(
    "still show the gap %s on its witness",
    async (_name, gap) => {
      const result = await fileResult(gap.witness.project, gap.witness.path);

      expect(decisionOf(result)).toBe(gap.now);
    },
  );
});

describe("the decisions that differ from rc.16, against bash and GNU make", () => {
  const oracleOf = (context: Parameters<typeof bash5For>[0]) => ({
    bash: bash5For(context),
    make: makeFor(context),
  });

  it("are never called intended where the oracle rejects the new decision", {
    timeout: ORACLE_CHECKS_TIMEOUT_MS,
  }, async (context) => {
    const oracle = oracleOf(context);

    const rules = await Promise.all(
      fuzz.map(async (change) => ({
        where: `${change.kind}#${change.index}`,
        rule: await explainCheckedChange(change, { fuzz: change.fuzz, oracle }),
      })),
    );

    expect(rules.filter(({ rule }) => rule.startsWith(ORACLE_REJECTS))).toEqual([]);
  });

  // Two false renames that rules once called gains: bash runs nothing in either.
  it.for([
    ["oneshell", 24],
    ["nested", 50],
  ] as const)("call the false rename of %s#%i a known miss", async ([kind, index], context) => {
    const oracle = oracleOf(context);
    const change = fuzz.find((found) => found.kind === kind && found.index === index);

    const rule = change && (await explainCheckedChange(change, { fuzz: change.fuzz, oracle }));

    expect(change?.new).toBe("renamed");
    expect(rule).toMatch(/^known miss: step 4: ADR-048: an opener that nothing closes/);
  });
});
