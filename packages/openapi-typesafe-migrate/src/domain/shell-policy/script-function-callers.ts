import { type Finding, flagFindings, type Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { GENERATOR_VALUE_OPTIONS } from "../package-names.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { passedFlags } from "./caller-arguments.js";

/**
 * The callers of a function in the same script (`f -it`), and the renames of the old flags
 * they pass (ADR-048, sixteenth and seventeenth reviews). A call in another function that passes
 * on all its own words (`f() { g "$@"; }`) passes those of each caller of that function: the
 * calls that reach a function form a graph, read once with a visited set and an explicit stack,
 * so the work is linear in the calls however the chains branch or nest. Each call is a site: the
 * words it writes itself (without the `"$@"` it passes on) reach the generator. Where every site
 * writes its words as they are, each function of the graph reads its parameters in that one
 * command only, and no function calls itself or comes back to one that called it, the old flags
 * reach the generator alone: they are renamed at the sites, with the generator's name. Else each
 * site gets a step that names them.
 */

/** A call that passes words on to the function: where it is, and the words it writes. */
export interface FunctionCaller {
  readonly at: number;
  readonly words: readonly ShellWord[];
}

/** The calls that reach a function, and whether their old flags reach it alone (above). */
export interface FunctionCallers {
  readonly sites: readonly FunctionCaller[];
  readonly isSure: boolean;
}

/** The value of a word that is all the caller's words, quoted or not: `"$@"`, `$*`. */
const ALL_WORDS_RE = /^\$\{?[@*]\}?$/;
/** A parameter reference in a word's text: `$1`, `${2}`, `$@`, `$*`, `$#`. */
const PARAMETER_RE = /\$\{?[1-9@*#]/;
/** A whole word that is one parameter: `"$@"`, `$*`, `"$1"`, `${2}`. */
const PARAMETER_WORD_RE = /^\$\{?(?:[@*]|[1-9]\d*)\}?$/;

const programOf = (words: readonly ShellWord[]): ShellWord | undefined =>
  words[commandRoles(words).program ?? -1];

/** The words after the program of a command. */
const passedOn = (words: readonly ShellWord[]): ShellWord[] =>
  words.slice((commandRoles(words).program ?? 0) + 1);

const readsParameters = ({ words }: Invocation): boolean =>
  words.some((word) => PARAMETER_RE.test(word.raw));

/** The calls of a script by the name they run, and its commands that read parameters. */
interface CallIndex {
  readonly calls: ReadonlyMap<string, readonly Invocation[]>;
  /** The commands of each function body that read its parameters. */
  readonly readers: ReadonlyMap<string, readonly Invocation[]>;
}

const INDEXES = new WeakMap<readonly Invocation[], CallIndex>();

/** Adds a value to the list of a key. */
function addTo<T>(map: Map<string, T[]>, key: string, value: T): void {
  const known = map.get(key);
  if (known === undefined) {
    map.set(key, [value]);
  } else {
    known.push(value);
  }
}

/** The index of a script's commands, built once per script. */
function callIndex(invocations: readonly Invocation[]): CallIndex {
  const known = INDEXES.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const calls = new Map<string, Invocation[]>();
  const readers = new Map<string, Invocation[]>();
  for (const invocation of invocations) {
    const name = programOf(invocation.words)?.value;
    if (name !== undefined) {
      addTo(calls, name, invocation);
    }
    if (invocation.functionName !== undefined && readsParameters(invocation)) {
      addTo(readers, invocation.functionName, invocation);
    }
  }
  const index = { calls, readers };
  INDEXES.set(invocations, index);
  return index;
}

/** Whether `command` is the only command of the function `name` that reads its parameters. */
function isOnlyReader(name: string, command: Invocation, index: CallIndex): boolean {
  const readers = index.readers.get(name) ?? [];
  return readers.every((reader) => reader.words === command.words);
}

/** Whether the edges of a graph, between `nodes`, close a cycle (Kahn's algorithm). */
function hasCycle(nodes: ReadonlySet<string>, edges: readonly (readonly [string, string])[]) {
  const incoming = new Map([...nodes].map((node) => [node, 0]));
  const outgoing = new Map<string, string[]>();
  for (const [from, to] of edges) {
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
    addTo(outgoing, from, to);
  }
  const ready = [...nodes].filter((node) => incoming.get(node) === 0);
  let removed = 0;
  for (let node = ready.pop(); node !== undefined; node = ready.pop()) {
    removed += 1;
    for (const next of outgoing.get(node) ?? []) {
      const left = (incoming.get(next) ?? 0) - 1;
      incoming.set(next, left);
      if (left === 0) {
        ready.push(next);
      }
    }
  }
  return removed < nodes.size;
}

/** Where the body of the function a command runs in starts; 0 outside a function. */
export function definedAt({ scope }: Invocation): number {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at.kind === "function") {
      return at.span.start;
    }
  }
  return 0;
}

/**
 * The calls of a function that may run its body: a call of the script's own commands written
 * before the body is defined runs no such function (`f -it` then `f() { … }`); a call in a
 * function body runs when that function is called, after the definitions before it.
 */
const runningCalls = (calls: readonly Invocation[], isRoot: boolean, definedAt: number) =>
  isRoot
    ? calls.filter(
        (call) => call.functionName !== undefined || (call.words[0]?.start ?? 0) >= definedAt,
      )
    : calls;

/**
 * The calls that reach the function `name` in a script (above), whose body starts at
 * `definedAt`.
 */
export function functionCallers(
  name: string,
  invocations: readonly Invocation[],
  definedAt = 0,
): FunctionCallers {
  const index = callIndex(invocations);
  const visited = new Set([name]);
  const edges: (readonly [string, string])[] = [];
  const sites: FunctionCaller[] = [];
  let isSure = true;
  const stack = [name];
  for (let callee = stack.pop(); callee !== undefined; callee = stack.pop()) {
    for (const call of runningCalls(index.calls.get(callee) ?? [], callee === name, definedAt)) {
      const own = passedOn(call.words);
      const caller = call.functionName;
      const isForwarding =
        caller !== undefined && own.some((word) => ALL_WORDS_RE.test(word.value));
      const words = isForwarding ? own.filter((word) => !ALL_WORDS_RE.test(word.value)) : own;
      sites.push({ at: (programOf(call.words) as ShellWord).start, words });
      if (caller === undefined || !isForwarding) {
        isSure &&= caller !== callee;
        continue;
      }
      edges.push([caller, callee]);
      isSure &&= isOnlyReader(caller, call, index);
      if (!visited.has(caller)) {
        visited.add(caller);
        stack.push(caller);
      }
    }
  }
  return { sites, isSure: isSure && !hasCycle(visited, edges) };
}

/**
 * Whether the generator reads its parameters only as whole words (`"$@"`, `"$1"`) at a flag
 * place: a glued word (`"$1.yaml"`) or a word after a value option (`--redoc "$1"`) may give a
 * caller's word as a value. A word a caller passes that no parameter reads reaches nothing.
 */
function readsWholeWordsAsFlags(words: readonly ShellWord[]): boolean {
  return words.every(
    (word, index) =>
      !PARAMETER_RE.test(word.raw) ||
      (PARAMETER_WORD_RE.test(word.value) &&
        !GENERATOR_VALUE_OPTIONS.has(words[index - 1]?.value ?? "")),
  );
}

/**
 * The renames of the old flags that the callers of the generator's function pass, or undefined
 * where one of them is not sure to reach the generator alone (above).
 */
export function callerRenames(
  generator: Invocation,
  callers: FunctionCallers,
  invocations: readonly Invocation[],
  locate: Locate,
): Finding[] | undefined {
  const name = generator.functionName;
  const isAlone =
    name !== undefined &&
    isOnlyReader(name, generator, callIndex(invocations)) &&
    readsWholeWordsAsFlags(generator.words);
  const isKnown = callers.sites.every(
    ({ words }) => passedFlags(words.map((word) => word.value)).isKnown,
  );
  if (!isAlone || !callers.isSure || !isKnown) {
    return undefined;
  }
  const findings = callers.sites.flatMap(({ words }) =>
    words.flatMap((word) => flagFindings(word, locate)),
  );
  return findings.some((finding) => finding.change === undefined) ? undefined : findings;
}
