import type { OpenReason } from "../open-reasons.js";
import type { WordSpan } from "../word-places.js";

/**
 * Why a command was not renamed (ADR-048, "Fail closed"): each word of its argv that the argv
 * rule (argv-roles.ts) does not prove. proven-rename.ts turns a refusal into the step that keeps
 * the name; it is a type of its own, apart from the proof, as the step reads it and the change
 * does not.
 */
export type RenameRefusal =
  /** A word the argv rule gives no role: open after the spec, or text that is no plain path. */
  | { readonly kind: "free-word"; readonly span: WordSpan; readonly reason?: OpenReason }
  /** An old flag whose characters quotes split, so it has no one place to edit. */
  | { readonly kind: "split-flag"; readonly flag: string; readonly span: WordSpan }
  /** The generator's name is not written in one piece, so it has no one place to edit. */
  | { readonly kind: "split-name" }
  /** A word whose known values hold old flags, which are the variable's to rename. */
  | {
      readonly kind: "flags-in-variable";
      readonly flags: readonly string[];
      readonly span: WordSpan;
    };
