import type { OpenReason } from "../open-reasons.js";

/**
 * A piece of a word as the policy knows it (ADR-048, "Fail closed"): its text, the values the
 * run may give it, or open, with the reason. `isQuoted` says whether the piece is in double
 * quotes, so the shell does not split what it gives into fields. The readers of values give
 * these pieces (shell-policy/word-knowledge.ts), and the automata of glued-flags.ts read them.
 */
export type KnowledgePiece =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "values";
      readonly values: readonly string[];
      readonly isQuoted: boolean;
    }
  | {
      readonly kind: "open";
      readonly reason: OpenReason;
      readonly isQuoted: boolean;
    };
