/**
 * The outcomes the accounting of "Fail closed" (ADR-048, stage (b)) gives the mentions of the
 * old generator left in a final text: covered by a step, safe for a closed reason, or
 * unaccounted (mention-accounting.ts).
 */

/** Why a mention left in a text runs nothing. */
export type SafeReason =
  | "comment"
  | "prose"
  | "url"
  | "dependency-key"
  | "package-definition"
  | "printed-text"
  | "data-value"
  | "non-run-file";

/** The one outcome of a mention (above). */
export type MentionOutcome =
  | { readonly kind: "step" }
  | { readonly kind: "safe"; readonly reason: SafeReason }
  | { readonly kind: "unaccounted" };

/** The outcome of each line of a text that names the old generator. */
export type LineOutcomes = Map<number, MentionOutcome>;

export const UNACCOUNTED: MentionOutcome = { kind: "unaccounted" };
export const safe = (reason: SafeReason): MentionOutcome => ({ kind: "safe", reason });

/** Whether an outcome is stronger than another for one line: an unaccounted mention wins. */
const isStronger = (outcome: MentionOutcome, than: MentionOutcome | undefined): boolean =>
  than === undefined || (outcome.kind === "unaccounted" && than.kind !== "unaccounted");

/** Sets the outcome of a line unless the line already has a stronger one. */
export function putOutcome(outcomes: LineOutcomes, line: number, outcome: MentionOutcome): void {
  if (isStronger(outcome, outcomes.get(line))) {
    outcomes.set(line, outcome);
  }
}
