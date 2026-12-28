import type { Locate } from "../argument-findings.js";
import { type OpenEdge, opened } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import type { FedScript } from "../shell-invocations/fed-scripts.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import { definitionsOf, isReplacedAt } from "../shell-policy/function-redefinitions.js";
import { positionalSet, sureShift } from "../shell-policy/positional-sets.js";
import { calledNames, variableNames } from "../shell-policy/variable-calls.js";
import { shellOptionsEnd } from "../shell-scripts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { APPENDED_WORDS, aliasNames, isSourceOf, sourcedWords } from "./appended-calls.js";
import type { BodyKey, GraphCall } from "./caller-graph.js";
import { mayHoldUnseenFlag } from "./flag-places.js";
import { type CopyReading, ParameterCopies } from "./parameter-copies.js";
import {
  aliasBody,
  definedAt,
  functionBody,
  type HeldScript,
  heldBody,
  heldScripts,
  isInFunction,
  namedSegment,
  owningFunction,
  scriptBody,
} from "./shell-bodies.js";
import { appendedEdge, type PieceReading, piecesOf, readsParameters } from "./shell-call-pieces.js";
import { LITERAL_WORD, mayExpand, type WordReader } from "./word-reading.js";

/**
 * The shell front-end of the call graph for one text (docs/architecture/migrate-call-graph.md):
 * the calls its commands make, by the function name or the file segment they run, each with
 * its pieces and the body it is written in. It finds and resolves calls; it follows none.
 */

const HELD_CALLER: OpenEdge = "no-visible-caller";

/** How a text's calls are read: where they are, and whether the tool may edit their words. */
export interface TextCallReading {
  readonly path: string;
  readonly locate: Locate;
  readonly isEditable: boolean;
  /** Whether the text is a project file run as it is: no runner (`docker run`) appends words. */
  readonly isWholeFile?: boolean;
}

/** A call of a text: the command, and the index of the word after which its pieces start. */
interface TextCall {
  readonly invocation: Invocation;
  readonly at: number;
}

/** The calls of one shell text, indexed once (above). */
export class ShellCalls {
  private readonly reading: TextCallReading;
  private readonly read: CopyReading;
  private readonly invocations: readonly Invocation[];
  private readonly byName = new Map<string, TextCall[]>();
  private readonly bySegment = new Map<string, TextCall[]>();
  /** The commands of each function's bodies. */
  private readonly bodies = new Map<string, Invocation[]>();
  private readonly unresolved: Invocation[] = [];
  private readonly held: readonly HeldScript[];
  /** The names `alias` commands define. */
  private readonly aliases: ReadonlySet<string>;
  private parameterCopies: ParameterCopies | undefined;

  constructor(read: CopyReading & Pick<FoundInvocations, "fedScripts">, reading: TextCallReading) {
    this.reading = reading;
    this.read = read;
    this.invocations = read.invocations;
    this.held = heldScripts(this.invocations);
    this.aliases = aliasNames(this.invocations);
    const names = variableNames(this.invocations);
    for (const invocation of this.invocations) {
      this.index(invocation, names);
    }
    for (const fed of read.fedScripts ?? []) {
      this.indexFed(fed);
    }
  }

  /** A file a pipe gives a shell: a call of the file with the shell's words after its options. */
  private indexFed({ path, runner }: FedScript): void {
    const segment = namedSegment(path);
    const shell = this.invocations.find(({ words }) => {
      const at = words[0]?.start ?? -1;
      return runner.start <= at && at < runner.end;
    });
    const program = shell === undefined ? undefined : commandRoles(shell.words).program;
    if (segment !== undefined && shell !== undefined && program !== undefined) {
      push(this.bySegment, segment, {
        invocation: shell,
        at: shellOptionsEnd(shell.words, program),
      });
    }
  }

  /** The copies of the text's parameters, built when a word first needs them. */
  private copies(): ParameterCopies {
    this.parameterCopies ??= new ParameterCopies(this.read);
    return this.parameterCopies;
  }

  /** Whether a written word may give an old flag the tool does not see (flag-places.ts). */
  readonly mayGiveUnseenFlag = (command: Invocation, index: number): boolean =>
    mayHoldUnseenFlag(command.script.text, command.lexed[index]?.parts ?? []) &&
    this.copies().mayGiveUnseenFlag(command, index);

  /** How the words of a call are read as pieces, after `shift` dropped words. */
  private readonly pieceReading = (shift: number, isEditable: boolean): PieceReading => ({
    shift,
    isEditable,
    words: this.words,
    unseen: this.mayGiveUnseenFlag,
  });

  /** The one reading of the text's words (word-reading.ts); a word with no expansion reads none. */
  readonly words: WordReader = (command, index) =>
    mayExpand(command.lexed[index]?.parts ?? [])
      ? this.copies().readWord(command, index)
      : LITERAL_WORD;

