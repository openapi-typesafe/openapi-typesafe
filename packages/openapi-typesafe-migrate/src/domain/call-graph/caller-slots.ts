import { appendAll } from "../list-append.js";
import type { PositionalSlot } from "../shell-lexer/parameter-forms.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { ParameterShift } from "./parameter-shifts.js";

/**
 * The words of a call and the parameters of a body that they fill (docs/architecture/
 * migrate-call-graph.md, "Positions"). A call's pieces stand at positions 1, 2, …; a piece whose
 * number of fields is not proven (a forward, an unquoted expansion, a glob) makes every position
 * after it unknown, so a slot past it is filled by that piece and by all that follow, and the
 * filling is not exact.
 */

/**
 * What a reader reads by a name that the tool around the shell fills (just-calls.ts): a variable
 * of the file that a call may set (`just flags=-it gen`), or a parameter of the recipe.
 */
export interface NamedSlot {
  readonly kind: "variable" | "parameter";
  readonly name: string;
}

/** Positions among the words that `drops` leave: the counts of the shifts before the reader. */
export type ShiftedSlot = PositionalSlot & { readonly drops?: readonly number[] };

/**
 * The parameters of a body a reader reads: `"$@"` is from 1, `"${@:3}"` from 3, `"$2"` at 2, and
 * a just `{{flags}}` is a named one, which no position or `shift` moves.
 */
export type Slot = ShiftedSlot | NamedSlot;

export const isNamedSlot = (slot: Slot): slot is NamedSlot =>
  slot.kind === "variable" || slot.kind === "parameter";

/** The slot a body's own word reads after its shifts; a named one is not moved. */
export function movedSlot(slot: Slot, { drops, words }: ParameterShift): Slot {
  if (isNamedSlot(slot)) {
    return slot;
  }
  const moved = { ...slot, position: slot.position + words };
  return drops.length === 0 ? moved : { ...moved, drops };
}

/** A word a call writes, or a forward of its own caller's words. */
export type ArgPiece =
  | {
      readonly kind: "written";
      readonly value: string;
      /** Whether the word is proven to give exactly one field. */
      readonly isOneField: boolean;
      /** The word of the text, where the call is one the tool may edit. */
      readonly word?: ShellWord;
      /**
       * Whether its literal parts rule out an old flag though it expands (`"$d/a.json"`,
       * flag-places.ts): the shell gives the generator no flag the tool does not see there.
       */
      readonly isFlagRuledOut?: boolean;
    }
  | {
      readonly kind: "forward";
      readonly slot: Slot;
      /** Whether the shell splits the forwarded words (`$@` outside double quotes). */
      readonly isSplit: boolean;
      /** Whether the forward is proven to give one field (`"$2"`). */
      readonly isOneField: boolean;
      /**
       * Whether the tool does not know which of the slot's words it gives: a variable that two
       * sets of a parameter may reach (parameter-copies.ts). It is never at an exact position.
       */
      readonly isOpen?: boolean;
      /** The slots an open forward may read: all words where not given. */
      readonly among?: readonly Slot[] | undefined;
      /** The words it gives where no caller sets what it reads (a just variable's own value). */
      readonly own?: readonly string[] | undefined;
    };

/** A forward of the caller's words. */
export type ForwardPiece = Extract<ArgPiece, { kind: "forward" }>;

/** A forward of a call that fills a slot, with the slot of its caller that it reads. */
export interface FilledForward {
  readonly slot: Slot;
  readonly isSplit: boolean;
}

/** The pieces of a call that fill a slot of its callee. */
export interface SlotFilling {
  readonly written: readonly Extract<ArgPiece, { kind: "written" }>[];
  readonly forwards: readonly FilledForward[];
  /** Whether every filling piece stands at a proven position. */
  readonly isExact: boolean;
}

const FIRST = 1;

export const ALL_WORDS: PositionalSlot = { kind: "from", position: FIRST };

/**
 * A slot a question asks for, and whether the generator takes a flag where the slot's words
 * stand (flag-places.ts). Where it does not, only the old flags the tool sees count: an open
 * word that fills the slot, or callers it cannot see, give no step there.
 */
export interface AskedSlot {
  readonly slot: Slot;
  readonly isFlagPlace: boolean;
}

/** Every word of a body, asked at a place where the generator takes flags. */
export const ALL_WORDS_ASKED: AskedSlot = { slot: ALL_WORDS, isFlagPlace: true };

/** The key of a slot, for maps. */
export const slotKey = (slot: Slot): string =>
  isNamedSlot(slot)
    ? `${slot.kind}:${slot.name}`
    : [`${slot.kind}${slot.position}`, ...(slot.drops ?? [])].join("-");

/** Whether a slot reads the position `at`. */
const reads = (slot: PositionalSlot, at: number): boolean =>
  slot.kind === "from" ? at >= slot.position : at === slot.position;

/**
 * The slot of the caller that a forward at `at` gives to the position `wanted` of its callee
 * (`f "${@:2}"` at 1 gives the callee's position 3 from the caller's 4).
 */
