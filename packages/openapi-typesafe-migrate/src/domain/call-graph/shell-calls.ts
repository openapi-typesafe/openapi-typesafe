import type { Locate } from "../argument-findings.js";
import { type OpenEdge, opened } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import { definitionsOf, isReplacedAt } from "../shell-policy/function-redefinitions.js";
import { positionalSet, sureShift } from "../shell-policy/positional-sets.js";
import { calledNames, variableNames } from "../shell-policy/variable-calls.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { BodyKey, GraphCall } from "./caller-graph.js";
import { appendedEdge, piecesOf, readsParameters } from "./shell-call-pieces.js";

/**
 * The shell front-end of the call graph for one text (docs/architecture/migrate-call-graph.md):
 * the calls its commands make, by the function name or the file segment they run, each with
 * its pieces and the body it is written in. It finds and resolves calls; it follows none.
 */

/** What separates the parts of a body's key; no path or name holds it. */
const SEPARATOR = "\u0000";

/** The kind and parts of a body's key (below). */
export function bodyParts(body: BodyKey): readonly string[] {
  return body.split(SEPARATOR);
}

/** The body of a script's own commands, of a function definition, and of a function's name. */
export const scriptBody = (path: string): BodyKey => `script${SEPARATOR}${path}` as BodyKey;
export const functionBody = (path: string, name: string, at: number): BodyKey =>
  `function${SEPARATOR}${path}${SEPARATOR}${name}${SEPARATOR}${at}` as BodyKey;
/** A function's name in a file: the calls that may run any of its definitions. */
export const nameBody = (path: string, name: string): BodyKey =>
  `name${SEPARATOR}${path}${SEPARATOR}${name}` as BodyKey;

/** The text of an `sh -c` that a command is in, which gets the words after `$0` (held body). */
export const heldBody = (path: string, at: number): BodyKey =>
  `held${SEPARATOR}${path}${SEPARATOR}${at}` as BodyKey;

/** `-c`, or options with `c` among them (`-ec`): the next word is the script. */
const SCRIPT_OPTION_RE = /^-[a-bd-z]*c[a-z]*$/;
const HELD_CALLER: OpenEdge = "no-visible-caller";

