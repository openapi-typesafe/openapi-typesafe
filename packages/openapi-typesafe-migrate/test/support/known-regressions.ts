import type { DecisionChange } from "./intended-differences.js";
import {
  isListedFixture,
  MAKE_ENVIRONMENT_GAPS,
  MAKE_UNKNOWN_LOSSES,
} from "./make-oracle-cases.js";
import type { FuzzKind } from "./shell-fuzz.js";
import type { ProjectFiles } from "./shell-fuzz-tool.js";

/**
 * The decisions of rc.16 that the base of the refactor (af0df619) lost or weakened: a loss
 * (renamed or reported to nothing) or a rename that became a report. None is intended. Each
 * entry names its root cause, the step of ADR-048 that closes it, the words or lines it is about,
 * and a witness that still shows it: the test fails once a step closes it, so the entry goes.
 * The list must be empty when the refactor merges.
 */

/**
 * A file that shows a regression: the tool gives it `now`, where rc.16 gave `was`. A witness
 * from the fuzz grammar (`isFuzzCase`) stands for the fuzz corpus, so its entry need not explain
 * a change of the recorded dumps.
 */
export interface RegressionWitness {
  readonly isFuzzCase: boolean;
  readonly project: ProjectFiles;
  readonly path: string;
  readonly was: "renamed" | "reported";
  readonly now: "nothing" | "reported";
}

export interface KnownRegression {
  readonly name: string;
  readonly rootCause: string;
  readonly step: 4;
  readonly kinds?: readonly (FuzzKind | "fixture")[];
  /** Whether the regression is about this change, by its words or lines. */
  readonly isAbout: (change: DecisionChange) => boolean;
  readonly witness: RegressionWitness;
}

/**
 * The last step of ADR-048 that is done. Every list of open entries (known regressions, the
 * unverified gains of make-oracle-cases.ts, known misses and known gaps) holds only entries of a
 * later step, and at the last step (5) they are empty: that is the merge gate.
 */
export const REFACTOR_STEP_DONE = 3;
export const LAST_REFACTOR_STEP = 5;
/** The step that closes an unverified gain: make AST reading decides it. */
export const UNVERIFIED_GAIN_STEP = 4;

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** A witness of a fixture-like project: a Makefile whose report rc.16 gave and the base loses. */
const makefileWitness = (makefile: string): RegressionWitness => ({
  isFuzzCase: false,
  project: { files: { "package.json": MANIFEST, Makefile: makefile }, unlisted: {} },
  path: "Makefile",
  was: "reported",
  now: "nothing",
});

export const KNOWN_REGRESSIONS: readonly KnownRegression[] = [
  {
    name: "known regression (step 4): a value from outside the files could run the generator",
    rootCause:
      "rc.16 reported a recipe after an include; the base reads the included files and decides " +
      "nothing, but a variable that only the environment or a file the tool cannot see sets " +
      "can make make run the generator (KNOWN_GAPS, ADR-015): the make AST reports the flags " +
      "after such a reference",
    step: 4,
    kinds: ["fixture"],
    isAbout: (change) => isListedFixture(MAKE_ENVIRONMENT_GAPS, change),
    witness: makefileWitness("-include $(wildcard .env)\ngen:\n\t$(GEN) a.yaml -it\n"),
  },
  {
    name: "known regression (step 4): make stops on the file, so ADR-015's rule must decide",
    rootCause:
      "rc.16 reported a recipe after an include; the base decides nothing, while make stops " +
      "with an error on the file (a missing mandatory include), so it cannot show the report " +
      "wrong; the make AST gives a value that no line sets a step, as ADR-015 says",
    step: 4,
    kinds: ["fixture"],
    isAbout: (change) => isListedFixture(MAKE_UNKNOWN_LOSSES, change),
    witness: makefileWitness("include .env\ngen:\n\t$(GEN) a.yaml -it\n"),
  },
];

/** Whether a change weakens a decision of rc.16: a loss, or a rename that became a report. */
const isWeakened = (change: DecisionChange): boolean =>
  ((change.old === "renamed" || change.old === "reported") && change.new === "nothing") ||
  (change.old === "renamed" && change.new === "reported");

/** The known regression a change that weakens a decision is, or undefined. */
export function knownRegression(change: DecisionChange): KnownRegression | undefined {
  if (!isWeakened(change)) {
    return undefined;
  }
  const kind = change.kind ?? "fixture";
  return KNOWN_REGRESSIONS.find(
    (entry) => (entry.kinds?.includes(kind) ?? true) && entry.isAbout(change),
  );
}
