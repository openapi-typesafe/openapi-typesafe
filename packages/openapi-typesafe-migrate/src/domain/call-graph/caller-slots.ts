import type { ShellWord } from "../shell-word-parts.js";

/**
 * The words of a call and the parameters of a body that they fill (docs/architecture/
 * migrate-call-graph.md, "Positions"). A call's pieces stand at positions 1, 2, …; a piece whose
 * number of fields is not proven (a forward, an unquoted expansion, a glob) makes every position
 * after it unknown, so a slot past it is filled by that piece and by all that follow, and the
 * filling is not exact.
 */

/** The parameters of a body a reader reads: `"$@"` is from 1, `"${@:3}"` from 3, `"$2"` at 2. */
export type Slot =
  | { readonly kind: "from"; readonly position: number }
  | { readonly kind: "at"; readonly position: number };

/** A word a call writes, or a forward of its own caller's words. */
export type ArgPiece =
  | {
      readonly kind: "written";
      readonly value: string;
      /** Whether the word is proven to give exactly one field. */
      readonly isOneField: boolean;
      /** The word of the text, where the call is one the tool may edit. */
      readonly word?: ShellWord;
    }
  | {
      readonly kind: "forward";
      readonly slot: Slot;
      /** Whether the shell splits the forwarded words (`$@` outside double quotes). */
      readonly isSplit: boolean;
      /** Whether the forward is proven to give one field (`"$2"`). */
      readonly isOneField: boolean;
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

/** The pieces of `pieces` that fill `slot`, read in order (above). */
export function fillingOf(pieces: readonly ArgPiece[], slot: Slot): SlotFilling {
  const written: Extract<ArgPiece, { kind: "written" }>[] = [];
  const forwards: FilledForward[] = [];
  let position = FIRST;
  let isKnown = true;
  let isExact = true;
  for (const piece of pieces) {
    const isOne = piece.isOneField;
    // Past an unproven piece, any later piece may stand at the slot's position.
    const isFilling = !isKnown || reads(slot, position) || (!isOne && slot.position >= position);
    if (isFilling) {
      // A piece is at a proven position when every piece before it gives one field.
      isExact &&= isKnown;
      if (piece.kind === "written") {
        written.push(piece);
      } else {
        const read = isKnown ? shifted(piece.slot, position, slot) : ALL_WORDS;
        forwards.push({ slot: isOne ? piece.slot : read, isSplit: piece.isSplit });
      }
    }
    isKnown &&= isOne;
    position += 1;
  }
  return { written, forwards, isExact };
}
