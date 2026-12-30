import type { WrittenPlace } from "../domain/call-graph/call-places.js";
import type { CallerGraph } from "../domain/call-graph/caller-graph.js";
import type { BodyKey } from "../domain/call-graph/graph-calls.js";
import type { ReachedBody } from "../domain/call-graph/reached-bodies.js";
import { SeenFlags } from "../domain/call-graph/seen-flags.js";
import { bodyParts, textFile } from "../domain/call-graph/shell-bodies.js";
import type { ShellCalls } from "../domain/call-graph/shell-calls.js";
import { HostFiles } from "./host-files.js";
import { IndexAnswers } from "./index-answers.js";
import type { JustGraphCalls } from "./just-graph-calls.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { lastSegment } from "./segment-index.js";

/**
 * The bodies whose callers' words reach a renamed generator, by the names a text calls them
 * (project-caller-graph.ts gives them to call-flag-accounting.ts).
 */

/**
 * Whether there is an answer record for a call at a place, which writes the callee as `word`:
 * a reader saw it reach the body with all the flags, or proved that it runs another.
 */
type IsAnswered = (at: WrittenPlace, word: string, flags: readonly string[]) => boolean;

/**
 * What a text names to run a body: a script file, a package.json script, a recipe, a function,
 * or a task of a TOML file.
 */
export type CalleeKind = "file" | "script" | "recipe" | "function" | "task";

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
  readonly isAnswered: IsAnswered;
}

/** The callees of a plan, and the reader of the texts that may call them. */
export interface ReachedCallees {
  readonly callees: readonly ReachedCallee[];
  readonly hosts: HostFiles;
  /** The texts of the files as the graph read them. */
  readonly texts: ReadonlyMap<string, string>;
}

/** No callee: a plan with no call graph, whose files the net reads for make alone. */
export const noCallees = (project: ReadonlySet<string> = new Set()): ReachedCallees => ({
  callees: [],
  hosts: new HostFiles(undefined, project),
  texts: new Map(),
});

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
  readonly texts: ReadonlyMap<string, string>;
  readonly justfiles: JustGraphCalls;
  readonly callsOf: (path: string) => ShellCalls | undefined;
}

/**
 * The calls of a function's name that the graph reads in a shell text. It knows which definition
 * each runs, so its answer holds also where that one is no callee.
 */
function functionCalls({ callsOf }: FrontEnds): (path: string, name: string) => SeenFlags {
  const known = new Map<string, SeenFlags>();
  return (path, name) => {
    const key = [path, name].join(KEY_SEPARATOR);
    const seen = known.get(key) ?? new SeenFlags();
    if (!known.has(key)) {
      for (const call of callsOf(path)?.callsOf(name) ?? []) {
        seen.addCall(call);
      }
      known.set(key, seen);
    }
    return seen;
  };
}

/**
 * How the calls of each kind of callee are answered, `seen` holding those of its bodies: a call
 * that was seen answers for its own flags alone.
 */
function answersOf(read: FrontEnds, index: IndexAnswers) {
  const functions = functionCalls(read);
  const ownCalls = (kind: CalleeKind, name: string, path: string) =>
    kind === "function"
      ? [functions(path, name)]
      : // The words after `just` may be written where a script of the name is looked for.
        [read.justfiles.callsNamed(name), kind === "script" ? index.scripts.get(name) : undefined];
  return (kind: CalleeKind, name: string, seen: readonly SeenFlags[]): IsAnswered =>
    (at, word, flags) => {
      const calls = [...seen, ...ownCalls(kind, name, at.path)].flatMap(
        (one) => one?.flagsAt(at) ?? [],
      );
      const isOther = kind === "script" || kind === "recipe";
      return calls.length > 0
        ? calls.some((one) => flags.every((flag) => one.has(flag)))
        : isOther && index.runsOther(kind === "recipe", at, word, flags);
    };
}

/** The callees of the bodies by kind and name (above). */
function calleesOf(
  bodies: readonly ReachedBody[],
  read: FrontEnds,
  answered: ReturnType<typeof answersOf>,
): ReachedCallee[] {
  const found = new Map<string, ReachedCallee & { paths: Set<string>; seen: SeenFlags[] }>();
  const recipes = read.justfiles.recipeNames();
  for (const { body, owner, seen } of bodies) {
    const [part = "", textPath = ""] = bodyParts(body);
    const kind = KINDS.get(part);
    for (const name of kind === undefined ? [] : namesOf(body, kind, recipes).filter(Boolean)) {
      const key = [kind, name].join(KEY_SEPARATOR);
      const calls = found.get(key)?.seen ?? [];
      const callee = found.get(key) ?? {
        ...{ kind: kind as CalleeKind, name, paths: new Set<string>(), seen: calls },
        owner: textFile(bodyParts(owner)[1] ?? ""),
        isAnswered: answered(kind as CalleeKind, name, calls),
      };
      callee.paths.add(textFile(textPath));
      calls.push(seen);
      found.set(key, callee);
    }
  }
  return [...found.values()];
}

/** The callees of the graph whose words reach a generator that the plan renamed (above). */
export const calleesIn =
  (graph: CallerGraph, read: FrontEnds, index: ProjectCommandIndex | undefined, hosts: HostFiles) =>
  (isRenamed: IsRenamed): ReachedCallees => {
    const bodies = graph.reachedFrom((body) => isRenamedBody(body, isRenamed));
    const answered = answersOf(read, new IndexAnswers(index));
    return { callees: calleesOf(bodies, read, answered), hosts, texts: read.texts };
  };
