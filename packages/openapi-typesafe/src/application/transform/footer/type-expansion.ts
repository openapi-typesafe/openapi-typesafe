import type { MemberIndex } from "../member-index.js";
import type { Evaluated, Evaluation } from "./evaluation.js";

/** The part of the evaluator that the rules about intersections use (ADR-027). */
export interface TypeExpansion {
  membersOf(value: Evaluated): readonly Evaluation[];
  /** The members of the object types this evaluator reads, by key. */
  readonly memberIndex: MemberIndex;
}
