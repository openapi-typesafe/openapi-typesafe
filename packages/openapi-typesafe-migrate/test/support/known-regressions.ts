import type { DecisionChange } from "./intended-differences.js";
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

/** Step 4 closed every known regression; the list stays for the ones a later step finds. */
export const KNOWN_REGRESSIONS: readonly KnownRegression[] = [];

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
