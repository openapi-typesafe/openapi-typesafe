import { GENERATOR_VALUE_OPTIONS } from "../generator-options.js";
import { appendAll } from "../list-append.js";
import type { PositionalSlot } from "../shell-lexer/parameter-forms.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import {
  ALL_WORDS,
  type ArgPiece,
  type ForwardPiece,
  isNamedSlot,
  isWholeForward,
  keepsOrder,
  type ShiftedSlot,
  type Slot,
} from "./caller-slots.js";
import { ANY_HIDDEN_FLAGS, type HiddenFlags } from "./hidden-flags.js";
import { throughRunners } from "./runner-pieces.js";

/**
 * What the pieces of a call give a slot of its callee (docs/architecture/migrate-call-graph.md,
 * "Positions"): the words its runners pass on, those its shifts leave, then the slot's position.
 */

/** A forward of a call that fills a slot, with the slot of its caller that it reads. */
export interface FilledForward {
  readonly slot: Slot;
  readonly isSplit: boolean;
  /** Whether the generator gets its words one next to another (`AskedSlot.isInOrder`). */
  readonly isInOrder: boolean;
}

/** The pieces of a call that fill a slot of its callee. */
export interface SlotFilling {
  readonly written: readonly Extract<ArgPiece, { kind: "written" }>[];
  readonly forwards: readonly FilledForward[];
  /** Whether every filling piece stands at a proven position. */
  readonly isExact: boolean;
}

/** A slot that is asked, and whether its words reach the generator in order (`AskedSlot`). */
interface AskedPlace {
  readonly slot: PositionalSlot;
  readonly isInOrder: boolean;
}

const FIRST = 1;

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
  place: Omit<AskedPlace, "slot"> & {
    readonly at: number;
    readonly wanted: PositionalSlot;
    readonly isPlaced: boolean;
  },
): FilledForward[] {
  const { isSplit } = piece;
  if (piece.isOpen === true) {
    return (piece.among ?? [ALL_WORDS]).map((slot) => ({ slot, isSplit, isInOrder: false }));
  }
  const isInOrder = place.isInOrder && place.isPlaced && keepsOrder(piece);
  const isWhole = piece.isOneField || isNamedSlot(piece.slot);
  const read = place.isPlaced ? shifted(piece.slot, place.at, place.wanted) : ALL_WORDS;
  return [{ slot: isWhole ? piece.slot : read, isSplit, isInOrder }];
}

/** Whether a piece is an option of the generator that takes the next word as its value. */
const isValueOption = (piece: ArgPiece): boolean =>
  piece.kind === "written" && piece.isOneField && GENERATOR_VALUE_OPTIONS.has(piece.value);

/** A piece that is one field and the value of an option (`-o "$OUT"`): no flag the tool misses. */
const asValue = (piece: ArgPiece): ArgPiece =>
  piece.kind === "written" && piece.isOneField && expandsWord(piece.value)
    ? { ...piece, hidden: valueHides(piece.hidden ?? ANY_HIDDEN_FLAGS) }
    : piece;

/**
 * What the value of an option hides: read whole, only a flag the text itself writes there, which
 * the generator does not take as a value (`-o "$F"` with `F=-it`); split, any field but the first.
 */
const valueHides = ({ whole, split }: HiddenFlags): HiddenFlags => ({
  whole: whole === "flag" ? whole : "none",
  split,
});

/** The words a forward gives where no caller sets what it reads, as written pieces. */
const ownPieces = ({ own = [], isOneField }: ForwardPiece) =>
  own.map((word) => ({ kind: "written", ...word, isOneField }) as const);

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

/**
 * The pieces of `pieces` that fill `slot`, after the shifts of its body (parameter-shifts.ts). A
 * call with fewer words than a shift drops keeps them all, and is not exact: a POSIX shell
 * exits there. A call that starts with `"$@"` leaves the shifts to its own callers. Where the
 * number of its words is not proven, any of them may fill the slot. Shifts of a caller are not
 * joined with those of its callee, so a function that calls itself makes no new list of them.
 */
export function fillingOf(
  pieces: readonly ArgPiece[],
  slot: ShiftedSlot,
  isInOrder = false,
): SlotFilling {
  const { drops = [], through = [], ...placed } = slot;
  const passed = throughRunners(pieces, through);
  const [first, ...rest] = passed;
  if (drops.length > 0 && isWholeForward(first)) {
    const forwards = [{ slot: { ...first.slot, ...placed, drops }, isSplit: false, isInOrder }];
    // Of the words after it, those that stay are at no known place.
    const after = placedFilling(rest, { slot: ALL_WORDS, isInOrder: false });
    return rest.length === 0
      ? { written: [], forwards, isExact: true }
      : { ...after, forwards: [...forwards, ...after.forwards], isExact: false };
  }
  const found = leftPieces(passed, drops);
  if (found === undefined) {
    return { ...placedFilling(passed, { slot: ALL_WORDS, isInOrder: false }), isExact: false };
  }
  const filling = placedFilling(found.left, { slot: placed, isInOrder });
  return found.isShort ? { ...filling, isExact: false } : filling;
}

/**
 * The pieces of `pieces` that fill `slot`, read in order (above). A slot of every word (`"$@"`)
 * is filled by every piece wherever it stands, so an unknown position makes it no less exact,
 * and a forward past an unproven piece still gives its own slot.
 */
function placedFilling(pieces: readonly ArgPiece[], { slot, isInOrder }: AskedPlace): SlotFilling {
  const written: Extract<ArgPiece, { kind: "written" }>[] = [];
  const forwards: FilledForward[] = [];
  const isEveryWord = slot.kind === "from" && slot.position === FIRST;
  let position = FIRST;
  let isKnown = true;
  let isExact = true;
  let isValueNext: boolean = false;
  for (const read of pieces) {
    const piece: ArgPiece = isValueNext ? asValue(read) : read;
    const isOne: boolean = piece.isOneField;
    const isPlaced: boolean = isKnown || isEveryWord;
    // Past an unproven piece, any later piece may stand at the slot's position.
    const isFilling: boolean =
      !isPlaced || reads(slot, position) || (!isOne && slot.position >= position);
    if (isFilling) {
      // A piece is at a proven position when every piece before it gives one field.
      isExact &&= isPlaced && (piece.kind === "written" || piece.isOpen !== true);
      if (piece.kind === "written") {
        written.push(piece);
      } else {
        appendAll(written, ownPieces(piece));
        appendAll(
          forwards,
          filledForwards(piece, { at: position, wanted: slot, isPlaced, isInOrder }),
        );
      }
    }
    // The next word is the option's value only where the generator gets both, one after the other:
    // a body between them may take the option for itself (`[ "$1" = -o ] && shift`).
    isValueNext = isInOrder && !isValueNext && isFilling && isPlaced && isValueOption(piece);
    isKnown &&= isOne;
    position += 1;
  }
  return { written, forwards, isExact };
}
