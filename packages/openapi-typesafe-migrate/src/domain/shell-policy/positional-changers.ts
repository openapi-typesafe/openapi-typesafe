import { commandRoles } from "../command-roles.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import {
  builtinReplacements,
  isOpenEval,
  NO_SOURCED_FUNCTIONS,
  type SourcedFunctionNames,
} from "./builtin-replacements.js";
import { calledFunction } from "./command-programs.js";
import { isSourceCommand } from "./source-paths.js";

/**
 * The commands of a script that may change its positional parameters (positional-sets.ts), and
 * how (ADR-048, sixth review of stage 1): the `set` and `shift` builtins, and code the tool does
 * not read that runs in the same shell, which may do either: a source (the file may `shift`),
 * an eval of text the run gives, and a `set` or `shift` an alias or code like that takes over.
 * A `set` or `shift` that a function of the project replaces (builtin-replacements.ts) runs
 * the function, which changes only its own parameters: it is no change.
 */

export const SET = "set";
export const SHIFT = "shift";
/** A change the tool does not read: the parameters may be any words after it. */
export const UNKNOWN_CHANGE = "unknown";

export type ChangeKind = typeof SET | typeof SHIFT | typeof UNKNOWN_CHANGE;

/** A command that may change the parameters, and how. */
export interface Changer {
  readonly invocation: Invocation;
  readonly kind: ChangeKind;
}

/** The commands of a text, with what the files it sources define; none is read without. */
export interface ParameterText {
  readonly invocations: readonly Invocation[];
  readonly sourced?: SourcedFunctionNames | undefined;
}

/** What is read once of a text, by its commands and by what its sources define. */
type TextCache<Value> = WeakMap<readonly Invocation[], WeakMap<SourcedFunctionNames, Value>>;

/** The value `cache` keeps for a text, read when first asked. */
export function readOnce<Value extends object>(
  cache: TextCache<Value>,
  { invocations, sourced = NO_SOURCED_FUNCTIONS }: ParameterText,
  read: () => Value,
): Value {
  const byNames = cache.get(invocations) ?? new WeakMap<SourcedFunctionNames, Value>();
  cache.set(invocations, byNames);
  const value = byNames.get(sourced) ?? read();
  byNames.set(sourced, value);
  return value;
}

const CHANGERS: TextCache<readonly Changer[]> = new WeakMap();

/** How a command changes the parameters (above), or undefined for no change. */
function changeKindOf(
  invocation: Invocation,
  replacements: ReturnType<typeof builtinReplacements>,
): ChangeKind | undefined {
  const { words } = invocation;
  if (isSourceCommand(words) || isOpenEval(words)) {
    return UNKNOWN_CHANGE;
  }
  const program = commandRoles(words).program;
  const name = words[program ?? -1]?.value;
  if (program === undefined || (name !== SET && name !== SHIFT)) {
    return undefined;
  }
  if (!replacements.isReplaced(invocation, program)) {
    return name;
  }
  const isCall = calledFunction(invocation, replacements) !== undefined;
  return isCall && !replacements.isAfterUnshown(invocation) ? undefined : UNKNOWN_CHANGE;
}

/** The commands of a text that may change its parameters (above), found once per text. */
export const changersOf = (text: ParameterText): readonly Changer[] =>
  readOnce(CHANGERS, text, () => {
    const replacements = builtinReplacements(text.invocations, text.sourced);
    return text.invocations.flatMap((invocation) => {
      const kind = changeKindOf(invocation, replacements);
      return kind === undefined ? [] : [{ invocation, kind }];
    });
  });
