import { OUTSIDE_VALUE, type ReachingSets } from "../file-variables.js";
import type { ShellAssignment } from "../shell-assignments.js";
import type { LoopVariable } from "../shell-invocations/command-scopes.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import { commandWrites, type WriteContext } from "../shell-policy/command-writes.js";
import { deferredWrites } from "../shell-policy/deferred-writes.js";
import {
  isSameOwner,
  type ParameterFrame,
  parameterFrame,
  sureShiftAt,
} from "../shell-policy/positional-sets.js";
import { eventContext, loopEvents } from "../shell-policy/variable-events.js";
import { variableReach } from "../shell-policy/variable-reach.js";
import type { Slot } from "./caller-slots.js";
import { mayHoldUnseenFlag, valueMayBeFlag } from "./flag-places.js";
import { mayReadAny, onlyPart, type VariableUse, variableUse } from "./variable-uses.js";
import { LITERAL_WORD, OPEN_WORD, readParts, type WordReading } from "./word-reading.js";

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
export type CopyReading = Pick<FoundInvocations, "invocations" | "loopVariables" | "holeScopes">;

const DOUBLE_QUOTE = '"';
const FIRST = 1;

/** The slot a value of one parameter reads, and whether it is an array of its words. */
interface ValueRead {
  readonly slot: Slot;
  readonly isArray: boolean;
}

/** The slot a value's parts read as one exact parameter (`"$1"`, `("$@")`), if they do. */
function valueRead(text: string, parts: readonly WordPart[]): ValueRead | undefined {
  const only = onlyPart(parts);
  if (only?.part.kind === "array-list") {
    const slot = arraySlot(text.slice(only.part.body.start, only.part.body.end).trim());
    return slot === undefined ? undefined : { slot, isArray: true };
  }
  const read = readParts(text, parts);
  return read.kind === "slot" && read.isHole !== true
    ? { slot: read.slot, isArray: false }
    : undefined;
}

/** The slot of an array's list of one quoted expansion of all the words: `"$@"`, `"${@:2}"`. */
function arraySlot(list: string): Slot | undefined {
  const isQuoted = list.startsWith(DOUBLE_QUOTE) && list.endsWith(DOUBLE_QUOTE) && list.length > 1;
  const inner = isQuoted ? list.slice(1, -1) : "";
  const form = parameterFormOf(inner);
  const isOne = !inner.includes(DOUBLE_QUOTE) && form.kind === "positional" && form.isAll;
  return isOne && form.slot.kind === "from" ? form.slot : undefined;
}

/** The parts of an assignment's value: its word's parts after `NAME=`. */
function assignedParts(parts: readonly WordPart[], head: number): WordPart[] | undefined {
  const [first, ...rest] = parts;
  const length = first === undefined ? 0 : first.span.end - first.span.start;
  if (first?.kind !== "literal" || length < head) {
    return undefined;
  }
  // The head may be glued to the start of the value: `FLAGS=-it` is one literal part.
  const start = first.span.start + head;
  return length === head
    ? rest
    : [{ kind: "literal", span: { start, end: first.span.end } }, ...rest];
}

/** A set of a variable: its command, its assignment, and its value's parts. */
interface PlacedSet {
  readonly invocation: Invocation;
  readonly assignment: ShellAssignment;
  readonly parts: readonly WordPart[] | undefined;
}

/** Whether a value's parts read a parameter, or a name that holds one (`copied`). */
function readsCopy(text: string, parts: readonly WordPart[], copied: ReadonlySet<string>) {
  const isArray = parts.some((part) => part.kind === "array-list");
  const own = readParts(text, parts).kind !== "literal";
  const list = isArray && parts.some((part) => readParts(text, [part]).kind !== "literal");
  return own || list || mayReadAny(text, parts, copied);
}

const moved = (slot: Slot, shift: number): Slot => ({ ...slot, position: slot.position + shift });

/** The reading of words with what the text's variables copy of the parameters (above). */
export class ParameterCopies {
  private readonly invocations: readonly Invocation[];
  private readonly read: CopyReading;
  /** Which sets reach a use (variable-reach.ts), read on the first use of a copied name. */
  private reachingSets: ReachingSets | undefined;
  private readonly sets = new Map<number, PlacedSet>();
  private readonly loops: readonly LoopVariable[];
  /** The names a set or a loop gives from a parameter, or from such a name. */
  private readonly copied = new Set<string>();
  /** How many commands and loops write each name. */
  private readonly writes = new Map<string, number>();
  /** Whether a command may write any name (command-writes.ts): no loop copy is then exact. */
  private isAnyWritten = false;
  private readonly context: WriteContext;

