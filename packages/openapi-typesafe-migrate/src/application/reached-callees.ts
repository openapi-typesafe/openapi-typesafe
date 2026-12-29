import type { CallerGraph } from "../domain/call-graph/caller-graph.js";
import type { BodyKey } from "../domain/call-graph/graph-calls.js";
import type { ReachedBody } from "../domain/call-graph/reached-bodies.js";
import { bodyParts, textFile } from "../domain/call-graph/shell-bodies.js";
import type { ShellCalls } from "../domain/call-graph/shell-calls.js";
import type { JustGraphCalls } from "./just-graph-calls.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { type IsRunRead, readRuns } from "./read-runs.js";
import { lastSegment } from "./segment-index.js";

/**
 * The bodies whose callers' words reach a renamed generator, by the names a text calls them
 * (project-caller-graph.ts gives them to call-flag-accounting.ts).
 */

/** What a text names to run a body: a script file, a package.json script, a recipe, a function. */
export type CalleeKind = "file" | "script" | "recipe" | "function";

/**
 * The bodies of one kind and one name. A text that the graph did not read says only the name, so
 * it may mean each of them; a call that the graph read is one of the body it is of.
 */
export interface ReachedCallee {
  readonly kind: CalleeKind;
  readonly name: string;
  /** The files that define them. */
  readonly paths: ReadonlySet<string>;
  /** The file of the first generator that gets their words, whose report names the step. */
  readonly owner: string;
  /** Whether the graph read a call of the name at a `path:line`. */
  readonly isReadAt: (location: string) => boolean;
  readonly isRunRead: IsRunRead;
}

/** Whether the plan renamed a generator in a file, or in one script of a manifest. */
export type IsRenamed = (path: string, script: string | undefined) => boolean;

const KINDS: ReadonlyMap<string, CalleeKind> = new Map([
  ["script", "file"],
  ["manifest", "script"],
  ["recipe", "recipe"],
  ["function", "function"],
  ["name", "function"],
]);
const MANIFEST = "manifest";
const KEY_SEPARATOR = "\u0000";
const LOCATION_SEPARATOR = ":";

/** Whether the plan renamed the generator of a body. */
function isRenamedBody(body: BodyKey, isRenamed: IsRenamed): boolean {
  const [kind, path = "", name] = bodyParts(body);
  return isRenamed(textFile(path), kind === MANIFEST ? name : undefined);
}

/** The names a text calls a body by: a recipe's own and its aliases. */
function namesOf(body: BodyKey, kind: CalleeKind, recipes: RecipeNames): readonly string[] {
  const [, path = "", name = ""] = bodyParts(body);
  if (kind === "file") {
    return [lastSegment(path)];
  }
  return kind === "recipe" ? (recipes.get(body) ?? []) : [name];
}

type RecipeNames = ReadonlyMap<BodyKey, readonly string[]>;

/** What the front-ends of the graph read of the texts (above). */
interface FrontEnds {
  readonly justfiles: JustGraphCalls;
  readonly callsOf: (path: string) => ShellCalls | undefined;
}

/** The tests of what the graph and the index read at a `path:line`. */
interface Readings {
  readonly isRunRead: IsRunRead;
  readonly isCallRead: (location: string, name: string) => boolean;
}

/**
 * Whether the graph reads a call of a function's name in a shell text. It knows which of the
 * definitions of the name the call runs, so its answer holds also where that one is no callee.
 */
function readCalls(callsOf: FrontEnds["callsOf"]): Readings["isCallRead"] {
  const known = new Map<string, ReadonlySet<string>>();
  return (location, name) => {
    const path = location.slice(0, location.lastIndexOf(LOCATION_SEPARATOR));
    const key = [path, name].join(KEY_SEPARATOR);
    const places =
      known.get(key) ??
      new Set(
        callsOf(path)
          ?.callsOf(name)
          .map((call) => call.location),
      );
    known.set(key, places);
    return places.has(location);
  };
}

/** The callees of the bodies by kind and name (above). */
function calleesOf(
  bodies: readonly ReachedBody[],
  recipes: RecipeNames,
  { isRunRead, isCallRead }: Readings,
): ReachedCallee[] {
  const found = new Map<string, ReachedCallee & { paths: Set<string>; readAt: Set<string> }>();
  for (const { body, owner, readAt } of bodies) {
    const [part = "", textPath = ""] = bodyParts(body);
    const kind = KINDS.get(part);
    for (const name of kind === undefined ? [] : namesOf(body, kind, recipes).filter(Boolean)) {
      const key = [kind, name].join(KEY_SEPARATOR);
      const places = found.get(key)?.readAt ?? new Set<string>();
      const isReadAt = (location: string) =>
        places.has(location) || (kind === "function" && isCallRead(location, name));
      const callee = found.get(key) ?? {
        ...{ kind: kind as CalleeKind, name, paths: new Set<string>(), readAt: places },
        ...{ owner: textFile(bodyParts(owner)[1] ?? ""), isReadAt, isRunRead },
      };
      callee.paths.add(textFile(textPath));
      appendTo(places, readAt);
      found.set(key, callee);
    }
  }
  return [...found.values()];
}

function appendTo<T>(set: Set<T>, items: Iterable<T>): void {
  for (const item of items) {
    set.add(item);
  }
}

/** The callees of the graph whose words reach a generator that the plan renamed (above). */
export const calleesIn =
  (graph: CallerGraph, { justfiles, callsOf }: FrontEnds, index: ProjectCommandIndex | undefined) =>
  (isRenamed: IsRenamed): readonly ReachedCallee[] =>
    calleesOf(
      graph.reachedFrom((body) => isRenamedBody(body, isRenamed)),
      justfiles.recipeNames(),
      { isRunRead: readRuns(index?.commands ?? []), isCallRead: readCalls(callsOf) },
    );
