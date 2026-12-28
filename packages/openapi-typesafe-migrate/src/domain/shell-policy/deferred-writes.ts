import { commandRoles } from "../command-roles.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  type BuiltinReplacements,
  builtinReplacements,
  isInFunction,
} from "./builtin-replacements.js";
import { commandWrites } from "./command-writes.js";
import { variableAttributes } from "./variable-attributes.js";
import { isExpandedWord } from "./word-writes.js";

/**
 * The writes that run at any time after a command (ADR-048, sixth review of stage 1): the
 * action of a `trap` runs on its signal, between any two later commands (`DEBUG` before each,
 * `ERR` after a failing one, `RETURN` after a function), so a name it writes may change after
 * any set the tool sees. Only an `EXIT` action runs after the script's last command, so it
 * changes no use. The action's own commands are read as any other (command-writes.ts); one
 * the run gives (`trap "$cmd" INT`), or that may run a function of the project, writes any
 * name. A `trap` in a function body may run before any command of the text.
 */

/** Writes that run at any time from `from` on: of the names, or of any name (undefined). */
export interface DeferredWrites {
  readonly from: number;
  readonly names: ReadonlySet<string> | undefined;
}

const TRAP = "trap";
const END_OF_OPTIONS = "--";
const OPTION_PREFIX = "-";
/** The signals whose action runs after every use: the end of the shell. */
const END_SIGNALS: ReadonlySet<string> = new Set(["EXIT", "0", "SIGEXIT"]);
/** An action that resets or ignores the signals: it runs no code. */
const NO_ACTIONS: ReadonlySet<string> = new Set(["", "-"]);
const NO_SOURCE = (): boolean => false;
const COMPUTED_RE = /[$`]/;

/** The action word of a `trap` that runs code on a signal other than the end, if any. */
function trapAction(operands: readonly ShellWord[]): ShellWord | undefined {
  const [first, ...rest] = operands;
  const action = first?.value === END_OF_OPTIONS ? rest[0] : first;
  const signals = operands.slice(operands.indexOf(action as ShellWord) + 1);
  const isPrint = action?.value.startsWith(OPTION_PREFIX) === true && action.value !== "-";
  if (action === undefined || isPrint || signals.length === 0 || NO_ACTIONS.has(action.value)) {
    return undefined;
  }
  const isEndOnly = signals.every((word) => END_SIGNALS.has(word.value.toUpperCase()));
  return isEndOnly ? undefined : action;
}

/** The names an action's text writes, or undefined for any name. */
function actionWrites(text: string, replacements: BuiltinReplacements): Set<string> | undefined {
  const nested = findInvocations(text).invocations;
  const context = {
    ...{ replacements: builtinReplacements(nested), isReadSource: NO_SOURCE },
    attributes: variableAttributes(nested),
  };
  const names = new Set<string>();
  for (const invocation of nested) {
    const program = commandRoles(invocation.words).program;
    const word = invocation.words[program ?? -1];
    const writes = commandWrites(invocation, context);
    // A program the run names may name any function of the text, which the action's own
    // reading does not hold: it may write any name.
    const mayRunOther =
      word !== undefined && (COMPUTED_RE.test(word.raw) || replacements.mayRunOther(word.value));
    if (writes.kind === "unknown" || mayRunOther) {
      return undefined;
    }
    const { sets, ends, unsets, locals } = writes;
    for (const one of [...sets.map((set) => set.name), ...ends, ...unsets, ...locals]) {
      names.add(one);
    }
  }
  return names;
}

/** The deferred writes of a text's commands (above), in text order. */
export function deferredWrites(
  invocations: readonly Invocation[],
  replacements: BuiltinReplacements,
): DeferredWrites[] {
  return invocations.flatMap((invocation): DeferredWrites[] => {
    const { words } = invocation;
    const program = commandRoles(words).program;
    if (program === undefined || words[program]?.value !== TRAP) {
      return [];
    }
    if (replacements.isReplaced(invocation, program)) {
      // What runs then is read as a command that may write any name (command-writes.ts).
      return [];
    }
    const action = trapAction(words.slice(program + 1));
    if (action === undefined) {
      return [];
    }
    const from = isInFunction(invocation) ? 0 : (words[0]?.start ?? 0);
    const names = isExpandedWord(action.raw) ? undefined : actionWrites(action.value, replacements);
    return [{ from, names }];
  });
}

/** Whether a deferred write may change a name at an offset. */
export const isDeferredAt = (
  deferred: readonly DeferredWrites[],
  name: string,
  offset: number,
): boolean =>
  deferred.some((one) => offset > one.from && (one.names === undefined || one.names.has(name)));
