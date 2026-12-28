import type { Locate } from "../argument-findings.js";
import { type OpenEdge, opened } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import { definitionsOf, isReplacedAt } from "../shell-policy/function-redefinitions.js";
import { positionalSet, sureShift } from "../shell-policy/positional-sets.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  APPENDED_WORDS,
  aliasNames,
  endedAlias,
  isSourceOf,
  scriptWords,
  sourcedWords,
  type TextCall,
} from "./appended-calls.js";
import type { ArgPiece } from "./caller-slots.js";
import { CommandIndex } from "./command-index.js";
import { mayHoldUnseenFlag } from "./flag-places.js";
import { type BodyKey, type GraphCall, OWN_NAMES } from "./graph-calls.js";
import { type CopyReading, ParameterCopies } from "./parameter-copies.js";
import { NO_SHIFT, type ParameterShift } from "./parameter-shifts.js";
import {
  aliasBody,
  definedAt,
  functionBody,
  type HeldScript,
  heldBody,
  heldScripts,
  innermostHeld,
  isInFunction,
  owningFunction,
  scriptBody,
} from "./shell-bodies.js";
import {
  appendedEdge,
  isWritten,
  type PieceReading,
  piecesAt,
  piecesOf,
  readsParameters,
  writtenValues,
} from "./shell-call-pieces.js";
import type { TextCallReading } from "./text-call-reading.js";
import { LITERAL_WORD, mayExpand, type WordReader } from "./word-reading.js";

/**
 * The shell front-end of the call graph for one text (docs/architecture/migrate-call-graph.md):
 * the calls its commands make, by the function name or the file segment they run, each with
 * its pieces and the body it is written in. It finds and resolves calls; it follows none.
 */

const HELD_CALLER: OpenEdge = "no-visible-caller";

/** The calls of one shell text, indexed once (above). */
export class ShellCalls {
  private readonly reading: TextCallReading;
  private readonly read: CopyReading;
  /** The commands of the text. */
  readonly commands: readonly Invocation[];
  private readonly index: CommandIndex;
  private readonly held: readonly HeldScript[];
  /** The names `alias` commands define. */
  private readonly aliases: ReadonlySet<string>;
  private parameterCopies: ParameterCopies | undefined;

  constructor(read: CopyReading & Pick<FoundInvocations, "fedScripts">, reading: TextCallReading) {
    this.reading = reading;
    this.read = { ...read, sourced: reading.sourced };
    this.commands = read.invocations;
    this.held = heldScripts(this.commands);
    this.aliases = aliasNames(this.commands);
    this.index = new CommandIndex(this.commands, read.fedScripts ?? []);
  }

  /** The call of a command with the words at its `indexes`, written at its word `at`. */
  callOfWords(call: TextCall): GraphCall {
    return this.callOf(call, undefined);
  }

  /** The copies of the text's parameters, built when a word first needs them. */
  private copies(): ParameterCopies {
    this.parameterCopies ??= new ParameterCopies(this.read, this.reading.outer);
    return this.parameterCopies;
  }

  /** Whether a written word may give an old flag the tool does not see (flag-places.ts). */
  readonly mayGiveUnseenFlag = (command: Invocation, index: number): boolean =>
    mayHoldUnseenFlag(command.script.text, command.lexed[index]?.parts ?? []) &&
    this.copies().mayGiveUnseenFlag(command, index);

  /** How the words of a call are read as pieces, after `shift` dropped words. */
  private readonly pieceReading = (shift: ParameterShift, isEditable: boolean): PieceReading => ({
    shift,
    isEditable,
    words: this.words,
    unseen: this.mayGiveUnseenFlag,
    own: this.reading.ownWords,
  });

  /** The one reading of the text's words (word-reading.ts); a word with no expansion reads none. */
  readonly words: WordReader = (command, index) =>
    mayExpand(command.lexed[index]?.parts ?? [])
      ? this.copies().readWord(command, index)
      : LITERAL_WORD;

  /** What the files that the text sources define (positional-changers.ts). */
  get sourced(): CopyReading["sourced"] {
    return this.read.sourced;
  }

  /** The last segments of the files that the text's words name. */
  get segments(): Iterable<string> {
    return this.index.bySegment.keys();
  }

  get path(): string {
    return this.reading.path;
  }

  /** The place of an offset of the text, as the steps name it. */
  get locate(): Locate {
    return this.reading.locate;
  }

  /** Whether the runner of the text appends the words of its calls to the command. */
  takesRunnerWords(invocation: Invocation): boolean {
    return this.reading.takesRunnerWords?.(invocation) === true;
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
    const held = innermostHeld(this.held, invocation);
    return held === undefined
      ? (this.reading.body ?? scriptBody(path))
      : heldBody(path, held.start);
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
    const reading = this.pieceReading(NO_SHIFT, false);
    const written = piecesOf(command, index + 2, reading);
    const own = this.reading.runnerPieces?.(command, written) ?? written;
    const pieces = scriptWords(own, command.words.length > index + 1);
    const edge =
      appendedEdge(command, index) ?? (this.reading.isWholeFile ? undefined : HELD_CALLER);
    const { path, locate } = this.reading;
    const call = { from: this.bodyOf(command), path, at: start, location: locate(start) };
    return [{ ...call, pieces, names: OWN_NAMES, edge, isSure: false, isEditable: false }];
  }

