import type { ReachingSets } from "../file-variables.js";
import type { ShellAssignment } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { Slot } from "./caller-slots.js";
import { ANY_HIDDEN_FLAGS, anyOf, type HiddenFlags, partsHide } from "./hidden-flags.js";
import { mayReadAny, onlyPart, variableUse } from "./variable-uses.js";
import { type OuterNames, readParts } from "./word-reading.js";

/**
 * What the value of a variable's set reads of its body's parameters (parameter-copies.ts): one
 * exact slot (`s="$1"`, `args=("$@")`), or whether it may hold any of them.
 */

const DOUBLE_QUOTE = '"';

/** The slot a value of one parameter reads, and whether it is an array of its words. */
export interface ValueRead {
  readonly slot: Slot;
  readonly isArray: boolean;
}

/** The slot a value's parts read as one exact parameter (`"$1"`, `("$@")`), if they do. */
export function valueRead(
  text: string,
  parts: readonly WordPart[],
  outer: OuterNames | undefined,
): ValueRead | undefined {
  const only = onlyPart(parts);
  if (only?.part.kind === "array-list") {
    const slot = arraySlot(text.slice(only.part.body.start, only.part.body.end).trim());
    return slot === undefined ? undefined : { slot, isArray: true };
  }
  const read = readParts(text, parts, outer);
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
export function assignedParts(parts: readonly WordPart[], head: number): WordPart[] | undefined {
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
export interface PlacedSet {
  readonly invocation: Invocation;
  readonly assignment: ShellAssignment;
  readonly parts: readonly WordPart[] | undefined;
}

/** The names whose values may hold a parameter: copies, and the outer names of the text. */
export interface CopiedNames {
  readonly copied: ReadonlySet<string>;
  readonly outer: OuterNames | undefined;
}

/** Whether a value's parts read a parameter, or a name that holds one. */
export function readsCopy(
  text: string,
  parts: readonly WordPart[],
  { copied, outer }: CopiedNames,
) {
  const isArray = parts.some((part) => part.kind === "array-list");
  const own = readParts(text, parts, outer).kind !== "literal";
  const list = isArray && parts.some((part) => readParts(text, [part], outer).kind !== "literal");
  return own || list || mayReadAny(text, parts, copied);
}

/** The sets of a text's variables, and which of them reach a use (variable-reach.ts). */
export interface KnownSets {
  readonly reachingSets: ReachingSets;
  readonly sets: ReadonlyMap<number, PlacedSet>;
  /** What each name hides where the sets that reach a use are not known (`writtenHides`). */
  readonly written: ReadonlyMap<string, HiddenFlags>;
  /** Whether the text leaves the field separator of the shell as it is (open-names.ts). */
  readonly isSeparatorKnown: boolean;
}

/**
 * What the word at `index` gives that the tool does not see (hidden-flags.ts): by its own literal
 * parts, and for a whole variable (`"$out"`), by the value of every set that reaches it
 * (`out="$dir/a.ts"` rules a flag out). A value from outside the text may be any; so may one after
 * a command that runs what the tool does not see (`run "$@"`), which may still be the text's. The
 * shell splits a variable that is not quoted here, whatever its later uses do.
 */
export function hiddenFlagsOf(command: Invocation, index: number, known: KnownSets): HiddenFlags {
  const parts = command.lexed[index]?.parts ?? [];
  const { text } = command.script;
  const use = variableUse(text, parts);
  if (use === undefined || use.elements !== undefined) {
    return partsHide(text, parts, known.isSeparatorKnown);
  }
  const reaching = known.reachingSets(use.name, command.words[index]?.start ?? 0);
  const hidden =
    reaching === undefined
      ? (known.written.get(use.name) ?? ANY_HIDDEN_FLAGS)
      : anyOf(reaching.map((offset) => setHides(known.sets.get(offset), known)));
  return use.isQuoted ? hidden : { whole: hidden.split, split: hidden.split };
}

/** What a reaching set hides: any word from outside the text, else what its value's parts do. */
const setHides = (
  set: PlacedSet | undefined,
  { isSeparatorKnown }: Pick<KnownSets, "isSeparatorKnown">,
): HiddenFlags =>
  set?.parts === undefined
    ? ANY_HIDDEN_FLAGS
    : partsHide(set.invocation.script.text, set.parts, isSeparatorKnown);

/** What each name of a text hides where any of its sets, or a value from outside, may reach. */
export function writtenHides(sets: Iterable<PlacedSet>, isSeparatorKnown: boolean) {
  const found = new Map<string, HiddenFlags>();
  for (const set of sets) {
    const { name } = set.assignment;
    const before = found.get(name) ?? ANY_HIDDEN_FLAGS;
    found.set(name, anyOf([before, setHides(set, { isSeparatorKnown })]));
  }
  return found;
}
