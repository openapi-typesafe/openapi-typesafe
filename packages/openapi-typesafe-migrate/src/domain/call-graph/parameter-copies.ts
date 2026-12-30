import { OUTSIDE_VALUE, type ReachingSets } from "../file-variables.js";
import type { LoopVariable } from "../shell-invocations/command-scopes.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import { commandWrites, type WriteContext } from "../shell-policy/command-writes.js";
import { deferredWrites } from "../shell-policy/deferred-writes.js";
import { setsFieldSeparator } from "../shell-policy/open-names.js";
import type { ParameterText } from "../shell-policy/positional-changers.js";
import {
  isSameOwner,
  type ParameterFrame,
  parameterFrame,
  sureShiftAt,
} from "../shell-policy/positional-sets.js";
import { eventContext, loopEvents } from "../shell-policy/variable-events.js";
import { variableReach } from "../shell-policy/variable-reach.js";
import { ALL_WORDS, movedSlot, type Slot } from "./caller-slots.js";
import {
  assignedParts,
  hiddenFlagsOf,
  type PlacedSet,
  readsCopy,
  type ValueRead,
  valueRead,
  writtenHides,
} from "./copied-values.js";
import type { HiddenFlags } from "./hidden-flags.js";
import { SecondShellHoles } from "./second-shell-holes.js";
import { mayReadAny, onlyPart, type VariableUse, variableUse } from "./variable-uses.js";
import {
  LITERAL_WORD,
  NO_OUTER_NAMES,
  type OuterNames,
  readParts,
  type WordReading,
} from "./word-reading.js";

/**
 * The words of a body that read its parameters through a variable (docs/architecture/
 * migrate-call-graph.md, "One reading of words"): `s="$1"`, `local o="${2:-}"`, `args=("$@")`,
 * `a="$@"`, and the name of `for x in "$@"` or `for x`. A use reads the slot the value reads
 * where it is set, so a `shift` between the set and the use does not move it. Which sets reach
 * a use is variable-reach.ts's answer. Where it is not one set of the same frame, the value is
 * not one exact parameter, or the use changes or glues the variable, the word is open: it may
 * hold any of the body's words, never none.
 */

/** What the copies are read from: a text's commands and the names its loops set. */
export type CopyReading = Pick<FoundInvocations, "loopVariables" | "holeScopes"> & ParameterText;

const FIRST = 1;

/** The reading of words with what the text's variables copy of the parameters (above). */
export class ParameterCopies {
  private readonly invocations: readonly Invocation[];
  private readonly read: CopyReading;
  /** Which sets reach a use (variable-reach.ts), read on the first use of a copied name. */
  private reachingSets: ReachingSets | undefined;
  private readonly sets = new Map<number, PlacedSet>();
  /** What each name hides where it is not known which of its sets reach a use. */
  private written: ReadonlyMap<string, HiddenFlags> | undefined;
  private readonly loops: readonly LoopVariable[];
  /** The names a set or a loop gives from a parameter, or from such a name. */
  private readonly copied = new Set<string>();
  /** How many commands and loops write each name. */
  private readonly writes = new Map<string, number>();
  /** Whether a command may write any name (command-writes.ts): no loop copy is then exact. */
  private isAnyWritten = false;
  private readonly context: WriteContext;

  /** The names the tool around the shell fills, and the word that may hold any of them. */
  private readonly outer: OuterNames | undefined;
  private readonly openWord: WordReading;
  /** The holes that shells fill in the second shells of the text (second-shell-holes.ts). */
  readonly holes: SecondShellHoles;

  constructor(read: CopyReading, outer?: OuterNames) {
    this.outer = outer;
    this.holes = new SecondShellHoles(read.invocations);
    const among = outer === undefined ? undefined : [ALL_WORDS, ...outer.all];
    this.openWord = { kind: "open", isCopy: true, ...(among && { among }) };
    this.invocations = read.invocations;
    this.loops = read.loopVariables;
    this.read = read;
    // The same reading as variableReach without sources: a source may set any name.
    this.context = eventContext(read.invocations).writes;
    for (const invocation of read.invocations) {
      this.index(invocation);
    }
    // A loop of a name reference writes its targets, any name where one is not known.
    for (const event of this.loops.flatMap((loop) => loopEvents(loop, this.context.attributes))) {
      if (event.kind === "end") {
        this.write(event.name);
      } else {
        this.isAnyWritten = true;
      }
    }
    // A `trap` action may write between the loop's start and a use (deferred-writes.ts).
    for (const { names } of deferredWrites(read.invocations, this.context.replacements)) {
      this.isAnyWritten ||= names === undefined;
      for (const name of names ?? []) {
        this.write(name);
      }
    }
    this.findCopied();
  }