/** The `sh -c` command whose script word holds `inner`, and where that word starts. */
export interface HeldScript {
  readonly command: Invocation;
  /** The index of the script word in the command. */
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** The `sh -c` script words of a text's commands. */
function heldScripts(invocations: readonly Invocation[]): HeldScript[] {
  return invocations.flatMap((command) =>
    command.words.flatMap((word, index) =>
      index > 0 && SCRIPT_OPTION_RE.test(command.words[index - 1]?.value ?? "")
        ? [{ command, index, start: word.start, end: word.end }]
        : [],
    ),
  );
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

/** The last segment of the path a word names, if its end is written as it is: `$D/gen.sh`. */
export function namedSegment(value: string): string | undefined {
  const segment = value.slice(value.lastIndexOf("/") + 1);
  return SEGMENT_RE.test(segment) ? segment : undefined;
}
/** A last segment of a path: no blank, no expansion. */
const SEGMENT_RE = /^[^\s$`]+$/;

/** How a text's calls are read: where they are, and whether the tool may edit their words. */
export interface TextCallReading {
  readonly path: string;
  readonly locate: Locate;
  readonly isEditable: boolean;
}

/** A call of a text: the command, and the index of the word after which its pieces start. */
interface TextCall {
  readonly invocation: Invocation;
  readonly at: number;
}

/** The calls of one shell text, indexed once (above). */
export class ShellCalls {
  private readonly reading: TextCallReading;
  private readonly invocations: readonly Invocation[];
  private readonly byName = new Map<string, TextCall[]>();
  private readonly bySegment = new Map<string, TextCall[]>();
  private readonly readers = new Map<string, Invocation[]>();
  private readonly unresolved: Invocation[] = [];
  private readonly held: readonly HeldScript[];

  constructor(invocations: readonly Invocation[], reading: TextCallReading) {
    this.reading = reading;
    this.invocations = invocations;
    this.held = heldScripts(invocations);
    const names = variableNames(invocations);
    for (const invocation of invocations) {
      this.index(invocation, names);
    }
  }

  private index(invocation: Invocation, names: ReturnType<typeof variableNames>): void {
    const { words, functionName } = invocation;
    const program = commandRoles(words).program;
    const word = program === undefined ? undefined : words[program];
    const called = word === undefined ? [] : calledNames(word, names);
    if (called === undefined) {
      this.unresolved.push(invocation);
    }
    for (const name of called ?? []) {
      push(this.byName, name, { invocation, at: program as number });
    }
    for (const [at, one] of words.entries()) {
      const segment = namedSegment(one.value);
      if (segment !== undefined) {
        push(this.bySegment, segment, { invocation, at });
      }
    }
    if (functionName !== undefined && readsParameters(invocation)) {
      push(this.readers, functionName, invocation);
    }
  }

  /** The file the text is read at. */
  get path(): string {
    return this.reading.path;
  }

  /**
   * The body a command is written in. A script-level command of an `sh -c` script reads the
   * words of the `sh -c` as its parameters, not the file's: its body is the held script.
   */
  bodyOf(invocation: Invocation): BodyKey {
    const { functionName } = invocation;
    const { path } = this.reading;
    if (functionName !== undefined) {
      return functionBody(path, functionName, definedAt(invocation));
    }
    const at = invocation.words[0]?.start ?? -1;
    const held = this.held.find(
      (one) => one.start <= at && at < one.end && one.command.words !== invocation.words,
    );
    return held === undefined ? scriptBody(path) : heldBody(path, held.start);
  }

  /**
   * The call of the `sh -c` script whose word starts at `at`: its words after `$0`. A Docker or
   * Compose entrypoint gets more words from `docker run`, so not all are shown.
   */
  heldCallsOf(at: number): GraphCall[] {
    const held = this.held.find((one) => one.start === at);
    if (held === undefined) {
      return [];
    }
    const { command, index, start } = held;
    // Its words start after `$0`, the script's name.
    const pieces = piecesOf(command, index + 2, { shift: 0, isEditable: false });
    const edge = appendedEdge(command, index) ?? HELD_CALLER;
    const { path, locate } = this.reading;
    const from = this.bodyOf(command);
    const call = { from, path, at: start, location: locate(start), pieces, edge };
    return [{ ...call, isSure: false, isEditable: false }];
  }

  /** Whether `command` is the only command of the function `name` that reads its parameters. */
  isOnlyReader(name: string, command: Invocation): boolean {
    // By place: the command may come from another reading of the same text.
    const at = command.words[0]?.start;
    return (this.readers.get(name) ?? []).every((reader) => reader.words[0]?.start === at);
  }

  /** The calls of the script's own commands that run the definition of `name` at `at`. */
  topCallsOf(name: string, at: number): GraphCall[] {
    const defined = definitionsOf(name, this.invocations, at);
    return (this.byName.get(name) ?? [])
      .filter(({ invocation }) => invocation.functionName === undefined)
      .filter(({ invocation }) => {
        const start = invocation.words[0]?.start ?? 0;
        return start >= at && !isReplacedAt(defined, start);
      })
      .map((call) => this.callOf(call, name));
  }

  /** The calls of `name` in function bodies, which may run any of its definitions. */
  bodyCallsOf(name: string): GraphCall[] {
    return (this.byName.get(name) ?? [])
      .filter(({ invocation }) => invocation.functionName !== undefined)
      .map((call) => this.callOf(call, name));
  }

  /** Every call of `name` in the text. */
  callsOf(name: string): GraphCall[] {
    return (this.byName.get(name) ?? []).map((call) => this.callOf(call, name));
  }

  /** The words that name a file by its last segment, each a call with the words after it. */
  callsOfSegment(segment: string): GraphCall[] {
    return (this.bySegment.get(segment) ?? []).map((call) => this.callOf(call, undefined));
  }

  /** The calls through a variable that may run any function, written at or after `at`. */
  unresolvedFrom(name: string, at: number): GraphCall[] {
    const defined = definitionsOf(name, this.invocations, at);
    return this.unresolved
      .filter((invocation) => {
        const start = invocation.words[0]?.start ?? 0;
        return (
          invocation.functionName !== undefined || (start >= at && !isReplacedAt(defined, start))
        );
      })
      .map((invocation) => {
        const program = commandRoles(invocation.words).program ?? 0;
        const call = this.callOf({ invocation, at: program }, undefined);
        const passed = opened(passedFlags(writtenValues(call)), "dynamic-call");
        return { ...call, pieces: [], passed, isSure: false };
      });
  }

  /** The graph call of a command, its pieces after the word at `at` (above). */
  private callOf({ invocation, at }: TextCall, name: string | undefined): GraphCall {
    const word = invocation.words[at] as ShellWord;
    const caller = invocation.functionName;
    const shift = sureShift(invocation, this.invocations);
    const pieces = piecesOf(invocation, at + 1, {
      shift: shift ?? 0,
      isEditable: this.reading.isEditable,
    });
    const isForwarding = pieces.some((piece) => piece.kind === "forward");
    const set =
      isForwarding && shift === undefined ? positionalSet(invocation, this.invocations) : undefined;
    const kept = set === undefined || set.keepsCallerWords ? pieces : pieces.filter(isWritten);
    const isReader = caller === undefined || !isForwarding || this.isOnlyReader(caller, invocation);
    return {
      from: this.bodyOf(invocation),
      path: this.reading.path,
      edge: appendedEdge(invocation, at),
      at: word.start,
      location: this.reading.locate(word.start),
      pieces: kept,
      passed: set === undefined || set.isOnlyShift ? undefined : set.passed,
      isSure: isReader && set === undefined && (name === undefined || caller !== name),
      isEditable: this.reading.isEditable,
    };
  }
}

const isWritten = (piece: GraphCall["pieces"][number]): boolean => piece.kind === "written";

/** The values of a call's written pieces. */
const writtenValues = (call: GraphCall): string[] =>
  call.pieces.flatMap((piece) => (piece.kind === "written" ? [piece.value] : []));

function push<V>(map: Map<string, V[]>, key: string, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}
