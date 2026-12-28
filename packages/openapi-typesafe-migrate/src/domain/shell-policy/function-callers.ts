import { commandRoles } from "../command-roles.js";
import { type FileVariables, NO_VARIABLES } from "../file-variables.js";
import { appendAll } from "../list-append.js";
import {
  type FoundInvocations,
  findInvocations,
  type Invocation,
} from "../shell-invocations/invocation-finder.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import type { CallerNames, FunctionCallers } from "./function-caller-events.js";
import type { LeftName, PriorShell } from "./prior-names.js";
import { scriptVariables } from "./script-variables.js";
import type { SourceSite } from "./shell-effects.js";
import { scriptFolderTargets, sourcedCandidates, sourcedPathWord } from "./source-paths.js";

/**
 * What reaches the calls of a sourced file's functions in the scripts that call them: a use in
 * a body that the body does not set has the values that reach the calls (function-caller-events
 * .ts). The front-end gives the scripts only where they are all the project's callers; here a
 * script that may call a function in a way the tool does not follow (`eval f`, `"$cmd"`, `xargs
 * f`, text it does not read) makes the function's callers unknown. A name with a value the run
 * gives at some call (the environment, a prefix `NAME=… f`, an open value) is open.
 */

/**
 * A script of the project that sources the file: its text, and where it runs; for a command of
 * a CI file, the variables its file sets and what its shell starts with (yaml-callers.ts).
 */
export interface CallerScript {
  readonly text: string;
  readonly site: SourceSite | undefined;
  readonly variables?: FileVariables;
  readonly prior?: PriorShell;
}

/** A program word the shell finds by text it computes: it may name any function. */
const COMPUTED_RE = /[$`]/;
const CD = "cd";
const QUOTE_RE = /"/g;
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** What separates the words a shell may read in a text: `eval "f x"`, `f;g`, `$(f)`. */
const SEPARATORS_RE = /[\s;&|()`'"$={}<>]+/;

/** The words a shell may run in a text, each a name a function may have. */
const wordsOf = (text: string): string[] => text.split(SEPARATORS_RE);

/**
 * The calls of a script, indexed once: by the function each runs, the words that may name a
 * function another way (an argument, text the tool does not read), and whether a program word
 * is computed, which may name any function.
 */
interface CallIndex {
  readonly calls: ReadonlyMap<string, readonly Invocation[]>;
  readonly mentioned: ReadonlySet<string>;
  readonly isComputed: boolean;
}

/** The word of a `cd` to a script's folder (`cd "$(dirname "$0")"`) that the tool reads. */
function scriptFolderWord(words: ShellCommand, site: SourceSite): ShellWord | undefined {
  const [program, target, ...rest] = words;
  const isCd = program?.value === CD && target !== undefined && rest.length === 0;
  const raw = target?.raw.replace(QUOTE_RE, "") ?? "";
  return isCd && scriptFolderTargets(raw, site) !== undefined ? target : undefined;
}

/**
 * The offsets of the path words of the sources of files the tool finds (`. "$(dirname "$0")/x"`)
 * and of the `cd` to a script's folder: such a word is computed, but it names a file or a
 * folder, not a function, also where the reader reads it again as the program it runs.
 */
function foundSourcePaths(found: FoundInvocations, site: SourceSite | undefined): Set<number> {
  const offsets = new Set<number>();
  for (const { words } of found.invocations) {
    const source = sourcedPathWord(words);
    const isSource = source !== undefined && site !== undefined && sourcedCandidates(source, site);
    const path = isSource ? source : site && scriptFolderWord(words, site);
    if (path !== undefined) {
      for (let at = path.start; at < path.end; at++) {
        offsets.add(at);
      }
    }
  }
  return offsets;
}

function callIndex(found: FoundInvocations, site: SourceSite | undefined): CallIndex {
  const calls = new Map<string, Invocation[]>();
  const mentioned = new Set(found.unread.flatMap(({ text }) => wordsOf(text)));
  let isComputed = false;
  const sources = foundSourcePaths(found, site);
  for (const invocation of found.invocations) {
    const { words } = invocation;
    const index = commandRoles(words).program;
    const program = index === undefined ? undefined : words[index];
    const isComputedProgram = program !== undefined && COMPUTED_RE.test(program.raw);
    isComputed ||= isComputedProgram && !sources.has(program.start);
    for (const word of words.filter((other) => other !== program)) {
      for (const name of wordsOf(word.value)) {
        mentioned.add(name);
      }
    }
    const known = program === undefined ? undefined : calls.get(program.value);
    if (known !== undefined) {
      known.push(invocation);
    } else if (program !== undefined) {
      calls.set(program.value, [invocation]);
    }
  }
  return { calls, mentioned, isComputed };
}

/** One caller script, read once for all the functions it may call: its calls and variables. */
export class CallerReading {
  private readonly found: FoundInvocations;
  private readonly variables: FileVariables;
  private readonly site: SourceSite | undefined;
  private index: CallIndex | undefined;

  constructor({ text, site, variables, prior }: CallerScript) {
    this.site = site;
    this.found = findInvocations(text);
    this.variables = scriptVariables(this.found, variables ?? NO_VARIABLES, { site, prior });
  }

  /** The calls of a function, or undefined where the script may call it in another way. */
  callsOf(name: string): readonly Invocation[] | undefined {
    const { calls, mentioned, isComputed } = this.indexed();
    return isComputed || mentioned.has(name) ? undefined : (calls.get(name) ?? []);
  }

  /** Whether a program word is computed: the script may then call any function. */
  isComputed(): boolean {
    return this.indexed().isComputed;
  }

  /** The names the script runs or mentions: no other function's calls are in it. */
  names(): string[] {
    const { calls, mentioned } = this.indexed();
    return [...calls.keys(), ...mentioned];
  }

  private indexed(): CallIndex {
    this.index ??= callIndex(this.found, this.site);
    return this.index;
  }

  /** The value of a name at a call: a text, the value from outside the script, or open. */
  valueAt(call: Invocation, name: string): CallValue {
    const [first] = call.words;
    const prefix = call.words.slice(0, commandRoles(call.words).program ?? 0);
    if (first === undefined || prefix.some(({ value }) => ASSIGNMENT_RE.test(value))) {
      return OPEN_VALUE;
    }
    const written = `$${name}`;
    const use = { value: written, raw: written, start: first.start, end: first.start };
    const reference = this.variables.referenceAt(use);
    if (reference === undefined) {
      return OUTSIDE;
    }
    return reference.open === undefined ? { kind: "text", text: reference.value } : OPEN_VALUE;
  }
}

/** A name's value at a call: a text the script sets, the value from outside it, or open. */
type CallValue =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "outside" }
  | { readonly kind: "open" };

