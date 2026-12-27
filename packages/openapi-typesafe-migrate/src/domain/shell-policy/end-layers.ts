import { type CommandScope, parentOf, SCOPE_KINDS } from "../shell-invocations/command-scopes.js";
import type { ResolvedEvent } from "./function-effects.js";
import type { EffectNames } from "./prior-names.js";

/** A file a script sources, whose names it leaves as they are, or beside their earlier values. */
export interface EndLayer {
  readonly names: EffectNames;
  /** Whether it is sourced on some paths only: the names keep their earlier values too. */
  readonly isConditional: boolean;
}

/** Whether a scope is in the shell of `root`: a branch or a loop of it, not a subshell. */
function isInShell(scope: CommandScope, root: CommandScope): boolean {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at === root) {
      return true;
    }
    if (!SCOPE_KINDS[at.kind].isPartOfOuter) {
      return false;
    }
  }
  return false;
}

/**
 * The one file a script sources in its own shell, where it sources no other: on every path, or
 * on some (`[ -n "$V" ] || . ./b.sh`), when the names the script does not set keep the value
 * from before the script beside the file's (ADR-048, seventeenth review). The script's own
 * names are then worked out alone, over the file's layer (layered-effect.ts).
 */
export function layerOf(
  events: readonly ResolvedEvent[],
  root: CommandScope,
): EndLayer | undefined {
  const [only, ...others] = events.filter((event) => event.kind === "sourced");
  const left = only?.effect.left;
  if (only === undefined || others.length > 0 || left === undefined) {
    return undefined;
  }
  return isInShell(only.scope, root)
    ? { names: left, isConditional: !(only.isSure && only.scope === root) }
    : undefined;
}
