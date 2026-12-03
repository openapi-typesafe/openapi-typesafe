import { describe, expect, it } from "vitest";
import { bash5For, isRejectedByBash } from "../support/bash-oracle.js";
import { recordedProjects } from "../support/decision-changes.js";
import { checkedScriptChange, scriptTexts, shadowChange } from "../support/script-shadow.js";
import { fuzzCases } from "../support/shell-fuzz.js";

/**
 * The shadow gate of ADR-048 step 2: on the fuzz corpus of shell scripts and on the scripts and
 * command strings of the recorded fixture projects, every decision of the parser and policy that
 * differs from the old reader's is explained by a step 2 rule, and bash 5 accepts it.
 */

/** The seeds and size of the corpus: each case runs the two readers, a changed one bash too. */
const SHADOW_SEEDS = [19, 1414, 4444, 5555];
const SHADOW_COUNT = 1000;
const SHADOW_TIMEOUT_MS = 300_000;

describe("the step 2 readers against the old reader, in shadow mode", () => {
  it(
    "explain each changed decision of a fuzz script, and bash accepts it",
    (context) => {
      const bash = bash5For(context);
      const isSyntaxError = (text: string): boolean => isRejectedByBash(bash, text);
      const labels = SHADOW_SEEDS.flatMap((seed) =>
        fuzzCases("script", seed, SHADOW_COUNT).flatMap((fuzz, index) => {
          const change = shadowChange(fuzz.text, fuzz.path, isSyntaxError);
          const label = change && checkedScriptChange(change, fuzz, { bash, make: undefined });
          return label === undefined
            ? []
            : [`${seed}#${index} ${change?.old}->${change?.new}: ${label}`];
        }),
      );

      expect(labels.filter((label) => !label.includes(": ADR-048:"))).toEqual([]);
    },
    SHADOW_TIMEOUT_MS,
  );

  it("explain each changed decision of a fixture script or command string", (context) => {
    const bash = bash5For(context);
    const isSyntaxError = (text: string): boolean => isRejectedByBash(bash, text);
    const changes = recordedProjects().flatMap((project, index) =>
      scriptTexts(project).flatMap(({ path, text }) => {
        const change = shadowChange(text, path, isSyntaxError);
        return change === undefined ? [] : [{ index, change }];
      }),
    );

    expect(
      changes.map(({ index, change }) => `${index} ${change.path}: ${change.old}->${change.new}`),
    ).toEqual([]);
  });
});