const OUTSIDE: CallValue = { kind: "outside" };
const OPEN_VALUE: CallValue = { kind: "open" };

/** The names at every call of one function: each with all the values its calls give. */
class CallSites implements CallerNames {
  private readonly calls: readonly { reading: CallerReading; call: Invocation }[];
  private readonly names = new Map<string, LeftName | undefined>();

  constructor(calls: readonly { reading: CallerReading; call: Invocation }[]) {
    this.calls = calls;
  }

  /**
   * A name as the calls leave it: undefined where every call has it from outside its script,
   * which the body reads as its own value from outside (variable-reach.ts); a call that leaves
   * it from outside keeps that value beside the others.
   */
  get(name: string): LeftName | undefined {
    if (this.names.has(name)) {
      return this.names.get(name);
    }
    const found = this.calls.map(({ reading, call }) => reading.valueAt(call, name));
    const texts = found.flatMap((value) => (value.kind === "text" ? [value.text] : []));
    const isOpen = found.some(({ kind }) => kind === "open");
    const isWhole = texts.length === found.length;
    const left =
      texts.length === 0 && !isOpen
        ? undefined
        : { name, values: isOpen ? undefined : texts, isWhole: isWhole && !isOpen };
    this.names.set(name, left);
    return left;
  }
}

/**
 * What reaches the calls of a function in the given scripts, which are all the scripts that may
 * call it: none where a script may call it in a way the tool does not follow, or none calls it.
 */
export function callSites(
  name: string,
  readings: readonly CallerReading[],
): CallerNames | undefined {
  const calls: { reading: CallerReading; call: Invocation }[] = [];
  for (const reading of readings) {
    const found = reading.callsOf(name);
    if (found === undefined) {
      return undefined;
    }
    appendAll(
      calls,
      found.map((call) => ({ reading, call })),
    );
  }
  return calls.length > 0 ? new CallSites(calls) : undefined;
}

/**
 * What reaches the calls of each function in the scripts `readingsOf` gives for its name, read
 * once per name: the scripts that may call it, which the caller finds by name, so a chain of
 * sourced files is not read again for each file (sourced-caller-graph.ts).
 */
export function functionCallers(
  readingsOf: (name: string) => readonly CallerReading[] | undefined,
): FunctionCallers {
  const known = new Map<string, CallerNames | undefined>();
  return (name) => {
    if (!known.has(name)) {
      const readings = readingsOf(name);
      known.set(name, readings === undefined ? undefined : callSites(name, readings));
    }
    return known.get(name);
  };
}