  private index(invocation: Invocation, names: ReturnType<typeof variableNames>): void {
    const { words } = invocation;
    const functionName = owningFunction(invocation);
    const program = commandRoles(words).program;
    const word = program === undefined ? undefined : words[program];
    const called = word === undefined ? [] : calledNames(word, names);
    // A command a variable's value holds (`o="${2:-}"`) runs only where `$o` runs as a
    // command, which is an unresolved call of its own.
    const isHeld = (invocation.heldBy?.length ?? 0) > 0;
    if (called === undefined && !isHeld) {
      this.unresolved.push(invocation);
    }
    for (const name of called ?? []) {
      push(this.byName, name, { invocation, at: program as number });
    }
    for (const [at, one] of words.entries()) {
      // A path a variable holds (`. "$L"` with `L=./lib.sh`) names the file its values name.
      const values = namedSegment(one.value) === undefined ? calledNames(one, names) : [one.value];
      for (const segment of new Set((values ?? []).flatMap((value) => namedSegment(value) ?? []))) {
        push(this.bySegment, segment, { invocation, at });
      }
    }
    if (functionName !== undefined) {
      push(this.bodies, functionName, invocation);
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
    const functionName = owningFunction(invocation);
    const { path } = this.reading;
    if (functionName !== undefined) {
      return functionBody(path, functionName, definedAt(invocation));
    }
    const alias = this.aliasOf(invocation);
    if (alias !== undefined) {
      return aliasBody(path, alias);
    }
    const at = invocation.words[0]?.start ?? -1;
    // The innermost: a script of a script (`sh -c 'sh -c "…" _ "$1"'`) reads its own words.
    const held = this.held
      .filter((one) => one.start <= at && at < one.end && one.command.words !== invocation.words)
      .reduce<HeldScript | undefined>(
        (inner, one) => (inner === undefined || one.start > inner.start ? one : inner),
        undefined,
      );
    return held === undefined ? scriptBody(path) : heldBody(path, held.start);
  }

  /**
   * The call of the `sh -c` script whose word starts at `at`: its words after `$0`. A Docker or
   * Compose entrypoint gets more words from `docker run`; a whole project file gets none.
   */
  heldCallsOf(at: number): GraphCall[] {
    const held = this.held.find((one) => one.start === at);
    if (held === undefined) {
      return [];
    }
    const { command, index, start } = held;
    const reading = this.pieceReading(0, false);
    const pieces = piecesOf(command, index + 2, reading);
    const edge =
      appendedEdge(command, index) ?? (this.reading.isWholeFile ? undefined : HELD_CALLER);
    const { path, locate } = this.reading;
    const call = { from: this.bodyOf(command), path, at: start, location: locate(start) };
    return [{ ...call, pieces, edge, isSure: false, isEditable: false }];
  }

  /**
   * Whether `command` is the only command of the function `name` that reads its parameters,
   * also through a variable (`local s="$1"` reads them).
   */
  isOnlyReader(name: string, command: Invocation): boolean {
    // By place: the command may come from another reading of the same text.
    const at = command.words[0]?.start;
    return (this.bodies.get(name) ?? [])
      .filter((other) => other.words[0]?.start !== at)
      .every((other) => !readsParameters(other, this.words));
  }

  /** The calls of the script's own commands that run the definition of `name` at `at`. */
  topCallsOf(name: string, at: number): GraphCall[] {
    const defined = definitionsOf(name, this.invocations, at);
    return (this.byName.get(name) ?? [])
      .filter(({ invocation }) => !isInFunction(invocation))
      .filter(({ invocation }) => {
        const start = invocation.words[0]?.start ?? 0;
        return start >= at && !isReplacedAt(defined, start);
      })
      .map((call) => this.callOf(call, name));
  }

  /** The calls of `name` in function bodies, which may run any of its definitions. */
  bodyCallsOf(name: string): GraphCall[] {
    return (this.byName.get(name) ?? [])
      .filter(({ invocation }) => isInFunction(invocation))
      .map((call) => this.callOf(call, name));
  }

  /** Every call of `name` in the text. */
  callsOf(name: string): GraphCall[] {
    return (this.byName.get(name) ?? []).map((call) => this.callOf(call, name));
  }

  /** The uses of the alias `name`: commands that run it as their program, outside its value. */
  aliasUsesOf(name: string): GraphCall[] {
    return (this.byName.get(name) ?? [])
      .filter(({ invocation }) => (invocation.heldBy ?? []).length === 0)
      .map((call) => this.callOf(call, name));
  }

  /**
   * The alias whose value ends with the command, if one does: bash appends the words of each
   * use of the alias to it, as a call of the value with them.
   */
  aliasOf(invocation: Invocation): string | undefined {
    const { lexed, script, heldBy = [] } = invocation;
    const isLast = (lexed.at(-1)?.span.end ?? 0) >= script.text.trimEnd().length;
    return isLast ? heldBy.find((name) => this.aliases.has(name)) : undefined;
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
        return isInFunction(invocation) || (start >= at && !isReplacedAt(defined, start));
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
    const caller = owningFunction(invocation);
    const shift = sureShift(invocation, this.invocations);
    const reading = this.pieceReading(shift ?? 0, this.reading.isEditable);
    const written = piecesOf(invocation, at + 1, reading);
    const isBare = written.length === 0 && isSourceOf(invocation, at);
    const own = isBare ? [sourcedWords(shift ?? 0)] : written;
    // The value of an alias gets the words of the use after its own.
    const pieces = this.aliasOf(invocation) === undefined ? own : [...own, APPENDED_WORDS];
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
      isEditable: reading.isEditable,
    };
  }
}

const isWritten = (piece: GraphCall["pieces"][number]): boolean => piece.kind === "written";

/** The values of a call's written pieces. */
const writtenValues = (call: GraphCall): string[] =>
  call.pieces.flatMap((piece) => (piece.kind === "written" ? [piece.value] : []));

/** Adds a value to the list of a key. */
function push<V>(map: Map<string, V[]>, key: string, value: V): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}
