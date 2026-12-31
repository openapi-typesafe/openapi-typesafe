import type { MakeAssignmentHead } from "./make-definitions.js";
import type { MakeWord, TextRange } from "./make-line-text.js";

/** What make reads of a Makefile's lines (make-lines.ts), and the state of the reading. */

/** A variable assignment: the variable, its operator and modifiers, where its value is. */
export interface MakeAssignment {
  readonly name: string;
  readonly operator: string;
  readonly start: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  /** The targets an assignment for some targets only sets the variable for. */
  readonly targets: readonly string[] | undefined;
  readonly isOverride: boolean;
  readonly isExport: boolean;
  readonly isPrivate: boolean;
  /** In text that `$(eval …)` reads: make runs it where it expands the call, not in order. */
  readonly isEvaluated: boolean;
}

/** A conditional directive: where it is, and whether it opens, continues or closes a block. */
export interface MakeConditional {
  readonly start: number;
  readonly kind: "if" | "else" | "else-if" | "endif";
}

/** A rule: its targets, its prerequisites, and its recipe (an inline one and recipe lines). */
export interface MakeRule {
  readonly start: number;
  readonly end: number;
  readonly targets: readonly string[];
  readonly prerequisites: readonly string[];
  /** The prerequisites that `$^` gives: those before a `|`. */
  readonly inputs: readonly string[];
  /** Whether `::` ends the targets: make runs each such rule of a target apart from the others. */
  readonly isDoubleColon: boolean;
  readonly recipes: readonly TextRange[];
  /** The character that starts each recipe line of the rule (`.RECIPEPREFIX`, a tab by default). */
  readonly recipePrefix: string;
}

/** `export NAME …` or `unexport NAME …` without a value: a list of names, or all variables. */
export interface MakeExportLine {
  readonly start: number;
  readonly isExport: boolean;
  readonly names: readonly string[];
}

/** An `include` directive (also `-include`, `sinclude`) and the files it names, as written. */
export interface MakeInclude extends TextRange {
  readonly paths: readonly MakeWord[];
}

/** What make reads of a Makefile; `hidden` is make's own text (comments, directives). */
export interface MakeLines {
  readonly assignments: MakeAssignment[];
  readonly conditionals: MakeConditional[];
  readonly rules: MakeRule[];
  readonly exports: MakeExportLine[];
  readonly includes: MakeInclude[];
  readonly hidden: TextRange[];
  /**
   * Lines whose role make decides from what the tool does not know (an unknown recipe prefix, a
   * rule head that only an expansion makes one), or where make stops: read as shell text, each
   * rename there becomes a manual step, never an edit (makefile-scripts.ts `uncertainReads`).
   */
  readonly uncertain: UncertainText[];
}

/** Which part of a text to read: `fileStarts` are where the text of another file starts. */
export interface MakeReadOptions {
  readonly from?: number;
  readonly to?: number;
  readonly fileStarts?: ReadonlySet<number>;
  readonly isEvaluated?: boolean;
}

export interface Reader {
  readonly text: string;
  readonly to: number;
  readonly isEvaluated: boolean;
  readonly found: MakeLines;
  /** The recipe of the rule that the next recipe line belongs to. */
  recipes: TextRange[] | undefined;
  /** How make reads `.RECIPEPREFIX` so far (make-recipe-prefix.ts). */
  prefix: RecipePrefixState;
  /** How many conditional blocks are open where the reading is. */
  conditionalDepth: number;
}

/** One logical line, and the part of it before its comment. */
export interface Line extends TextRange {
  readonly content: TextRange;
}

export const hideComment = (found: MakeLines, line: Line): void => {
  if (line.content.end < line.end) {
    found.hidden.push({ start: line.content.end, end: line.end });
  }
};

/** An assignment without targets, from its value's place. */
export function assignmentOf(
  reader: Reader,
  head: MakeAssignmentHead,
  fields: AssignmentFields,
): MakeAssignment {
  return {
    ...fields,
    isOverride: head.modifiers.has("override"),
    isExport: head.modifiers.has("export"),
    isPrivate: head.modifiers.has("private"),
    isEvaluated: reader.isEvaluated,
  };
}

export type AssignmentFields = Pick<
  MakeAssignment,
  "name" | "operator" | "start" | "valueStart" | "valueEnd" | "targets"
>;

/** The value make stores for `.RECIPEPREFIX`, or undefined when the tool does not know it. */
export interface RecipePrefixState {
  readonly value: string | undefined;
  /** Whether the value is recursive, so `+=` appends its text unexpanded. */
  readonly isRecursive: boolean;
}

/**
 * Why the tool does not know the role of make text:
 * - `rejected-line`: a line that is no rule, assignment or directive and holds no reference;
 *   make stops on it ("missing separator"), so it runs nothing of the Makefile.
 * - `computed-line`: a line that is no rule, assignment or directive as written but holds a
 *   reference: make expands it, and may read the value as a rule head whose recipe follows `;`,
 *   or stop on it.
 * - `recipe-outside-rule`: a line that starts with the recipe prefix outside a rule the tool
 *   reads; make runs it for a rule head it computes (`$(call head,gen)`) or stops on it.
 * - `unknown-prefix`: a line of a rule whose recipe prefix (`.RECIPEPREFIX`) the tool does not
 *   know, which may be a recipe line or not.
 * - `deep-eval`: eval text nested deeper than the tool reads it.
 * - `deep-paste`: a value of shell syntax past the bounds of one use (paste-choices.ts): it
 *   nests too deep, pastes itself, or makes the line too long; the line is read with the
 *   reference as one word.
 * - `conditional-value`: a value of shell syntax whose alternatives disagree here: the branches
 *   of a conditional, or the values of the targets make builds the recipe for.
 * - `shared-value`: value text that recipes read with different programs (target values).
 */
export type UncertainCause =
  | "rejected-line"
  | "computed-line"
  | "recipe-outside-rule"
  | "unknown-prefix"
  | "deep-eval"
  | "deep-paste"
  | "conditional-value"
  | "shared-value";

/**
 * Make text whose role the tool does not know: an uncertain line, with the recipe prefix make
 * reads it with (undefined when the tool does not know it), or eval text past the depth read.
 */
export interface UncertainText extends TextRange {
  readonly cause: UncertainCause;
  readonly recipePrefix: string | undefined;
  /** The eval calls inside the text past the depth read: each expands to empty text. */
  readonly holes?: readonly TextRange[];
}
