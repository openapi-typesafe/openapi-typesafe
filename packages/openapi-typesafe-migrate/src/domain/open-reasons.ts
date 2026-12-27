import type { UnseenValue } from "./migration-findings.js";

/**
 * Why the text of a word, or of a piece of it, is open: the run gives text that the tool does
 * not know (ADR-048, "Fail closed"). Every reader that cannot prove a value says so with one of
 * these, never with a flag of its own, and the policy reads them in one place
 * (shell-policy/word-knowledge.ts).
 */
export type OpenReason =
  /** `$X`, `${X}`, `$1`: no set proves the value at this use, or the run may replace it. */
  | "parameter"
  /** `$(…)`, `` `…` ``: the output of a command. */
  | "substitution"
  /** `$((…))`: a number the run computes. */
  | "arithmetic"
  /** An expansion another tool fills before the shell runs (`${{ … }}`, `{{ … }}`, a matrix). */
  | "hole"
  /** The shell splits the word at field separators the tool does not follow (IFS). */
  | "split"
  /** make may take the value from its command line or the environment (`?=`). */
  | "make-command-line"
  /** npm gives the value from the `config` of package.json, which npm config may replace. */
  | "npm-config"
  /** The value comes from text the tool did not read (an unread include, a computed part). */
  | "unread-source";

/**
 * The reason a step names for a word whose text is open, as the report words it: a record over
 * every reason, so a new reason fails the build until it says how the report words it.
 */
const UNSEEN_VALUES: Readonly<Record<OpenReason, UnseenValue>> = {
  parameter: "unknown",
  substitution: "unknown",
  arithmetic: "unknown",
  hole: "unknown",
  split: "unknown",
  "make-command-line": "make-command-line-or-environment",
  "npm-config": "npm-config-or-environment",
  "unread-source": "unknown",
};

/** The reason a step names for a word whose text is open (above). */
export const unseenValueOf = (reason: OpenReason): UnseenValue => UNSEEN_VALUES[reason];
