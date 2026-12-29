import type { OpenEdge } from "../closed-set.js";
import type { ManifestPattern } from "../package-script-sites.js";
import { ALL_WORDS } from "./caller-slots.js";
import { type BodyKey, type GraphCall, type GraphSource, OWN_NAMES } from "./graph-calls.js";
import { bodyParts, nameBody, patternBody } from "./shell-bodies.js";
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
  /**
   * The calls that run the script `name` of the manifest at `manifest`, or that write the
   * pattern `name` there (manifest-calls.ts).
   */
  readonly scriptRunsOf?: ((manifest: string, name: string) => readonly GraphCall[]) | undefined;
  /** The patterns of names that may run that script (`npm run "$S"`). */
  readonly namePatternsOf?:
    | ((manifest: string, name: string) => readonly ManifestPattern[])
    | undefined;
  /** The calls into a recipe of a justfile, or into the hub of its unnamed ones (just-calls.ts). */
  readonly recipeCallsOf?: ((body: BodyKey) => readonly GraphCall[]) | undefined;
  /** Who else may run that script, whatever its seen calls. */
  readonly scriptEntryOf?: ((manifest: string, name: string) => OpenEdge | undefined) | undefined;
}

export const NO_OUTER_CALLS: OuterCalls = { runsOf: () => [], namesOf: () => [] };

const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";
const SCRIPT = "script";
const FUNCTION = "function";
const HELD = "held";
const ALIAS = "alias";
const MANIFEST = "manifest";
const PATTERN = "pattern";
const RECIPE_KINDS: ReadonlySet<string> = new Set(["recipe", "any-recipe", "named-recipe"]);
/** The bodies that a caller outside the project may run; a name is only a hub of calls. */
const ENTRY_KINDS: ReadonlySet<string> = new Set([SCRIPT, FUNCTION, HELD, ALIAS]);

/** The call by which a hub (a function's name) runs one of its bodies, with all its words. */
const hubCall = (from: BodyKey, path: string): GraphCall => ({
  from,
  path,
  at: 0,
  location: path,
  pieces: [{ kind: "forward", slot: ALL_WORDS, isSplit: false, isOneField: false }],
  names: OWN_NAMES,
  isSure: true,
  isEditable: false,
});

/**
 * Who else may run a body: anyone, for a runnable body none of whose callers the project
 * shows (a file that runs itself is first run by another); a manifest script by its own rule
 * (manifest-calls.ts).
 */
function entryOf(body: BodyKey, calls: readonly GraphCall[], outer: OuterCalls) {
  const [kind = "", path = "", name = ""] = bodyParts(body);
  if (kind === MANIFEST) {
    return outer.scriptEntryOf?.(path, name);
  }
  const isShown = calls.some((call) => kind !== SCRIPT || call.path !== path);
  return ENTRY_KINDS.has(kind) && !isShown ? NO_VISIBLE_CALLER : undefined;
}

/** The calls of a script by its name, and by the patterns of names that may be it. */
const manifestCalls = (manifest: string, name: string, outer: OuterCalls) => [
  ...(outer.scriptRunsOf?.(manifest, name) ?? []),
  ...(outer.namePatternsOf?.(manifest, name) ?? []).map((one) =>
    hubCall(patternBody(one.manifest, one.pattern), manifest),
  ),
];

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
    if (kind === MANIFEST) {
      return manifestCalls(path, name, outer);
    }
    if (kind === PATTERN) {
      return outer.scriptRunsOf?.(path, name) ?? [];
    }
    if (RECIPE_KINDS.has(kind ?? "")) {
      return outer.recipeCallsOf?.(body) ?? [];
    }
    if (kind === ALIAS) {
      return textOf(path)?.aliasUsesOf(name) ?? [];
    }
    if (kind !== FUNCTION) {
      return nameCalls(path, name);
    }
    const top = textOf(path)?.topCallsOf(name, Number(at)) ?? [];
    return nameCalls(path, name).length === 0 ? top : [...top, hubCall(nameBody(path, name), path)];
  };
  return { callsInto, entryOf: (body, calls) => entryOf(body, calls, outer) };
}
