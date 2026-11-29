import { describe, expect, it } from "vitest";
import { fixtureChanges, fuzzChanges, recordedProjects } from "../support/decision-changes.js";
import {
  caseKey,
  DECISION_RULE_NAMES,
  explainDecisionChange,
  MAKE_FALSE_POSITIVE_RULE,
  MAKE_FALSE_POSITIVES,
} from "../support/intended-differences.js";
import { KNOWN_REGRESSIONS } from "../support/known-regressions.js";
import { decisionOf, fileResult } from "../support/shell-fuzz-tool.js";

/**
 * The decision dumps of ADR-048 step 0: every decision of the tip that differs from rc.16, on the
 * recorded fixture projects and on the fuzz corpus, must be explained by a rule keyed to its
 * word or line, or be a known regression with a root cause and a step. A loss is never a rule.
 * Each rule and each known regression must explain one change at least, and each regression must
 * still show on its witness, so a step that closes one removes its entry.
 */
const changes = [...fixtureChanges(recordedProjects()), ...fuzzChanges()];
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
