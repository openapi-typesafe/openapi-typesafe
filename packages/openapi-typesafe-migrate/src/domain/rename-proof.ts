import type { Span } from "./source/span.js";

/**
 * The proof a command rename carries (ADR-048, "Fail closed"): the generator's argv was read by
 * the argv rule (shell-policy/argv-roles.ts), every old flag in it has its own edit in the same
 * change, and the open words it accepts are named. Only shell-policy/proven-rename.ts builds one:
 * the brand below has no value outside the type, so no other module can write the object, and
 * test/no-proof-casts.test.ts fails on a cast to it.
 */

declare const PROVEN: unique symbol;

/** What proves a command rename (above). */
export interface RenameProof {
  readonly [PROVEN]: true;
  /** The edits of the old flags renamed with the name. */
  readonly flagEdits: readonly Span[];
  /** An open word accepted as the spec, the one free word of the argv (`"$SPEC"`). */
  readonly openSpec: Span | undefined;
  /** Open values of known options (`-o "$OUT"`), the accepted risk of the third review. */
  readonly openValues: readonly Span[];
}

/**
 * The key a `command-renamed` change keeps its proof under. A symbol, so the report, the log
 * and the comparisons of findings by their JSON text read the change as before.
 */
export const RENAME_PROOF: unique symbol = Symbol("rename-proof");

/** The part of a `command-renamed` change that holds its proof, which proven-rename.ts builds. */
export interface ProvenRename {
  readonly [RENAME_PROOF]: RenameProof;
}