  /** The names of the text, and the holes that a shell fills in the command's script. */
  readonly outerOf = (command: Invocation): OuterNames | undefined => {
    const holeAt = this.holes.readerOf(command);
    return holeAt === undefined ? this.outer : { ...(this.outer ?? NO_OUTER_NAMES), holeAt };
  };

  /** What one part of a command's word reads by its own form (word-reading.ts). */
  readonly readPart = (command: Invocation, part: WordPart): WordReading =>
    readParts(command.script.text, [part], this.outerOf(command));

  /** Whether a value's parts read a parameter, or a name that holds one (copied-values.ts). */
  private isCopy(command: Invocation, parts: readonly WordPart[]): boolean {
    const names = { copied: this.copied, outer: this.outerOf(command) };
    return readsCopy(command.script.text, parts, names);
  }

  /** What one command writes (command-writes.ts): its sets, and the names it gives other values. */
  private index(invocation: Invocation): void {
    const writes = commandWrites(invocation, this.context);
    if (writes.kind === "unknown") {
      this.isAnyWritten = true;
      return;
    }
    // A name that `read`, `mapfile` or `printf -v` ends holds what the command reads: the
    // parameters too, where its words read them (`printf -v FLAGS %s "$1"`).
    const { ends } = writes;
    const { text } = invocation.script;
    const outer = this.outerOf(invocation);
    const isReader =
      ends.length > 0 &&
      invocation.lexed.some(({ parts }) => readParts(text, parts, outer).kind !== "literal");
    for (const name of [...ends, ...writes.unsets, ...writes.locals]) {
      this.write(name);
      if (isReader && ends.includes(name)) {
        this.copied.add(name);
      }
    }
    for (const assignment of writes.sets) {
      this.write(assignment.name);
      const lexed = invocation.lexed[invocation.words.indexOf(assignment.word)]?.parts ?? [];
      const parts = assignedParts(lexed, assignment.head);
      this.sets.set(assignment.word.start, { invocation, assignment, parts });
    }
  }

  /** Marks each name a value or a loop list copies from, until no more is found. */
  private findCopied(): void {
    for (let size = -1; size !== this.copied.size; ) {
      size = this.copied.size;
      for (const { invocation, assignment, parts } of this.sets.values()) {
        // A value the tool does not split into parts is read as open.
        if (parts === undefined || this.isCopy(invocation, parts)) {
          this.copied.add(assignment.name);
        }
      }
      for (const loop of this.loops) {
        const words = loop.items?.words ?? [];
        const text = loop.items?.text ?? "";
        const names = { copied: this.copied, outer: this.outer };
        // `for x` with no list runs over the parameters.
        const isCopy =
          words.length === 0 || words.some(({ parts }) => readsCopy(text, parts, names));
        // A line of input (`REPLY` of `select`) is no word of the list.
        if (isCopy && loop.isInput !== true) {
          this.copied.add(loop.name);
        }
      }
    }
  }

  private write(name: string): void {
    this.writes.set(name, (this.writes.get(name) ?? 0) + 1);
  }

  /** What the word at `index` of a command reads of its body's parameters (word-reading.ts). */
  readonly readWord = (command: Invocation, index: number): WordReading => {
    const parts = command.lexed[index]?.parts ?? [];
    const { text } = command.script;
    const own = readParts(text, parts, this.outerOf(command));
    if (own.kind !== "literal") {
      const isMixed = own.kind === "open" && mayReadAny(text, parts, this.copied);
      const read = isMixed ? this.openWord : own;
      return this.isRewritten(text, parts) ? this.rewritten(command, index) : read;
    }
    if (!mayReadAny(text, parts, this.copied)) {
      return LITERAL_WORD;
    }
    const use = variableUse(text, parts);
    if (use === undefined || !this.copied.has(use.name)) {
      return this.openWord;
    }
    const at = command.words[index]?.start ?? 0;
    const loop = this.loops.find(
      (one) => one.name === use.name && one.offset < at && at < (one.end ?? 0),
    );
    const frame = parameterFrame(command.scope);
    return loop === undefined ? this.setCopy(use, at, frame) : this.loopCopy(use, loop, frame);
  };

  /** Whether a word uses an outer name that the text sets itself (`flags="$flags -x"`). */
  private isRewritten(text: string, parts: readonly WordPart[]): boolean {
    const use = this.outer === undefined ? undefined : variableUse(text, parts);
    return use !== undefined && (this.isAnyWritten || this.writes.has(use.name));
  }

