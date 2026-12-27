import type { OpenEdge } from "../closed-set.js";
import type { BodyKey, GraphCall, GraphSource } from "./caller-graph.js";
import { ALL_WORDS } from "./caller-slots.js";
import { bodyParts, nameBody } from "./shell-bodies.js";
import type { ShellCalls } from "./shell-calls.js";

/**
 * The calls into the bodies of shell texts (docs/architecture/migrate-call-graph.md): a
 * script's own commands are run by the calls of other files; a function definition by the
 * script's own commands after it, and through its name by the calls in function bodies and in
 * the files that source it. A body none of whose callers the project shows may be run by
 * anyone with any words.
 */

/** The calls of other files, which the project's front-ends give. */
export interface OuterCalls {
  /** The calls of other files that run the script at `path`. */
  readonly runsOf: (path: string) => readonly GraphCall[];
  /** The calls of other files of the function `name` that the file at `path` defines. */
  readonly namesOf: (path: string, name: string) => readonly GraphCall[];
}

export const NO_OUTER_CALLS: OuterCalls = { runsOf: () => [], namesOf: () => [] };

const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";
const SCRIPT = "script";
const FUNCTION = "function";
const HELD = "held";
const ALIAS = "alias";
/** The bodies that a caller outside the project may run; a name is only a hub of calls. */
const ENTRY_KINDS: ReadonlySet<string> = new Set([SCRIPT, FUNCTION, HELD, ALIAS]);

/** The call by which a function's name runs one of its definitions, with all its words. */
const nameCall = (path: string, name: string): GraphCall => ({
  from: nameBody(path, name),
  path,
  at: 0,
  location: path,
  pieces: [{ kind: "forward", slot: ALL_WORDS, isSplit: false, isOneField: false }],
  isSure: true,
  isEditable: false,
});

/** The graph source of the shell texts `textOf` gives, with the calls of other files. */
export function shellGraphSource(
  textOf: (path: string) => ShellCalls | undefined,
  outer: OuterCalls,
): GraphSource {
  const names = new Map<string, readonly GraphCall[]>();
  const nameCalls = (path: string, name: string): readonly GraphCall[] => {
    const key = nameBody(path, name);
    const known = names.get(key) ?? [
      ...(textOf(path)?.bodyCallsOf(name) ?? []),
      ...outer.namesOf(path, name),
    ];
    names.set(key, known);
    return known;
  };
  const callsInto = (body: BodyKey): readonly GraphCall[] => {
    const [kind, path = "", name = "", at = "0"] = bodyParts(body);
    if (kind === SCRIPT) {
      return outer.runsOf(path);
    }
    if (kind === HELD) {
      // A held body is keyed by where its script word starts (heldBody).
      return textOf(path)?.heldCallsOf(Number(name)) ?? [];
    }
    if (kind === ALIAS) {
      return textOf(path)?.aliasUsesOf(name) ?? [];
    }
    if (kind !== FUNCTION) {
      return nameCalls(path, name);
    }
    const top = textOf(path)?.topCallsOf(name, Number(at)) ?? [];
    return nameCalls(path, name).length === 0 ? top : [...top, nameCall(path, name)];
  };
  const isRunnable = (body: BodyKey): boolean => ENTRY_KINDS.has(bodyParts(body)[0] ?? "");
  return {
    callsInto,
    entryOf: (body, calls) =>
      isRunnable(body) && calls.length === 0 ? NO_VISIBLE_CALLER : undefined,
  };
}
