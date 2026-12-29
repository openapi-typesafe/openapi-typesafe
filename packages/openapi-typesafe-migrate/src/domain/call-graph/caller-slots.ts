import type { RunnerRules } from "../runner-rules.js";
import type { PositionalSlot } from "../shell-lexer/parameter-forms.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { HiddenFlags } from "./hidden-flags.js";
import type { ParameterShift } from "./parameter-shifts.js";

/**
 * The words of a call and the parameters of a body that they fill (docs/architecture/
 * migrate-call-graph.md, "Positions"). A call's pieces stand at positions 1, 2, …; a piece whose
 * number of fields is not proven (a forward, an unquoted expansion, a glob) makes every position
 * after it unknown, so a slot past it is filled by that piece and by all that follow, and the
 * filling is not exact.
 */

/**
 * What a reader reads by a name: what the tool around the shell fills (just-calls.ts), a variable
 * of the file that a call may set (`just flags=-it gen`) or a parameter of the recipe; or a
 * parameter of the shell outside a second one, by its place (second-shell-holes.ts).
 */
export interface NamedSlot {
  readonly kind: "variable" | "parameter" | "outer";
  readonly name: string;
}

/**
 * Positions among the words of the caller that the runners of `through` pass on, one after
 * another (runner-rules.ts), and that `drops` then leave: the counts of the shifts before the
 * reader.
 */
export type ShiftedSlot = PositionalSlot & {
  readonly drops?: readonly number[];
  readonly through?: RunnerRules | undefined;
};

/**
 * The parameters of a body a reader reads: `"$@"` is from 1, `"${@:3}"` from 3, `"$2"` at 2, and
 * a just `{{flags}}` is a named one, which no position or `shift` moves.
 */
export type Slot = ShiftedSlot | NamedSlot;

export const isNamedSlot = (slot: Slot): slot is NamedSlot =>
  slot.kind === "variable" || slot.kind === "parameter" || slot.kind === "outer";

/** The slot a body's own word reads after its shifts; a named one is not moved. */
export function movedSlot(slot: Slot, { drops, words }: ParameterShift): Slot {
  if (isNamedSlot(slot)) {
    return slot;
  }
  const moved = { ...slot, position: slot.position + words };
  return drops.length === 0 ? moved : { ...moved, drops };
}

/** A word that a name gives where no call sets it, and where the file writes it. */
export interface OwnWord {
  readonly value: string;
  readonly location?: string | undefined;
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
       * What it may give that the tool does not see (hidden-flags.ts): nothing where its literal
       * parts rule an old flag out (`"$d/a.json"`), any word where not given.
       */
      readonly hidden?: HiddenFlags | undefined;
      /** Where the word is written, where that is not at the call (a variable's value). */
      readonly location?: string | undefined;
    }
  | {
      readonly kind: "forward";
      readonly slot: Slot;
      /** Whether the shell splits the forwarded words (`$@` outside double quotes). */
      readonly isSplit: boolean;
      /** Whether the forward is proven to give one field (`"$2"`). */
      readonly isOneField: boolean;
      /** Whether its command runs once for each word (`for a in "$@"`), never with two of them. */
      readonly isApart?: boolean | undefined;
      /**
       * Whether the tool does not know which of the slot's words it gives: a variable that two
       * sets of a parameter may reach (parameter-copies.ts). It is never at an exact position.
       */
      readonly isOpen?: boolean;
      /** The slots an open forward may read: all words where not given. */
      readonly among?: readonly Slot[] | undefined;
      /** The words it gives where no caller sets what it reads (a just variable's own value). */
      readonly own?: readonly OwnWord[] | undefined;
    };

/** A forward of the caller's words. */
export type ForwardPiece = Extract<ArgPiece, { kind: "forward" }>;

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
  /**
   * Whether the generator is proven to get the slot's words as they stand, one next to another
   * (`"$@"`), so an option among them has its value after it. Not so where a body may drop, pick
   * or part them: after an unsure `shift`, for `"${@: -1}"`, in a loop over them.
   */
  readonly isInOrder?: boolean | undefined;
}

/** Whether a forward gives the words of its slot one next to another, in their order. */
export const keepsOrder = (piece: ForwardPiece): boolean =>
  piece.isOpen !== true &&
  piece.isApart !== true &&
  !piece.isOneField &&
  (isNamedSlot(piece.slot) || piece.slot.kind === "from");

/** The key of a slot, for maps. */
export const slotKey = (slot: Slot): string =>
  isNamedSlot(slot)
    ? `${slot.kind}:${slot.name}`
    : [`${slot.kind}${slot.position}`, ...(slot.drops ?? []), ...(slot.through ?? [])].join("-");

/**
 * Whether a piece gives every word of its caller unchanged (`"$@"`), or as the runners between
 * them pass it on.
 */
export const isWholeForward = (piece: ArgPiece | undefined): piece is ForwardPiece =>
  piece?.kind === "forward" &&
  !(piece.isSplit || piece.isOpen === true || piece.own !== undefined) &&
  piece.slot.kind === "from" &&
  piece.slot.position === FIRST &&
  (piece.slot.drops ?? []).length === 0;
