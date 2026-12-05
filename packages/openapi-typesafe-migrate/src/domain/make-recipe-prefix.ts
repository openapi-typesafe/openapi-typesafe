import { withContinuationsAsBlanks } from "./make-line-text.js";
import type { MakeAssignment } from "./make-line-types.js";

/**
 * The recipe prefix of a Makefile as GNU make 4.4 sets it (variable.c `set_special_var`): when
 * `.RECIPEPREFIX` is assigned, the first character of the variable's value starts each recipe
 * line from the next line on, and an empty value is a tab again. The value is the one make
 * stores: a recursive assignment (`=`, `define`) keeps its text unexpanded, so `$(X)` makes
 * `$` the prefix; a simple one (`:=`, `::=`, `:::=`) expands it first. `undefine` and `?=` leave
 * it as it is: make defines the variable before it reads a Makefile, and sets the prefix only
 * on a definition. The tool knows the value only where it is certain: not in a conditional
 * block, not in eval text, not from a shell (`!=`), and not when a simple value holds a
 * reference. Past an assignment it cannot read, the prefix is unknown, and the lines whose role
 * depends on it are uncertain (make-lines.ts).
 */

export const RECIPE_PREFIX_NAME = ".RECIPEPREFIX";
export const DEFAULT_RECIPE_PREFIX = "\t";

/** The value make stores for `.RECIPEPREFIX`, or undefined when the tool does not know it. */
export interface RecipePrefixState {
  readonly value: string | undefined;
  /** Whether the value is recursive, so `+=` appends its text unexpanded. */
  readonly isRecursive: boolean;
}

export const DEFAULT_PREFIX_STATE: RecipePrefixState = {
  value: "",
  isRecursive: true,
};

const UNKNOWN: RecipePrefixState = { value: undefined, isRecursive: true };
const DOLLAR = "$";
const LEADING_BLANKS_RE = /^[ \t]+/;
const SIMPLE_OPERATORS: ReadonlySet<string> = new Set([":=", "::=", ":::="]);
const RECURSIVE_OPERATOR = "=";

/** The character that starts recipe lines, or undefined when the tool does not know it. */
export function recipePrefixOf(state: RecipePrefixState): string | undefined {
  if (state.value === undefined) {
    return undefined;
  }
  return state.value === "" ? DEFAULT_RECIPE_PREFIX : (state.value[0] as string);
}

/** The value text of an assignment as make stores it before any expansion. */
const writtenValue = (text: string, { valueStart, valueEnd }: MakeAssignment): string =>
  withContinuationsAsBlanks(text.slice(valueStart, valueEnd)).replace(LEADING_BLANKS_RE, "");

/** The state after an assignment of `.RECIPEPREFIX` that the tool reads for certain. */
function assigned(state: RecipePrefixState, operator: string, value: string): RecipePrefixState {
  if (SIMPLE_OPERATORS.has(operator)) {
    return value.includes(DOLLAR) ? UNKNOWN : { value, isRecursive: false };
  }
  if (operator === RECURSIVE_OPERATOR) {
    return { value, isRecursive: true };
  }
  if (operator === "?=") {
    // Make defines the variable before it reads a Makefile, so `?=` never sets it.
    return state;
  }
  if (operator === "+=") {
    return appended(state, value);
  }
  return UNKNOWN;
}

/** `+=` joins the new text to the value with a blank, unless the value is empty. */
function appended(state: RecipePrefixState, value: string): RecipePrefixState {
  if (state.value === undefined || (!state.isRecursive && value.includes(DOLLAR))) {
    return UNKNOWN;
  }
  const joined = state.value === "" ? value : `${state.value} ${value}`;
  return { ...state, value: joined };
}

/** The prefix state after `assignment`, which the reader has just read in `text`. */
export function nextPrefixState(
  state: RecipePrefixState,
  assignment: MakeAssignment,
  context: { readonly text: string; readonly conditionalDepth: number },
): RecipePrefixState {
  if (assignment.name !== RECIPE_PREFIX_NAME || assignment.targets !== undefined) {
    return state;
  }
  if (context.conditionalDepth > 0 || assignment.isEvaluated) {
    return UNKNOWN;
  }
  return assigned(state, assignment.operator, writtenValue(context.text, assignment));
}
