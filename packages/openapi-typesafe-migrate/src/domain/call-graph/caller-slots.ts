import type { PositionalSlot } from "../shell-lexer/parameter-forms.js";
import type { ShellWord } from "../shell-word-parts.js";

/**
 * The words of a call and the parameters of a body that they fill (docs/architecture/
 * migrate-call-graph.md, "Positions"). A call's pieces stand at positions 1, 2, …; a piece whose
 * number of fields is not proven (a forward, an unquoted expansion, a glob) makes every position
 * after it unknown, so a slot past it is filled by that piece and by all that follow, and the
 * filling is not exact.
 */

/** The parameters of a body a reader reads: `"$@"` is from 1, `"${@:3}"` from 3, `"$2"` at 2. */
export type Slot = PositionalSlot;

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
    };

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

export const ALL_WORDS: Slot = { kind: "from", position: FIRST };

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
export const slotKey = (slot: Slot): string => `${slot.kind}${slot.position}`;

/** Whether a slot reads the position `at`. */
const reads = (slot: Slot, at: number): boolean =>
  slot.kind === "from" ? at >= slot.position : at === slot.position;

/**
 * The slot of the caller that a forward at `at` gives to the position `wanted` of its callee
 * (`f "${@:2}"` at 1 gives the callee's position 3 from the caller's 4).
 */
function shifted(forward: Slot, at: number, wanted: Slot): Slot {
  const offset = Math.max(wanted.position - at, 0);
  const position = forward.position + offset;
  if (forward.kind === "at") {
    return forward;
  }
  const isOneWord = wanted.kind === "at" && wanted.position >= at;
  return { kind: isOneWord ? "at" : "from", position };
}

/**
 * The slot of the caller that a forward filling `wanted` reads: its own where it gives one field
 * or every word is wanted, all words where it is open or stands past an unproven piece.
 */
function filledForward(
  piece: Extract<ArgPiece, { kind: "forward" }>,
  place: { readonly at: number; readonly wanted: Slot; readonly isPlaced: boolean },
): FilledForward {
  const read = place.isPlaced ? shifted(piece.slot, place.at, place.wanted) : ALL_WORDS;
  const slot = piece.isOpen === true ? ALL_WORDS : piece.isOneField ? piece.slot : read;
  return { slot, isSplit: piece.isSplit };
}

/**
 * The pieces of `pieces` that fill `slot`, read in order (above). A slot of every word (`"$@"`)
 * is filled by every piece wherever it stands, so an unknown position makes it no less exact,
 * and a forward past an unproven piece still gives its own slot.
 */
export function fillingOf(pieces: readonly ArgPiece[], slot: Slot): SlotFilling {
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
        forwards.push(filledForward(piece, { at: position, wanted: slot, isPlaced }));
      }
    }
    isKnown &&= isOne;
    position += 1;
  }
  return { written, forwards, isExact };
}
