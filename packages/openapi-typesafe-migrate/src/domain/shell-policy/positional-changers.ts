import { commandRoles } from "../command-roles.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { builtinReplacements, isOpenEval } from "./builtin-replacements.js";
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

/** The changers of each script, and the kind of each changer. */
const CHANGERS = new WeakMap<readonly Invocation[], readonly Invocation[]>();
const KINDS = new WeakMap<Invocation, ChangeKind>();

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

/** The commands of a script that may change its parameters (above), found once per script. */
export function changersOf(invocations: readonly Invocation[]): readonly Invocation[] {
  const known = CHANGERS.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const replacements = builtinReplacements(invocations);
  const found = invocations.filter((invocation) => {
    const kind = changeKindOf(invocation, replacements);
    if (kind !== undefined) {
      KINDS.set(invocation, kind);
    }
    return kind !== undefined;
  });
  CHANGERS.set(invocations, found);
  return found;
}

/** How a changer changes the parameters; undefined for a command changersOf did not find. */
export const changeKind = (changer: Invocation): ChangeKind | undefined => KINDS.get(changer);