  /**
   * Whether `command` is the only command of the function `name` that reads its parameters,
   * also through a variable (`local s="$1"` reads them).
   */
  isOnlyReader(name: string, command: Invocation): boolean {
    // By place: the command may come from another reading of the same text.
    const at = command.words[0]?.start;
    return (this.index.bodies.get(name) ?? [])
      .filter((other) => other.words[0]?.start !== at)
      .every((other) => !readsParameters(other, this.words));
  }

  /** The calls of the script's own commands that run the definition of `name` at `at`. */
  topCallsOf(name: string, at: number): GraphCall[] {
    const isReached = this.reachedFrom(name, at);
    return (this.index.byName.get(name) ?? [])
      .filter(({ invocation }) => !isInFunction(invocation) && isReached(invocation))
      .map((call) => this.callOf(call, name));
  }

  /** Whether a command runs where the definition of `name` at `at` is the one in force. */
  private reachedFrom(name: string, at: number): (invocation: Invocation) => boolean {
    const defined = definitionsOf(name, this.commands, at);
    return ({ words }) => {
      const start = words[0]?.start ?? 0;
      return start >= at && !isReplacedAt(defined, start);
    };
  }

  /** The calls of `name` in function bodies, which may run any of its definitions. */
  bodyCallsOf(name: string): GraphCall[] {
    return (this.index.byName.get(name) ?? [])
      .filter(({ invocation }) => isInFunction(invocation))
      .map((call) => this.callOf(call, name));
  }

  /** Every call of `name` in the text. */
  callsOf(name: string): GraphCall[] {
    return (this.index.byName.get(name) ?? []).map((call) => this.callOf(call, name));
  }

  /** The uses of the alias `name`: commands that run it as their program, outside its value. */
  aliasUsesOf(name: string): GraphCall[] {
    return (this.index.byName.get(name) ?? [])
      .filter(({ invocation }) => (invocation.heldBy ?? []).length === 0)
      .map((call) => this.callOf(call, name));
  }

  /** The alias whose value ends with the command, if one does (appended-calls.ts). */
  aliasOf(invocation: Invocation): string | undefined {
    return endedAlias(invocation, this.aliases);
  }

  /** The words that name a file by its last segment, each a call with the words after it. */
  callsOfSegment(segment: string): GraphCall[] {
    return (this.index.bySegment.get(segment) ?? []).map((call) => this.callOf(call, undefined));
  }

  /** The calls through a variable that may run any function, written at or after `at`. */
  unresolvedFrom(name: string, at: number): GraphCall[] {
    const isReached = this.reachedFrom(name, at);
    return this.index.unresolved
      .filter((invocation) => isInFunction(invocation) || isReached(invocation))
      .map((invocation) => {
        const program = commandRoles(invocation.words).program ?? 0;
        const call = this.callOf({ invocation, at: program }, undefined);
        const passed = opened(passedFlags(writtenValues(call.pieces)), "dynamic-call");
        return { ...call, pieces: [], passed, isSure: false };
      });
  }

  /** The pieces of a call: its words by its program's rule, and those its runner appends. */
  private piecesOfCall(call: TextCall, reading: PieceReading): ArgPiece[] {
    const { invocation, at, indexes } = call;
    const written =
      indexes === undefined
        ? piecesOf(invocation, at + 1, reading)
        : piecesAt(invocation, indexes, reading);
    const ruled = call.rule?.(written) ?? written;
    const isBare = ruled.length === 0 && isSourceOf(invocation, at);
    const read = isBare ? [sourcedWords(reading.shift)] : ruled;
    const own = this.reading.runnerPieces?.(invocation, read) ?? read;
    // The value of an alias gets the words of the use after its own.
    return this.aliasOf(invocation) === undefined ? own : [...own, APPENDED_WORDS];
  }

  /** The graph call of a command, its pieces after the word at `at` (above). */
  private callOf(call: TextCall, name: string | undefined): GraphCall {
    const { invocation, at } = call;
    const word = invocation.words[at] as ShellWord;
    const caller = owningFunction(invocation);
    const shift = sureShift(invocation, this.read);
    const reading = this.pieceReading(shift ?? NO_SHIFT, this.reading.isEditable);
    const pieces = this.piecesOfCall(call, reading);
    const isForwarding = pieces.some((piece) => piece.kind === "forward");
    const set =
      isForwarding && shift === undefined ? positionalSet(invocation, this.read) : undefined;
    const kept = set === undefined || set.keepsCallerWords ? pieces : pieces.filter(isWritten);
    const isReader = caller === undefined || !isForwarding || this.isOnlyReader(caller, invocation);
    return {
      // A body run by its name (a function, an alias) is one of this text, with its names.
      names: name === undefined ? undefined : OWN_NAMES,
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