function shifted(forward: Slot, at: number, wanted: PositionalSlot): Slot {
  if (isNamedSlot(forward)) {
    return forward;
  }
  const offset = Math.max(wanted.position - at, 0);
  const position = forward.position + offset;
  if (forward.kind === "at") {
    return forward;
  }
  const isOneWord = wanted.kind === "at" && wanted.position >= at;
  return { ...forward, kind: isOneWord ? "at" : "from", position };
}

/**
 * The slots of the caller that a forward filling `wanted` reads: its own where it gives one field
 * or every word is wanted; all words where it is open, if it does not say which, or where it
 * stands past an unproven piece.
 */
function filledForwards(
  piece: ForwardPiece,
  place: { readonly at: number; readonly wanted: PositionalSlot; readonly isPlaced: boolean },
): FilledForward[] {
  const { isSplit } = piece;
  if (piece.isOpen === true) {
    return (piece.among ?? [ALL_WORDS]).map((slot) => ({ slot, isSplit }));
  }
  const isWhole = piece.isOneField || isNamedSlot(piece.slot);
  const read = place.isPlaced ? shifted(piece.slot, place.at, place.wanted) : ALL_WORDS;
  return [{ slot: isWhole ? piece.slot : read, isSplit }];
}

/** The words a forward gives where no caller sets what it reads, as written pieces. */
const ownPieces = ({ own = [], isOneField }: ForwardPiece) =>
  own.map((value) => ({ kind: "written", value, isOneField }) as const);

/** The pieces that the shifts before a slot leave, or undefined where the call does not tell. */
function leftPieces(pieces: readonly ArgPiece[], drops: readonly number[]) {
  let left = pieces;
  let isShort = false;
  for (const count of drops) {
    const isCounted = left.slice(0, count).every((piece) => piece.isOneField);
    if (!isCounted) {
      return undefined;
    }
    const isEnough = left.length >= count;
    isShort ||= !isEnough && left.length > 0;
    left = isEnough ? left.slice(count) : left;
  }
  return { left, isShort };
}

/** Whether a piece gives every word of its caller unchanged (`"$@"`). */
const isWholeForward = (piece: ArgPiece | undefined): piece is ForwardPiece =>
  piece?.kind === "forward" &&
  !(piece.isSplit || piece.isOpen === true || piece.own !== undefined) &&
  slotKey(piece.slot) === slotKey(ALL_WORDS);

/**
 * The pieces of `pieces` that fill `slot`, after the shifts of its body (parameter-shifts.ts). A
 * call with fewer words than a shift drops keeps them all, and is not exact: a POSIX shell
 * exits there. A call that is only `"$@"` leaves the shifts to its own callers. Where the number
 * of its words is not proven, any of them may fill the slot. Shifts of a caller are not joined
 * with those of its callee, so a function that calls itself makes no new list of them.
 */
export function fillingOf(pieces: readonly ArgPiece[], slot: ShiftedSlot): SlotFilling {
  const { drops = [], ...placed } = slot;
  const [first, ...rest] = pieces;
  if (drops.length > 0 && rest.length === 0 && isWholeForward(first)) {
    return { written: [], forwards: [{ slot, isSplit: false }], isExact: true };
  }
  const found = leftPieces(pieces, drops);
  if (found === undefined) {
    return { ...placedFilling(pieces, ALL_WORDS), isExact: false };
  }
  const filling = placedFilling(found.left, placed);
  return found.isShort ? { ...filling, isExact: false } : filling;
}

/**
 * The pieces of `pieces` that fill `slot`, read in order (above). A slot of every word (`"$@"`)
 * is filled by every piece wherever it stands, so an unknown position makes it no less exact,
 * and a forward past an unproven piece still gives its own slot.
 */
function placedFilling(pieces: readonly ArgPiece[], slot: PositionalSlot): SlotFilling {
  const written: Extract<ArgPiece, { kind: "written" }>[] = [];
  const forwards: FilledForward[] = [];
  const isEveryWord = slot.kind === "from" && slot.position === FIRST;
  let position = FIRST;
  let isKnown = true;
  let isExact = true;
  for (const piece of pieces) {
    const isOne = piece.isOneField;
    const isPlaced = isKnown || isEveryWord;
    // Past an unproven piece, any later piece may stand at the slot's position.
    const isFilling = !isPlaced || reads(slot, position) || (!isOne && slot.position >= position);
    if (isFilling) {
      // A piece is at a proven position when every piece before it gives one field.
      isExact &&= isPlaced && (piece.kind === "written" || piece.isOpen !== true);
      if (piece.kind === "written") {
        written.push(piece);
      } else {
        appendAll(written, ownPieces(piece));
        appendAll(forwards, filledForwards(piece, { at: position, wanted: slot, isPlaced }));
      }
    }
    isKnown &&= isOne;
    position += 1;
  }
  return { written, forwards, isExact };
}