  /** What a word reads that uses such a name: nothing where only literal sets reach it. */
  private rewritten(command: Invocation, index: number): WordReading {
    const use = variableUse(command.script.text, command.lexed[index]?.parts ?? []);
    this.reachingSets ??= variableReach(this.read);
    const at = command.words[index]?.start ?? 0;
    const reaching = this.reachingSets(use?.name ?? "", at) ?? [OUTSIDE_VALUE];
    return reaching.every((one) => this.isLiteralSet(one)) ? LITERAL_WORD : this.openWord;
  }

  /** What the word at `index` gives that the tool does not see (copied-values.ts). */
  readonly hiddenFlags = (command: Invocation, index: number): HiddenFlags => {
    const isSeparatorKnown = !setsFieldSeparator(this.invocations);
    this.written ??= writtenHides(this.sets.values(), isSeparatorKnown);
    return hiddenFlagsOf(command, index, {
      reachingSets: (name, at) => {
        this.reachingSets ??= variableReach(this.read);
        return this.reachingSets(name, at);
      },
      sets: this.sets,
      written: this.written,
      isSeparatorKnown,
    });
  };

  /** Whether a reaching set is one the text shows, whose value copies no parameter. */
  private isLiteralSet(offset: number): boolean {
    const set = this.sets.get(offset);
    if (set?.parts === undefined) {
      return false;
    }
    return !this.isCopy(set.invocation, set.parts);
  }

  /** A use of a variable that one set of the use's frame gives. */
  private setCopy(use: VariableUse, at: number, frame: ParameterFrame): WordReading {
    this.reachingSets ??= variableReach(this.read);
    const reaching = this.reachingSets(use.name, at) ?? [OUTSIDE_VALUE];
    if (reaching.every((one) => this.isLiteralSet(one))) {
      return LITERAL_WORD;
    }
    const [offset, ...rest] = reaching;
    const set =
      offset === undefined || offset === OUTSIDE_VALUE ? undefined : this.sets.get(offset);
    if (set === undefined || rest.length > 0 || !isSameOwner(set.invocation.scope, frame)) {
      return this.openWord;
    }
    const { invocation, parts } = set;
    const read =
      parts === undefined
        ? undefined
        : valueRead(invocation.script.text, parts, this.outerOf(invocation));
    const shift = sureShiftAt(
      { scope: invocation.scope, at: invocation.words[0]?.start ?? 0 },
      this.read,
    );
    if (read === undefined || shift === undefined) {
      return this.openWord;
    }
    const slot = movedSlot(read.slot, shift);
    const isSplit = !use.isQuoted;
    if (!read.isArray) {
      return { kind: "slot", slot, isOneField: use.isQuoted, isSplit, isCopy: true };
    }
    if (use.elements === undefined) {
      // `$a` is the first element.
      const first: Slot = slot.kind === "from" ? { ...slot, kind: "at" } : slot;
      return { kind: "slot", slot: first, isOneField: use.isQuoted, isSplit, isCopy: true };
    }
    const isOneField = use.isQuoted && use.elements === "star";
    return { kind: "slot", slot, isOneField, isSplit, isCopy: true };
  }

  /** A use of a `for` loop's name in its body: one word of the loop's list on each round. */
  private loopCopy(use: VariableUse, loop: LoopVariable, frame: ParameterFrame): WordReading {
    const items = loop.items;
    const [item, ...rest] = items?.words ?? [];
    const read =
      item === undefined ? undefined : valueRead(items?.text ?? "", item.parts, this.outer);
    const all: ValueRead = { slot: { kind: "from", position: FIRST }, isArray: false };
    const list = item === undefined ? all : read;
    const shift = sureShiftAt({ scope: loop.scope, at: loop.offset }, this.read);
    const isOnlyWrite = !this.isAnyWritten && this.writes.get(use.name) === 1;
    const isOwn = isSameOwner(loop.scope, frame) && isOnlyWrite;
    if (list === undefined || rest.length > 0 || shift === undefined || !isOwn || loop.isInput) {
      return this.openWord;
    }
    const isQuotedItem = item === undefined || onlyPart(item.parts)?.isQuoted === true;
    const isOneField = use.isQuoted && isQuotedItem;
    const slot = movedSlot(list.slot, shift);
    return { kind: "slot", slot, isOneField, isSplit: !isOneField, isCopy: true, isApart: true };
  }
}