  constructor(read: CopyReading) {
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
    const isReader =
      ends.length > 0 &&
      invocation.lexed.some(({ parts }) => readParts(text, parts).kind !== "literal");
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
        const { text } = invocation.script;
        // A value the tool does not split into parts is read as open.
        if (parts === undefined || readsCopy(text, parts, this.copied)) {
          this.copied.add(assignment.name);
        }
      }
      for (const loop of this.loops) {
        const words = loop.items?.words ?? [];
        const text = loop.items?.text ?? "";
        // `for x` with no list runs over the parameters.
        const isCopy =
          words.length === 0 || words.some(({ parts }) => readsCopy(text, parts, this.copied));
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
    const own = readParts(text, parts);
    if (own.kind !== "literal") {
      return own;
    }
    if (!mayReadAny(text, parts, this.copied)) {
      return LITERAL_WORD;
    }
    const use = variableUse(text, parts);
    if (use === undefined || !this.copied.has(use.name)) {
      return OPEN_WORD;
    }
    const at = command.words[index]?.start ?? 0;
    const loop = this.loops.find(
      (one) => one.name === use.name && one.offset < at && at < (one.end ?? 0),
    );
    const frame = parameterFrame(command.scope);
    return loop === undefined ? this.setCopy(use, at, frame) : this.loopCopy(use, loop, frame);
  };

  /**
   * Whether the word at `index` may give an old flag the tool does not see (flag-places.ts): by
   * its own literal parts, and for a whole variable (`"$out"`), by the value of every set that
   * reaches it (`out="$dir/a.ts"` rules a flag out). A value from outside the text may be any.
   */
  readonly mayGiveUnseenFlag = (command: Invocation, index: number): boolean => {
    const parts = command.lexed[index]?.parts ?? [];
    const { text } = command.script;
    const use = variableUse(text, parts);
    const isWhole = use !== undefined && use.elements === undefined;
    if (!mayHoldUnseenFlag(text, parts) || !isWhole) {
      return mayHoldUnseenFlag(text, parts);
    }
    this.reachingSets ??= variableReach(this.read);
    const reaching = this.reachingSets(use.name, command.words[index]?.start ?? 0);
    return reaching === undefined || reaching.some((offset) => this.mayHoldFlag(offset));
  };

  /** Whether a reaching set may give an old flag: from outside, or by its value's parts. */
  private mayHoldFlag(offset: number): boolean {
    const set = this.sets.get(offset);
    if (set?.parts === undefined) {
      return true;
    }
    return valueMayBeFlag(set.invocation.script.text, set.parts);
  }

  /** Whether a reaching set is one the text shows, whose value copies no parameter. */
  private isLiteralSet(offset: number): boolean {
    const set = this.sets.get(offset);
    if (set?.parts === undefined) {
      return false;
    }
    return !readsCopy(set.invocation.script.text, set.parts, this.copied);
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
      return OPEN_WORD;
    }
    const { invocation, parts } = set;
    const read = parts === undefined ? undefined : valueRead(invocation.script.text, parts);
    const shift = sureShiftAt(
      { scope: invocation.scope, at: invocation.words[0]?.start ?? 0 },
      this.invocations,
    );
    if (read === undefined || shift === undefined) {
      return OPEN_WORD;
    }
    const slot = moved(read.slot, shift);
    const isSplit = !use.isQuoted;
    if (!read.isArray) {
      return { kind: "slot", slot, isOneField: use.isQuoted, isSplit, isCopy: true };
    }
    if (use.elements === undefined) {
      // `$a` is the first element.
      const first: Slot = { kind: "at", position: slot.position };
      return { kind: "slot", slot: first, isOneField: use.isQuoted, isSplit, isCopy: true };
    }
    const isOneField = use.isQuoted && use.elements === "star";
    return { kind: "slot", slot, isOneField, isSplit, isCopy: true };
  }

  /** A use of a `for` loop's name in its body: one word of the loop's list on each round. */
  private loopCopy(use: VariableUse, loop: LoopVariable, frame: ParameterFrame): WordReading {
    const items = loop.items;
    const [item, ...rest] = items?.words ?? [];
    const read = item === undefined ? undefined : valueRead(items?.text ?? "", item.parts);
    const all: ValueRead = { slot: { kind: "from", position: FIRST }, isArray: false };
    const list = item === undefined ? all : read;
    const shift = sureShiftAt({ scope: loop.scope, at: loop.offset }, this.invocations);
    const isOnlyWrite = !this.isAnyWritten && this.writes.get(use.name) === 1;
    const isOwn = isSameOwner(loop.scope, frame) && isOnlyWrite;
    if (list === undefined || rest.length > 0 || shift === undefined || !isOwn || loop.isInput) {
      return OPEN_WORD;
    }
    const isQuotedItem = item === undefined || onlyPart(item.parts)?.isQuoted === true;
    const isOneField = use.isQuoted && isQuotedItem;
    const slot = moved(list.slot, shift);
    return { kind: "slot", slot, isOneField, isSplit: !isOneField, isCopy: true };
  }
}
